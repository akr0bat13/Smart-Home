import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canSeeDevice, type Device, type Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { HttpError } from '../routes.js';

export type Kind = 'door' | 'window' | 'unassigned';
export interface Meta { name: string | null; kind: Kind | null; roomId: string | null }

/** Owner's name, kind and room per device, applied over what the vendor reports. A vendor snapshot never touches these. */
export class DeviceMeta {
  private map = new Map<string, Meta>();
  async load(db: Db) {
    const rows = await db.query<{ device_key: string; name: string | null; kind: Kind | null; room_id: string | null }>('select device_key, name, kind, room_id from device_meta where home_id = (select id from homes limit 1)');
    this.map = new Map(rows.map((r) => [r.device_key, { name: r.name, kind: r.kind, roomId: r.room_id }]));
  }
  set(key: string, m: Meta) { if (m.name === null && m.kind === null && m.roomId === null) this.map.delete(key); else this.map.set(key, m); }
  get(key: string) { return this.map.get(key); }
  /** Technical name stays in state.originalName; the kind is exposed for sensors only (state.userKind, 'unassigned' until the owner picks). */
  apply(devices: Device[]): Device[] {
    return devices.map((d) => {
      const m = this.map.get(d.id);
      const sensor = d.deviceType === 'door_sensor';
      if (!m && !sensor) return d;
      return { ...d, name: m?.name ?? d.name, roomId: m?.roomId ?? d.roomId, state: { ...d.state, originalName: d.name, ...(sensor ? { userKind: m?.kind ?? 'unassigned' } : {}) } };
    });
  }
}

const body = z.object({
  name: z.string().trim().min(1).max(60).nullable().optional(),
  kind: z.enum(['door', 'window', 'unassigned']).nullable().optional(),
  roomId: z.string().max(60).nullable().optional(), // '' = deliberately in no room (null = back to the device's own room)
}).strict().refine((b) => Object.keys(b).length > 0, 'empty');

/** PATCH /api/live/devices/:id/meta: owner-chosen name, kind and room. Needs devices.manage (viewing a sensor is not enough). Never reaches the vendor. */
export function registerDeviceMetaRoutes(app: FastifyInstance, d: {
  db: Db; meta: DeviceMeta; devices: () => Device[]; notify: () => void; roomIds: (req: FastifyRequest) => string[];
  needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string; userId: string };
  principal: (req: FastifyRequest) => Parameters<typeof canSeeDevice>[0];
}) {
  app.patch('/api/live/devices/:id/meta', async (req) => {
    const u = d.needUser(req, 'devices.manage');
    if (u.mode !== 'live') throw new HttpError(409, 'not_live');
    const { id } = z.object({ id: z.string().min(1).max(120) }).parse(req.params);
    const dev = d.devices().find((x) => x.id === id);
    if (!dev || !canSeeDevice(d.principal(req), dev)) throw new HttpError(404, 'not_found');
    const b = body.parse(req.body);
    if (b.roomId && !d.roomIds(req).includes(b.roomId)) throw new HttpError(400, 'unknown_room');
    if (b.kind && dev.deviceType !== 'door_sensor') throw new HttpError(400, 'kind_not_supported');
    const cur = d.meta.get(id) ?? { name: null, kind: null, roomId: null };
    const next: Meta = { name: b.name === undefined ? cur.name : b.name, kind: b.kind === undefined ? cur.kind : b.kind, roomId: b.roomId === undefined ? cur.roomId : b.roomId };
    if (next.name === null && next.kind === null && next.roomId === null) await d.db.query('delete from device_meta where home_id = $1 and device_key = $2', [u.homeId, id]);
    else await d.db.query(`insert into device_meta (home_id, device_key, name, kind, room_id, updated_by) values ($1,$2,$3,$4,$5,$6)
      on conflict (home_id, device_key) do update set name = excluded.name, kind = excluded.kind, room_id = excluded.room_id, updated_by = excluded.updated_by, updated_at = now()`, [u.homeId, id, next.name, next.kind, next.roomId, u.userId]);
    d.meta.set(id, next);
    d.notify();
    return { ok: true };
  });
}
