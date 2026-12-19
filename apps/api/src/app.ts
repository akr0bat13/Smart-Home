import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';
import {
  appModeSchema, commandSchema, deviceRoomSchema, enabledSchema, homeModeSchema, quickActionSchema, roomNameSchema,
} from '@smart-home/shared';
import { AdapterError } from './adapters/types.js';
import { AuthError, AuthService } from './auth/service.js';
import { authPlugin, authStatus } from './auth/plugin.js';
import { migrate, openDb, type Db } from './db/index.js';
import { HomeStore } from './store.js';

const status: Record<AdapterError['code'], number> = {
  not_connected: 409, unsupported: 400, invalid_state: 409, rate_limited: 429, auth_failed: 401, upstream_error: 502,
};
const idParam = z.object({ id: z.string().min(1).max(60) });

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function buildApp(opts: { db?: Db; store?: HomeStore; webDir?: string; devOrigin?: string; logger?: boolean } = {}) {
  const db = opts.db ?? (await openDb());
  await migrate(db, migrationsDir);
  const auth = new AuthService(db);
  const store = opts.store ?? new HomeStore();
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024 });

  app.addHook('onClose', async () => { if (!opts.db) await db.close(); });
  app.register(helmet);
  app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  if (opts.devOrigin) app.register(cors, { origin: opts.devOrigin, credentials: true });
  app.register(authPlugin, { auth, allowedOrigins: opts.devOrigin ? [opts.devOrigin] : [] });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'validation_error', issues: err.issues.map((i) => i.message) });
    if (err instanceof AuthError) return reply.code(authStatus[err.code]).send({ error: err.code });
    if (err instanceof AdapterError) return reply.code(status[err.code]).send({ error: err.code, message: err.message });
    const e = err as { statusCode?: number; message: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'bad_request', message: e.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'internal_error' });
  });

  // Every write returns the full snapshot so all screens stay consistent.
  const write = (fn: () => void | Promise<void>) => async () => { await fn(); return store.snapshot(); };

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.get('/api/meta', async () => ({ name: 'Smart Home', version: '0.1.0', mode: 'demo', liveAvailable: false }));
  app.get('/api/snapshot', async () => store.snapshot());

  app.post('/api/mode', async (req, reply) => {
    const { mode } = appModeSchema.parse(req.body);
    if (mode === 'live') return reply.code(403).send({ error: 'live_unavailable', message: 'Live mode is unavailable until integrations are connected and verified' });
    return store.snapshot();
  });

  app.post('/api/devices/:id/commands', async (req) => {
    const { id } = idParam.parse(req.params);
    const cmd = commandSchema.parse(req.body);
    return write(() => store.command(id, cmd))();
  });
  app.patch('/api/devices/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const { roomId } = deviceRoomSchema.parse(req.body);
    return write(() => store.moveDevice(id, roomId))();
  });

  app.post('/api/rooms', async (req) => write(() => store.addRoom(roomNameSchema.parse(req.body).name))());
  app.patch('/api/rooms/:id', async (req) => write(() => store.renameRoom(idParam.parse(req.params).id, roomNameSchema.parse(req.body).name))());
  app.delete('/api/rooms/:id', async (req) => write(() => store.deleteRoom(idParam.parse(req.params).id))());

  app.post('/api/home/mode', async (req) => write(() => store.setHomeMode(homeModeSchema.parse(req.body).mode))());
  app.post('/api/quick-actions/:id/run', async (req) => {
    const id = quickActionSchema.parse((req.params as { id: string }).id);
    return write(() => store.quickAction(id))();
  });

  app.patch('/api/automations/:id', async (req) => write(() => store.setAutomationEnabled(idParam.parse(req.params).id, enabledSchema.parse(req.body).enabled))());
  app.post('/api/automations/:id/run', async (req) => write(() => store.runAutomation(idParam.parse(req.params).id))());
  app.post('/api/notifications/read', async () => write(() => store.markNotificationsRead())());
  app.post('/api/demo/reset', async () => write(() => store.reset())());

  if (opts.webDir && existsSync(opts.webDir)) {
    app.register(fastifyStatic, { root: path.resolve(opts.webDir) });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }
  await app.ready();
  return { app, store, db, auth };
}
