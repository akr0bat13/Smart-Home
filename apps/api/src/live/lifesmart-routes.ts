import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canSeeDevice, type Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { HttpError } from '../routes.js';
import { applyEvent, sensorsFromSnapshot, type DoorSensor, type IoDevice, type LsRawDevice } from '../integrations/lifesmart-local.js';
import type { LifeSmartStore, LsLink } from './lifesmart-store.js';

export const RETENTION_DAYS = 90;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const dev = z.object({ id: z.string().min(1).max(80), name: z.string().min(1).max(80), cls: z.string().max(40), g: z.union([z.literal(0), z.literal(1)]).nullable(), volts: z.number().min(0).max(10).nullable() }).strict();
const ev = z.object({ seq: z.number().int().min(1).max(2 ** 40), id: z.string().min(1).max(80), at: z.string().datetime(), val: z.union([z.literal(0), z.literal(1)]), volts: z.number().min(0).max(10).optional() }).strict();
const io = z.object({ id: z.string().min(1).max(80), name: z.string().min(1).max(80), cls: z.enum(['SL_SW_CP3_V3', 'SL_SW_MJ1_V1']), ch: z.record(z.string().regex(/^(L[1-3]|P1)$/), z.union([z.literal(0), z.literal(1)]).nullable()) }).strict();
/** One message type: a heartbeat is a message without snapshot and events. */
export const ingestBody = z.object({
  session: z.string().min(8).max(40), version: z.string().max(20), hub: z.enum(['up', 'down', 'auth']),
  snapshot: z.array(dev).max(50).optional(), events: z.array(ev).max(100).optional(), devices: z.array(io).max(20).optional(),
}).strict();

/**
 * Home agent (LifeSmart local mode) <-> backend. The agent authenticates with its own revocable token, which opens nothing else;
 * the hub password never leaves the home network. Read-only: there is no route that sends anything to a device.
 */
export function registerLifeSmartRoutes(app: FastifyInstance, d: {
  db: Db; store: LifeSmartStore; strict: boolean;
  needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string; userId: string };
  realUser: (req: FastifyRequest) => NonNullable<FastifyRequest['principal']>;
  onChange?: (homeId: string, c: { key: string; name: string; open: boolean; at: string; source: 'event' | 'snapshot'; eventKey: string | null }) => Promise<unknown>;
}) {
  const { db, store } = d;
  let lastPrune = 0;
  const usedAt = new Map<string, number>();

  const agentHome = async (req: FastifyRequest) => {
    const m = /^Bearer (lsa_[A-Za-z0-9_-]{20,80})$/.exec(req.headers.authorization ?? '');
    const row = m ? (await db.query<{ id: string; home_id: string }>('select id, home_id from agent_tokens where token_hash = $1 and provider = $2 and revoked_at is null', [hash(m[1]!), 'lifesmart']))[0] : undefined;
    if (!row) throw new HttpError(401, 'invalid_agent_token');
    if (Date.now() - (usedAt.get(row.id) ?? 0) > 60_000) { usedAt.set(row.id, Date.now()); await db.query('update agent_tokens set last_used_at = now() where id = $1', [row.id]); } // at most one write a minute, however many polls
    return row.home_id;
  };

  app.post('/api/agent/lifesmart', { bodyLimit: 64 * 1024, config: { rateLimit: { max: d.strict ? 30 : 1e6, timeWindow: '1 minute', keyGenerator: (r: FastifyRequest) => r.headers.authorization ?? r.ip } } }, async (req) => {
    const homeId = await agentHome(req);
    const b = ingestBody.parse(req.body);
    const nowMs = Date.now(), now = new Date(nowMs).toISOString();
    const prevLink = (await db.query<{ session: string | null; last_seq: string }>('select session, last_seq from lifesmart_link where home_id = $1', [homeId]))[0];
    let sensors: DoorSensor[] = store.sensors;
    const history: { key: string; name: string; open: boolean; at: string; source: 'event' | 'snapshot'; eventKey: string | null }[] = [];
    const record = (before: DoorSensor[], after: DoorSensor[], at: string, source: 'event' | 'snapshot', eventKey: string | null) => {
      for (const s of after) { const o = before.find((x) => x.id === s.id); if (o && o.open !== null && s.open !== null && o.open !== s.open) history.push({ key: s.id, name: s.name, open: s.open, at, source, eventKey }); }
    };

    if (b.snapshot) {
      const raw: LsRawDevice[] = b.snapshot.map((x) => ({ id: x.id, name: x.name, cls: x.cls, channels: { ...(x.g !== null && { G: { val: x.g } }), ...(x.volts !== null && { V: { rv: x.volts } }) } }));
      const next = sensorsFromSnapshot(raw, now, sensors);
      record(sensors, next, now, 'snapshot', null); // a change found only now is real but its time is the time we noticed
      sensors = next;
    }
    // Events are applied once: a resend after a network error carries old numbers and is dropped (same session), never replayed over newer state.
    let lastSeq = prevLink && prevLink.session === b.session ? Number(prevLink.last_seq) : 0, accepted = 0;
    for (const e of [...(b.events ?? [])].sort((x, y) => x.seq - y.seq)) {
      if (e.seq <= lastSeq) continue;
      lastSeq = e.seq; accepted++;
      const at = Date.parse(e.at) > nowMs ? now : e.at; // an agent clock in the future never writes the future
      const before = sensors;
      sensors = applyEvent(sensors, { at, id: e.id, channel: 'G', chg: { val: e.val } });
      if (e.volts !== undefined) sensors = applyEvent(sensors, { at, id: e.id, channel: 'V', chg: { rv: e.volts } });
      record(before, sensors, at, 'event', `${b.session}:${e.seq}`);
    }
    const link: LsLink = { lastContactAt: now, lastSnapshotAt: b.snapshot ? now : store.link?.lastSnapshotAt ?? null, hub: b.hub, version: b.version, session: b.session, lastSeq };

    await db.query(`insert into lifesmart_link (home_id, last_contact_at, last_snapshot_at, hub, agent_version, session, last_seq) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (home_id) do update set last_contact_at = excluded.last_contact_at, last_snapshot_at = excluded.last_snapshot_at, hub = excluded.hub, agent_version = excluded.agent_version, session = excluded.session, last_seq = excluded.last_seq`,
    [homeId, now, link.lastSnapshotAt, b.hub, b.version, b.session, lastSeq]);
    if (b.snapshot || accepted) {
      const ids = sensors.map((s) => s.id);
      for (const s of sensors) await db.query('insert into lifesmart_sensors (home_id, device_key, sensor) values ($1,$2,$3) on conflict (home_id, device_key) do update set sensor = excluded.sensor, updated_at = now()', [homeId, s.id, JSON.stringify(s)]);
      if (b.snapshot) await db.query('delete from lifesmart_sensors where home_id = $1 and not (device_key = any($2::text[]))', [homeId, ids]);
    }
    for (const h of history) await db.query(`insert into sensor_events (home_id, device_key, name, kind, at, source, event_key) values ($1,$2,$3,$4,$5,$6,$7) on conflict (home_id, event_key) do nothing`, [homeId, h.key, h.name, h.open ? 'open' : 'closed', h.at, h.source, h.eventKey]);
    for (const h of history) await d.onChange?.(homeId, h).catch(() => undefined); // the security rules see each real change once; a failure there never loses the sensor data
    // Retention without a separate service: the first message of each day removes what is older than 90 days.
    if (nowMs - lastPrune > 24 * 3_600_000) { lastPrune = nowMs; await db.query(`delete from sensor_events where at < now() - interval '${RETENTION_DAYS} days'`); }

    let others = store.io;
    if (b.devices) {
      others = b.devices;
      for (const x of others) await db.query('insert into lifesmart_io (home_id, device_key, device) values ($1,$2,$3) on conflict (home_id, device_key) do update set device = excluded.device, updated_at = now()', [homeId, x.id, JSON.stringify(x)]);
      await db.query('delete from lifesmart_io where home_id = $1 and not (device_key = any($2::text[]))', [homeId, others.map((x) => x.id)]);
    }
    store.set(sensors, link, others);
    return { ok: true, serverTime: now, accepted, changes: history.length };
  });

  // --- the agent's command channel: one long poll (also the only extra request in the waiting state) and one result per command
  const agentLimit = { rateLimit: { max: d.strict ? 40 : 1e6, timeWindow: '1 minute', keyGenerator: (r: FastifyRequest) => r.headers.authorization ?? r.ip } };
  app.get('/api/agent/lifesmart/commands', { config: agentLimit }, async (req) => {
    await agentHome(req);
    const q = z.object({ session: z.string().min(1).max(64), wait: z.coerce.number().int().min(0).max(50).default(0) }).parse(req.query);
    return { commands: await store.take(q.session, q.wait * 1000) };
  });
  app.post('/api/agent/lifesmart/commands/:id/result', { bodyLimit: 2048, config: agentLimit }, async (req) => {
    await agentHome(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ status: z.enum(['confirmed', 'failed']) }).strict().parse(req.body);
    store.report(id, b.status);
    return { ok: true };
  });

  // --- owner: the agent token (shown once, stored as a hash, replaceable, revocable)
  app.get('/api/integrations/lifesmart/agent', async (req) => {
    const u = d.needUser(req, 'integrations.view');
    const t = (await db.query<{ created_at: Date; last_used_at: Date | null; revoked_at: Date | null; token_hash: string }>('select created_at, last_used_at, revoked_at, token_hash from agent_tokens where home_id = $1 and provider = $2 order by created_at desc limit 1', [u.homeId, 'lifesmart']))[0];
    const l = store.link;
    // the fingerprint is the first bytes of the stored hash: it identifies a token without revealing it (the hash itself never leaves the server)
    return { token: t ? { status: t.revoked_at ? 'revoked' : 'active', fingerprint: t.token_hash.slice(0, 8), createdAt: t.created_at.toISOString(), revokedAt: t.revoked_at?.toISOString() ?? null, lastUsedAt: t.last_used_at?.toISOString() ?? null } : null,
      link: l && { online: store.online(), hub: l.hub, lastContactAt: l.lastContactAt, lastSnapshotAt: l.lastSnapshotAt, version: l.version, deviceCount: store.sensors.length }, retentionDays: RETENTION_DAYS };
  });
  app.post('/api/integrations/lifesmart/agent-token', async (req, reply) => {
    const u = d.needUser(req, 'integrations.manage');
    await db.query('update agent_tokens set revoked_at = now() where home_id = $1 and provider = $2 and revoked_at is null', [u.homeId, 'lifesmart']); // replacing revokes the old one
    const token = `lsa_${randomBytes(32).toString('base64url')}`;
    await db.query('insert into agent_tokens (home_id, provider, token_hash, created_by) values ($1,$2,$3,$4)', [u.homeId, 'lifesmart', hash(token), u.userId]);
    return reply.code(201).send({ token });
  });
  app.delete('/api/integrations/lifesmart/agent-token', async (req) => {
    const u = d.needUser(req, 'integrations.manage');
    await db.query('update agent_tokens set revoked_at = now() where home_id = $1 and provider = $2 and revoked_at is null', [u.homeId, 'lifesmart']);
    return { ok: true };
  });

  // --- history of real transitions, only for sensors the caller may see
  app.get('/api/live/sensor-events', async (req) => {
    const u = d.needUser(req, 'sensors.view');
    if (u.mode !== 'live') throw new HttpError(409, 'not_live');
    const q = z.object({ device: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(req.query);
    const p = d.realUser(req);
    const keys = store.devices().filter((x) => canSeeDevice(p, x) && (!q.device || x.id === q.device)).map((x) => x.id.replace('lifesmart:local:', ''));
    if (!keys.length) return { items: [], retentionDays: RETENTION_DAYS };
    const rows = await db.query<{ id: string; device_key: string; name: string; kind: string; at: Date; source: string }>(
      'select id, device_key, name, kind, at, source from sensor_events where home_id = $1 and device_key = any($2::text[]) order by at desc, id desc limit $3', [u.homeId, keys, q.limit]);
    return { items: rows.map((r) => ({ id: String(r.id), deviceId: `lifesmart:local:${r.device_key}`, name: r.name.replace(/ Door\/Window Sensor$/, ''), kind: r.kind, at: r.at.toISOString(), source: r.source })), retentionDays: RETENTION_DAYS };
  });
}

/** Load what the last agent session left, so a restart does not forget sensors or pretend the agent is alive. */
export async function loadLifeSmart(db: Db, store: LifeSmartStore) {
  const home = (await db.query<{ id: string }>('select id from homes limit 1'))[0];
  if (!home) return;
  const l = (await db.query<{ last_contact_at: Date | null; last_snapshot_at: Date | null; hub: LsLink['hub']; agent_version: string | null; session: string | null; last_seq: string }>('select * from lifesmart_link where home_id = $1', [home.id]))[0];
  if (!l) return;
  const rows = await db.query<{ sensor: DoorSensor }>('select sensor from lifesmart_sensors where home_id = $1', [home.id]);
  const io = (await db.query<{ device: IoDevice }>('select device from lifesmart_io where home_id = $1', [home.id])).map((r) => r.device);
  store.set(rows.map((r) => r.sensor), { lastContactAt: l.last_contact_at?.toISOString() ?? null, lastSnapshotAt: l.last_snapshot_at?.toISOString() ?? null, hub: l.hub, version: l.agent_version, session: l.session, lastSeq: Number(l.last_seq) }, io);
}
