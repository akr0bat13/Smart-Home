import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { HttpError } from '../routes.js';

export const roomNames = async (db: Db, homeId: string) => new Map((await db.query<{ room_id: string; name: string }>('select room_id, name from room_names where home_id = $1', [homeId])).map((r) => [r.room_id, r.name]));

/** The name a room shows: the owner's if set, else the template's. */
export const named = <R extends { id: string; name: string }>(rooms: R[], names: Map<string, string>): R[] => rooms.map((r) => ({ ...r, name: names.get(r.id) ?? r.name }));

const body = z.object({ name: z.string().trim().min(1).max(40).nullable() }); // null = back to the original name

/** PATCH /api/live/rooms/:id: rename a room. Needs rooms.manage; empty and duplicate names are refused. */
export function registerRoomNameRoutes(app: FastifyInstance, d: { db: Db; rooms: (req: FastifyRequest) => { id: string; name: string }[]; notify: () => void; needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string } }) {
  app.patch('/api/live/rooms/:id', async (req) => {
    const u = d.needUser(req, 'rooms.manage');
    if (u.mode !== 'live') throw new HttpError(409, 'not_live');
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params);
    const rooms = d.rooms(req);
    if (!rooms.some((r) => r.id === id)) throw new HttpError(404, 'not_found');
    const { name } = body.parse(req.body);
    if (name === null) await d.db.query('delete from room_names where home_id = $1 and room_id = $2', [u.homeId, id]);
    else {
      const shown = named(rooms, await roomNames(d.db, u.homeId));
      if (shown.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'duplicate_name');
      await d.db.query('insert into room_names (home_id, room_id, name) values ($1,$2,$3) on conflict (home_id, room_id) do update set name = excluded.name', [u.homeId, id, name]);
    }
    d.notify();
    return { ok: true };
  });
}
