import { existsSync } from 'node:fs';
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
import { HaClient } from './integrations/homeassistant.js';
import { LiveHub } from './live/hub.js';
import { registerAudit } from './audit.js';
import { DemoSandboxes } from './sandboxes.js';

const status: Record<AdapterError['code'], number> = {
  not_connected: 409, unsupported: 400, invalid_state: 409, rate_limited: 429, auth_failed: 401, upstream_error: 502,
};

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function buildApp(opts: { db?: Db; sandboxes?: DemoSandboxes; webDir?: string; devOrigin?: string; logger?: boolean; relaxLimits?: boolean; hub?: LiveHub } = {}) {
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
  hub.on('runEnd', (r: { startedAt: number | null; endedAt: number; durationSec: number | null; liters: number | null; source: string; userId: string | null }) => {
    void (async () => {
      const home = (await db.query<{ id: string }>('select id from homes limit 1'))[0];
      if (!home) return;
      await db.query(`insert into irrigation_runs (home_id, started_at, ended_at, duration_sec, liters, source, user_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing`,
        [home.id, r.startedAt ? new Date(r.startedAt).toISOString() : null, new Date(r.endedAt).toISOString(), r.durationSec, r.liters, r.source, r.userId]);
    })().catch((e) => app.log.error(e));
  });
  app.addHook('onClose', async () => hub.stop());
  registerAudit(app, db);
  registerRoutes(app, { hub, vault: process.env.ENCRYPTION_KEY ? new Vault(process.env.ENCRYPTION_KEY) : undefined, db, strict: !opts.relaxLimits, sandboxes, auth, members: new MemberService(db, auth) });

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
