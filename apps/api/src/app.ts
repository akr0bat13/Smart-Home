import { existsSync } from 'node:fs';
import { PushService, type Sender } from './push/service.js';
import { fcmSender } from './push/fcm.js';
import { liveEventPush } from './push/events.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { AdapterError } from './adapters/types.js';
import { AuthError, AuthService } from './auth/service.js';
import { authPlugin, authStatus } from './auth/plugin.js';
import { migrate, openDb, type Db } from './db/index.js';
import { MemberService } from './auth/members.js';
import { HttpError, registerRoutes } from './routes.js';
import { Vault } from './integrations/vault.js';
import { TUYA_HOSTS, TuyaClient } from './integrations/tuya.js';
import { bangkokDay } from './live/consumption.js';
import { HaClient } from './integrations/homeassistant.js';
import { LiveHub } from './live/hub.js';
import { loadLifeSmart } from './live/lifesmart-routes.js';
import { fridgeRecorder } from './live/fridge-history.js';
import { Scheduler } from './live/schedule.js';
import { startRuntimeLog } from './metrics.js';
import { weatherSource } from './live/weather.js';
import { registerAudit } from './audit.js';
import { DemoSandboxes } from './sandboxes.js';

const status: Record<AdapterError['code'], number> = {
  not_connected: 409, unsupported: 400, invalid_state: 409, rate_limited: 429, auth_failed: 401, upstream_error: 502,
};

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function buildApp(opts: { db?: Db; sandboxes?: DemoSandboxes; webDir?: string; devOrigin?: string; logger?: boolean; relaxLimits?: boolean; hub?: LiveHub; fetch?: typeof fetch; pushSender?: Sender | null } = {}) {
  const db = opts.db ?? (await openDb());
  await migrate(db, migrationsDir);
  const auth = new AuthService(db);
  const sandboxes = opts.sandboxes ?? new DemoSandboxes();
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024 });

  app.addHook('onClose', async () => { if (!opts.db) await db.close(); });
  app.register(helmet);
  app.register(rateLimit, { max: opts.relaxLimits ? 1e6 : 300, timeWindow: '1 minute' });
  if (opts.devOrigin) app.register(cors, { origin: opts.devOrigin, credentials: true });
  app.register(authPlugin, { auth, strict: !opts.relaxLimits, allowedOrigins: opts.devOrigin ? [opts.devOrigin] : [] });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'validation_error', issues: err.issues.map((i) => i.message) });
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    if (err instanceof AuthError) return reply.code(authStatus[err.code]).send({ error: err.code });
    if (err instanceof AdapterError) return reply.code(status[err.code]).send({ error: err.code, message: err.message });
    const e = err as { statusCode?: number; message: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'bad_request', message: e.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'internal_error' });
  });

  const tuyaEnv = process.env;
  const tuya = tuyaEnv.TUYA_ACCESS_ID && tuyaEnv.TUYA_ACCESS_SECRET && tuyaEnv.TUYA_DEVICE_ID
    ? new TuyaClient({ accessId: tuyaEnv.TUYA_ACCESS_ID, accessSecret: tuyaEnv.TUYA_ACCESS_SECRET, uid: tuyaEnv.TUYA_UID ?? '', baseUrl: tuyaEnv.TUYA_BASE_URL ?? TUYA_HOSTS[0]! })
    : null;
  const hub = opts.hub ?? (process.env.HA_URL && process.env.HA_TOKEN
    ? new LiveHub(new HaClient(process.env.HA_URL, process.env.HA_TOKEN), { tuya: tuya ? { status: () => tuya.deviceStatus(tuyaEnv.TUYA_DEVICE_ID!), send: (c) => tuya.sendCommands(tuyaEnv.TUYA_DEVICE_ID!, c) } : undefined, wsUrl: `${process.env.HA_URL.replace(/^http/, 'ws')}/api/websocket`, token: process.env.HA_TOKEN })
    : new LiveHub(null));
  const homeId = async () => (await db.query<{ id: string }>('select id from homes limit 1'))[0]?.id;
  hub.on('runStart', (r: { startedAt: number | null; waterTotal?: number; waterStart: number | null; totalMin: number | null; userId: string | null }) => {
    void (async () => {
      const id = await homeId();
      if (!id) return;
      await db.query(`insert into irrigation_active (home_id, started_at, water_total_start, total_min, user_id) values ($1,$2,$3,$4,$5)
        on conflict (home_id) do update set started_at = excluded.started_at, water_total_start = excluded.water_total_start, total_min = excluded.total_min, user_id = excluded.user_id`,
      [id, r.startedAt ? new Date(r.startedAt).toISOString() : null, r.waterStart, r.totalMin, r.userId]);
    })().catch((e) => app.log.error(e));
  });
  hub.on('runEnd', (r: { startedAt: number | null; endedAt: number; durationSec: number | null; liters: number | null; litersQuality: string; observation: string; source: string; userId: string | null }) => {
    void (async () => {
      const id = await homeId();
      if (!id) return;
      await db.query(`insert into irrigation_runs (home_id, started_at, ended_at, duration_sec, liters, liters_quality, observation, source, user_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing`,
        [id, r.startedAt ? new Date(r.startedAt).toISOString() : null, new Date(r.endedAt).toISOString(), r.durationSec, r.liters, r.litersQuality, r.observation, r.source, r.userId]);
      await db.query('delete from irrigation_active where home_id = $1', [id]);
    })().catch((e) => app.log.error(e));
  });
  let lastMeter: { at: number; total: number; running: boolean } | null = null;
  hub.on('meter', (m: { at: number; total: number; running: boolean }) => {
    // store on change, on every start/stop transition, on a new Bangkok day, and at least every 6 h
    const keep = !lastMeter || m.total !== lastMeter.total || m.running !== lastMeter.running || bangkokDay(m.at) !== bangkokDay(lastMeter.at) || m.at - lastMeter.at > 6 * 3_600_000;
    if (!keep) return;
    lastMeter = m;
    void (async () => {
      const id = await homeId();
      if (id) await db.query('insert into irrigation_meter (home_id, read_at, total_l) values ($1,$2,$3) on conflict do nothing', [id, new Date(m.at).toISOString(), m.total]);
    })().catch((e) => app.log.error(e));
  });
  await (async () => { // a cycle that was running before a restart keeps its start and water counter
    const id = await homeId();
    if (id && tuya) await db.query('insert into irrigation_meta (home_id) values ($1) on conflict do nothing', [id]);
    const row = id ? (await db.query<{ started_at: Date | null; water_total_start: string | null; total_min: number | null }>('select started_at, water_total_start, total_min from irrigation_active where home_id = $1', [id]))[0] : undefined;
    if (row) hub.restoreRun({ startedAt: row.started_at ? new Date(row.started_at).getTime() : null, waterStart: row.water_total_start === null ? null : Number(row.water_total_start), totalMin: row.total_min });
  })().catch((e) => app.log.error(e));
  await loadLifeSmart(db, hub.lifesmart).catch((e) => app.log.error(e));
  await hub.deviceMeta.load(db).catch((e) => app.log.error(e));
  app.addHook('onClose', async () => hub.stop());
  const weather = weatherSource(db, { fetch: opts.fetch, haConfig: async () => (await hub.haClient?.config()) ?? null });
  const scheduler = new Scheduler(db, hub, weather);
  const push = new PushService(db, opts.pushSender === undefined ? fcmSender() : opts.pushSender);
  scheduler.notify = (homeId, m) => void push.notify(homeId, m);
  const recordFridge = fridgeRecorder(db, homeId);
  hub.on('change', (changed: Parameters<typeof recordFridge>[0]) => void recordFridge(changed).catch(() => undefined));
  hub.on('liveEvent', (ev: { key: string; params?: Record<string, string>; at: string }, d: { name: string }) => {
    const m = liveEventPush(ev, d.name);
    if (m) void homeId().then((id) => (id ? push.notify(id, m) : undefined));
  });
  if (!opts.hub && hub.haClient) { scheduler.start(); const stopLog = startRuntimeLog(app.log, db, hub.haClient); app.addHook('onClose', async () => stopLog()); } // production only; tests drive tick() directly
  app.addHook('onClose', async () => scheduler.stop());
  registerAudit(app, db);
  registerRoutes(app, { push, fetch: opts.fetch, weather, scheduler, hub, vault: process.env.ENCRYPTION_KEY ? new Vault(process.env.ENCRYPTION_KEY) : undefined, db, strict: !opts.relaxLimits, sandboxes, auth, members: new MemberService(db, auth, undefined, async (actor) => (actor.mode === 'live' ? (await hub.refresh(), hub.devices()) : sandboxes.get(`s:${actor.sessionId}`).snapshot().devices)) });

  if (opts.webDir && existsSync(opts.webDir)) {
    app.register(fastifyStatic, { root: path.resolve(opts.webDir) });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }
  await app.ready();
  return { app, sandboxes, db, auth, hub };
}
