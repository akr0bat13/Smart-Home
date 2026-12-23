import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PushService } from './push/service.js';
import { registerPushRoutes } from './push/routes.js';
import { z } from 'zod';
import {
  userSettingsSchema, acceptInviteSchema, appModeSchema, canControlDevice, canSeeDevice, can, commandSchema, deviceRoomSchema, effectivePermissions, enabledSchema,
  homeModeSchema, inviteSchema, memberUpdateSchema, resetPasswordSchema, roomNameSchema, sirenSchema, type Permission, type ProviderConnection, type ProviderStatus,
} from '@smart-home/shared';
import type { Device } from '@smart-home/shared';
import { filterSnapshot } from './access/filter.js';
import { MemberService } from './auth/members.js';
import { AuthError, AuthService, type Principal } from './auth/service.js';
import type { Db } from './db/index.js';
import { AdapterError } from './adapters/types.js';
import { HaClient } from './integrations/homeassistant.js';
import { TUYA_HOSTS, TuyaClient } from './integrations/tuya.js';
import { registerScheduleRoutes } from './live/schedule-routes.js';
import { metrics } from './metrics.js';
import { registerBackupRoutes } from './backup.js';
import { registerRoomNameRoutes, named, roomNames } from './live/room-names.js';
import { registerFridgeHistory } from './live/fridge-history.js';
import { registerLocationRoutes } from './live/location-routes.js';
import { registerLifeSmartRoutes } from './live/lifesmart-routes.js';
import { SecurityService } from './security/service.js';
import { registerSecurityRoutes } from './security/routes.js';
import { registerDeviceMetaRoutes } from './live/device-meta.js';
import type { Scheduler } from './live/schedule.js';
import { type WeatherNow, storeHours } from './live/weather.js';
import { consumption } from './live/consumption.js';
import { MAX_RUN_MIN, CAPABILITIES, capabilityOf, enabledCapabilities, globalLock, liveCommandSchema, permissionOf, runLiveCommand } from './live/commands.js';
import type { LiveHub } from './live/hub.js';
import type { Vault } from './integrations/vault.js';
import type { DemoSandboxes } from './sandboxes.js';
import type { HomeStore } from './store.js';

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

const idParam = z.object({ id: z.string().min(1).max(60) });
const uuidParam = z.object({ id: z.string().uuid() });
const quick = z.enum(['lights_off', 'ac_off']);

export function registerRoutes(app: FastifyInstance, deps: { fetch?: typeof fetch; hub: LiveHub; vault?: Vault; db: Db; strict: boolean; sandboxes: DemoSandboxes; auth: AuthService; members: MemberService; weather: (homeId: string) => Promise<WeatherNow>; scheduler: Scheduler; push: PushService }) {
  const { db, sandboxes, auth, members, vault, hub, push } = deps;
  registerPushRoutes(app, push);

  // Every API route needs a session. Public: health check and /api/auth/* (login, invitation, password reset).
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/') || req.principal || req.url === '/api/health' || req.url.startsWith('/api/auth/') || req.url.startsWith('/api/agent/')) return; // /api/agent/* has its own token check
    throw new HttpError(401, 'unauthenticated');
  });
  // Private data must never sit in a browser, WebView or proxy cache.
  app.addHook('onSend', async (req, reply) => { if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store'); });
  // Live mode never touches the demo sandbox: only account, settings and integration routes may write.
  app.addHook('onRequest', async (req) => {
    if (req.principal?.mode === 'live' && req.method !== 'GET' && req.url.startsWith('/api/') && !/^\/api\/(auth|mode|me|integrations|members|invitations|live|notifications|admin)(\/|$|\?)/.test(req.url))
      throw new HttpError(409, 'live_mode_read_only');
  });
  /** The sandbox home of this session (test/dev only: real users run in live mode). */
  const S = (req: FastifyRequest): HomeStore => sandboxes.get(`s:${req.principal!.sessionId}`);

  const who = (req: FastifyRequest): Principal => req.principal!; // the gate above guarantees a session
  const need = (req: FastifyRequest, permission: Permission) => {
    const p = who(req);
    if (!effectivePermissions(p).has(permission)) throw new AuthError('forbidden', `missing ${permission}`);
    return p;
  };
  const realUser = (req: FastifyRequest) => {
    if (!req.principal) throw new HttpError(401, 'unauthenticated');
    return req.principal;
  };
  /** Real accounts only: the anonymous demo visitor never reaches account-level data. */
  const needUser = (req: FastifyRequest, permission: Permission) => { realUser(req); return need(req, permission); };
  /** Demo mode: the visitor's sandbox. Live mode: only real devices from the gateway, nothing from the sandbox. */
  const view = async (req: FastifyRequest) => {
    const full = S(req).snapshot();
    if (req.principal?.mode !== 'live') return filterSnapshot({ ...full, liveAvailable: hub.configured }, who(req));
    await hub.refresh();
    const devices = hub.devices();
    const used = new Set(devices.map((d) => d.roomId));
    const rooms = named(full.rooms, await roomNames(db, req.principal!.homeId));
    const roomOptions = can(who(req), 'devices.manage') ? rooms.map((r) => ({ id: r.id, name: r.name })) : undefined;
    return filterSnapshot({
      ...full, roomOptions, appMode: 'live', liveAvailable: true, devices, rooms: rooms.filter((r) => used.has(r.id)),
      energy: null, weather: null, security: null, automations: [],
      notifications: hub.events.map((e) => ({ id: e.id, kind: e.kind, at: e.at, level: e.level, key: e.key, params: e.params, read: e.read })),
      events: hub.events.map((e) => ({ id: e.id, at: e.at, kind: e.kind, key: e.key, params: e.params })),
      liveCommands: await enabledCapabilities(db, req.principal!.homeId), irrigationMaxMin: MAX_RUN_MIN,
      integrations: [{ id: 'homeassistant', name: 'Home Assistant', connectionType: 'cloud', status: hub.error ? 'error' : 'connected', lastSyncAt: hub.fullSyncAt },
        ...devices.filter((d) => d.plannedIntegrationId === 'tcl').map((d) => ({ id: 'tcl' as const, name: 'TCL Home', connectionType: 'cloud' as const, status: d.availability === 'online' ? 'connected' as const : 'error' as const, lastSyncAt: hub.fullSyncAt })),
        ...(hub.lifesmart.link ? [{ id: 'lifesmart' as const, name: 'LifeSmart', connectionType: 'local' as const, status: hub.lifesmart.online() ? 'connected' as const : 'error' as const, lastSyncAt: hub.lifesmart.link.lastContactAt }] : [])],
    }, who(req));
  };
  const write = (req: FastifyRequest, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => view(req));

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.get('/api/snapshot', async (req) => view(req));

  // Server-sent events: only devices the caller may see, only changes, ends after 10 min so a revoked session cannot keep listening.
  app.get('/api/stream', async (req, reply) => {
    const p = realUser(req);
    if (p.mode !== 'live') throw new HttpError(409, 'not_live');
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const visible = (devices: Device[]) => devices.filter((d) => canSeeDevice(p, d));
    const events = () => hub.events.filter((e) => can(p, e.kind === 'irrigation' ? 'irrigation.view' : 'appliances.view'));
    send('sync', { devices: visible(hub.devices()), meta: hub.meta(), events: events() });
    const onChange = (devices: Device[], meta: unknown) => send('devices', { devices: visible(devices), meta, events: events() });
    hub.on('change', onChange);
    metrics.sse++;
    // Each heartbeat re-checks the session: logout, block or expiry closes the stream within 25 s.
    const beat = setInterval(() => { void auth.authenticate(req.sessionToken).then((ok) => (ok ? res.write(': hb\n\n') : res.end()), () => res.end()); }, 25_000);
    const end = setTimeout(() => res.end(), 10 * 60_000);
    req.raw.on('close', () => { metrics.sse--; hub.off('change', onChange); clearInterval(beat); clearTimeout(end); });
  });

  // Real device commands: allowlisted, per-group switch (LIVE_COMMANDS), RBAC per device, confirmed only by the device's own new state.
  app.post('/api/live/devices/:id/commands', async (req, reply) => {
    const p = realUser(req);
    if (p.mode !== 'live') throw new HttpError(409, 'not_live');
    const cmd = liveCommandSchema.parse(req.body);
    const cap = capabilityOf(cmd);
    if (globalLock() && cmd.type !== 'irrigation_stop') throw new AuthError('forbidden', 'real commands are locked'); // closing the valve is never blocked
    if (cap && !(await enabledCapabilities(db, p.homeId)).includes(cap)) throw new AuthError('forbidden', 'this real-device function is not enabled by the owner');
    need(req, permissionOf(cmd));
    await hub.refresh();
    const { id } = z.object({ id: z.string().min(1).max(60) }).parse(req.params);
    const device = hub.devices().find((d) => d.id === id);
    if (!device || !canControlDevice(p, device)) throw new AuthError('forbidden', 'device not allowed');
    if (cmd.type === 'irrigation_start') hub.lastStart = { at: Date.now(), userId: p.userId };
    const status = await runLiveCommand(hub, device, cmd, cmd.type.startsWith('ac_') ? 25_000 : undefined); // the TCL cloud answers slower than the local gateway
    if (cmd.type === 'siren_power' && status === 'confirmed') await security.log(p.homeId, { kind: cmd.on ? 'siren_on' : 'siren_off', deviceKey: device.id, deviceName: device.name, reason: 'manual', actor: p.name, siren: cmd.on ? 'on' : 'off' }); // a person did this, no invented cause
    return reply.code(status === 'confirmed' ? 200 : 504).send({ status });
  });

  // Owner approves confirmed functions in the app; the global lock (env) overrides everything.
  // Owner-only, read-only Tuya OpenAPI check: auth, region, device spec and status. Never returns keys or local_key.
  app.get('/api/integrations/tuya/diagnostics', async (req) => {
    needUser(req, 'integrations.manage');
    const e = process.env;
    const have = { TUYA_ACCESS_ID: !!e.TUYA_ACCESS_ID, TUYA_ACCESS_SECRET: !!e.TUYA_ACCESS_SECRET, TUYA_UID: !!e.TUYA_UID, TUYA_DEVICE_ID: !!e.TUYA_DEVICE_ID };
    if (!Object.values(have).every(Boolean)) return { variables: have, ok: false };
    const hosts = e.TUYA_BASE_URL ? [e.TUYA_BASE_URL] : TUYA_HOSTS;
    const tried: { host: string; error: string }[] = [];
    for (const host of hosts) {
      const client = new TuyaClient({ accessId: e.TUYA_ACCESS_ID!, accessSecret: e.TUYA_ACCESS_SECRET!, uid: e.TUYA_UID!, baseUrl: host });
      try { await client.ping(); } catch (err) { tried.push({ host: new URL(host).host, error: err instanceof Error ? err.message : 'failed' }); continue; }
      const probe = await client.probe(e.TUYA_DEVICE_ID!);
      let list: unknown;
      try { list = (await client.devices()).map((d) => ({ category: d.category, product_name: d.product_name, online: d.online, isTarget: d.id === e.TUYA_DEVICE_ID })); } catch (err) { list = { error: err instanceof Error ? err.message : 'failed' }; }
      return { variables: have, ok: true, host: new URL(host).host, tried, devices: list, probe };
    }
    return { variables: have, ok: false, tried };
  });

  // Real weather for the home (Open-Meteo, requested directly for the saved house coordinates); nothing is invented when unavailable.
  app.get('/api/live/weather', async (req) => {
    needUser(req, 'irrigation.view');
    if (realUser(req).mode !== 'live') throw new HttpError(409, 'not_live');
    const p = realUser(req);
    const w = await deps.weather(p.homeId);
    if (w.available) void storeHours(db, p.homeId, [...(w.past ?? []), ...w.hourly], w.current?.condition).catch(() => undefined);
    return w;
  });
  registerBackupRoutes(app, { db, needUser });
  registerLocationRoutes(app, { db, needUser, fetch: deps.fetch });
  registerFridgeHistory(app, { db, needUser });
  registerRoomNameRoutes(app, { db, rooms: (req) => S(req).snapshot().rooms, notify: () => hub.pushAll(), needUser });
  registerDeviceMetaRoutes(app, { db, meta: hub.deviceMeta, devices: () => hub.devices(), notify: () => hub.pushAll(), roomIds: (req) => S(req).snapshot().rooms.map((r) => r.id), needUser, principal: who });
  // The automatic siren goes through the same checks as a tap: global lock, the owner's switch, a reachable siren. Nothing else may start it.
  const sirenRun = async (homeId: string, on: boolean, seconds?: number) => {
    const device = hub.devices().find((d) => d.deviceType === 'siren' && d.integrationId === 'lifesmart');
    if (!device) return 'unavailable_none' as const;
    if (on && globalLock()) return 'unavailable_locked' as const;
    if (on && !(await enabledCapabilities(db, homeId)).includes('lifesmart.siren')) return 'unavailable_disabled' as const;
    if (device.availability !== 'online' || device.stale) return 'unavailable_offline' as const;
    try { return (await runLiveCommand(hub, device, { type: 'siren_power', on, ...(seconds ? { seconds } : {}) })) === 'confirmed' ? 'on' as const : 'failed' as const; } catch { return 'failed' as const; }
  };
  const homeOf = async () => (await db.query<{ id: string }>('select id from homes limit 1'))[0]?.id ?? '';
  const security = new SecurityService(db, { notify: (homeId, m) => void push.notify(homeId, m), devices: () => hub.devices(), agentOnline: () => hub.lifesmart.online(),
    sirenOn: async (s) => sirenRun(await homeOf(), true, s), sirenOff: async () => sirenRun(await homeOf(), false) });
  security.start(async () => (await db.query<{ id: string }>('select id from homes limit 1'))[0]?.id ?? null);
  app.addHook('onClose', async () => security.stop());
  registerSecurityRoutes(app, { svc: security, needUser, has: (req, perm) => effectivePermissions(who(req)).has(perm) });
  registerLifeSmartRoutes(app, { db, store: hub.lifesmart, strict: deps.strict, needUser, realUser, onChange: (homeId, c) => security.onChange(homeId, c) });
  registerScheduleRoutes(app, { db, scheduler: deps.scheduler, weather: deps.weather, needUser, realUser });

  // Cycle history and consumption (real recorded cycles only).
  app.get('/api/live/irrigation/history', async (req) => {
    const p = needUser(req, 'irrigation.analytics');
    const runs = await db.query(`select started_at, ended_at, duration_sec, liters::float as liters, liters_quality, observation, source, user_id from irrigation_runs where home_id = $1 order by ended_at desc limit 100`, [p.homeId]);
    const days = await db.query(`select to_char(ended_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as day, count(*)::int as runs, coalesce(sum(liters), 0)::float as liters, count(liters)::int as measured, coalesce(sum(duration_sec) filter (where observation = 'full'), 0)::int as seconds, count(*) filter (where observation = 'full')::int as full_runs
      from irrigation_runs where home_id = $1 and ended_at > now() - interval '31 days' group by 1 order by 1`, [p.homeId]);
    const since = (await db.query<{ since: string | null }>(`select least((select collecting_since from irrigation_meta where home_id = $1), (select min(coalesce(started_at, ended_at)) from irrigation_runs where home_id = $1)) as since`, [p.homeId]))[0]?.since ?? null;
    return { runs, days, since };
  });

  // Water used per Bangkok day, from the counter readings (independent of how many cycles were observed).
  app.get('/api/live/irrigation/consumption', async (req) => {
    const p = needUser(req, 'irrigation.analytics');
    const rows = await db.query<{ read_at: Date; total_l: number }>(`select read_at, total_l::float as total_l from irrigation_meter where home_id = $1 and read_at > now() - interval '45 days' order by read_at`, [p.homeId]);
    return consumption(rows.map((r) => ({ at: new Date(r.read_at).getTime(), total: r.total_l })));
  });

  // Owner-only, read-only: is there Tuya log history to recover missed cycles from? Summary only (no ids, keys or raw payloads).
  app.get('/api/integrations/tuya/history-probe', async (req) => {
    needUser(req, 'integrations.manage');
    const e = process.env;
    if (!e.TUYA_ACCESS_ID || !e.TUYA_ACCESS_SECRET || !e.TUYA_DEVICE_ID) return { configured: false };
    const client = new TuyaClient({ accessId: e.TUYA_ACCESS_ID, accessSecret: e.TUYA_ACCESS_SECRET, uid: e.TUYA_UID ?? '', baseUrl: e.TUYA_BASE_URL ?? TUYA_HOSTS[0]! });
    return { configured: true, ...(await client.historyProbe(e.TUYA_DEVICE_ID)) };
  });

  app.get('/api/live/capabilities', async (req) => {
    const p = needUser(req, 'integrations.manage');
    return { locked: globalLock(), all: CAPABILITIES, enabled: await enabledCapabilities(db, p.homeId, false) };
  });
  app.put('/api/live/capabilities/:cap', async (req) => {
    const p = needUser(req, 'integrations.manage');
    if (p.role !== 'owner') throw new AuthError('forbidden', 'only the owner can enable real-device functions');
    const { cap } = z.object({ cap: z.enum(CAPABILITIES) }).parse(req.params);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query(`insert into live_capabilities (home_id, capability, enabled, updated_by) values ($1,$2,$3,$4)
      on conflict (home_id, capability) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`, [p.homeId, cap, enabled, p.userId]);
    return { locked: globalLock(), all: CAPABILITIES, enabled: await enabledCapabilities(db, p.homeId, false) };
  });

  app.post('/api/mode', async (req, reply) => {
    const { mode } = appModeSchema.parse(req.body);
    const p = realUser(req);
    if (mode === 'live' && !hub.configured) return reply.code(403).send({ error: 'live_unavailable', message: 'Live mode is unavailable until an integration is connected and verified' });
    await db.query('update sessions set mode = $2 where id = $1', [p.sessionId, mode]);
    p.mode = mode;
    return view(req);
  });

  // --- devices: visible and controllable only through the caller's permissions, rooms and device overrides
  app.post('/api/devices/:id/commands', async (req) => {
    const { id } = idParam.parse(req.params);
    const cmd = commandSchema.parse(req.body);
    const p = who(req);
    const device = S(req).deviceById(id);
    if (!device || !canSeeDevice(p, device)) throw new HttpError(404, 'not_found');
    if (!canControlDevice(p, device)) throw new AuthError('forbidden', 'cannot control this device');
    return write(req, () => S(req).command(id, cmd));
  });
  app.patch('/api/devices/:id', async (req) => {
    const p = need(req, 'devices.manage');
    const { id } = idParam.parse(req.params);
    const device = S(req).deviceById(id);
    if (!device || !canSeeDevice(p, device)) throw new HttpError(404, 'not_found');
    return write(req, () => S(req).moveDevice(id, deviceRoomSchema.parse(req.body).roomId));
  });

  app.post('/api/rooms', async (req) => { need(req, 'rooms.manage'); return write(req, () => S(req).addRoom(roomNameSchema.parse(req.body).name)); });
  app.patch('/api/rooms/:id', async (req) => { need(req, 'rooms.manage'); return write(req, () => S(req).renameRoom(idParam.parse(req.params).id, roomNameSchema.parse(req.body).name)); });
  app.delete('/api/rooms/:id', async (req) => { need(req, 'rooms.manage'); return write(req, () => S(req).deleteRoom(idParam.parse(req.params).id)); });

  // --- comfort modes and quick actions: only act on devices the caller may control, never on security
  app.post('/api/home/mode', async (req) => {
    const p = need(req, 'automations.execute');
    const { mode } = homeModeSchema.parse(req.body);
    return write(req, () => S(req).setHomeMode(mode, (d) => canControlDevice(p, d)));
  });
  app.post('/api/quick-actions/:id/run', async (req) => {
    const id = quick.parse((req.params as { id: string }).id);
    const p = need(req, id === 'lights_off' ? 'lighting.control' : 'climate.control');
    return write(req, () => S(req).quickAction(id, (d) => canControlDevice(p, d)));
  });

  // --- security system: separate permissions, nothing here is reachable from comfort scenarios
  app.post('/api/security/arm', async (req) => { need(req, 'security.arm'); return write(req, () => S(req).setArmed(true)); });
  app.post('/api/security/disarm', async (req) => { need(req, 'security.disarm'); return write(req, () => S(req).setArmed(false)); });
  app.post('/api/security/siren', async (req) => { need(req, 'siren.control'); return write(req, () => S(req).setSiren(sirenSchema.parse(req.body).on)); });

  app.patch('/api/automations/:id', async (req) => {
    const p = need(req, 'automations.manage');
    const a = S(req).automation(idParam.parse(req.params).id);
    if (a.category === 'security' && !can(p, 'security.configure')) throw new AuthError('forbidden', 'missing security.configure');
    return write(req, () => S(req).setAutomationEnabled(a.id, enabledSchema.parse(req.body).enabled));
  });
  app.post('/api/automations/:id/run', async (req) => {
    const p = need(req, 'automations.execute');
    const a = S(req).automation(idParam.parse(req.params).id);
    if (a.category === 'security') need(req, 'security.arm');
    return write(req, () => S(req).runAutomation(a.id, (d) => canControlDevice(p, d)));
  });
  app.post('/api/notifications/read', async (req) => write(req, () => (req.principal?.mode === 'live' ? hub.markRead() : S(req).markNotificationsRead())));
  app.post('/api/demo/reset', async (req) => { need(req, 'settings.manage'); return write(req, () => S(req).reset()); });

  // --- accounts
  app.post('/api/auth/accept-invite', { config: { rateLimit: { max: deps.strict ? 10 : 1e6, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token, password } = acceptInviteSchema.parse(req.body);
    await members.acceptInvitation(token, password);
    return reply.code(201).send({ ok: true });
  });
  app.post('/api/auth/reset-password', { config: { rateLimit: { max: deps.strict ? 10 : 1e6, timeWindow: '1 minute' } } }, async (req) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await members.resetPassword(token, password);
    return { ok: true };
  });

  app.get('/api/audit', async (req) => {
    const p = needUser(req, 'audit.view');
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(50),
      before: z.coerce.number().int().optional(),
      result: z.enum(['ok', 'denied', 'error']).optional(),
    }).parse(req.query);
    const rows = await db.query(
      `select id, at, user_id, user_name, action, target, result, mode, meta from audit_log
        where home_id = $1 and ($2::bigint is null or id < $2) and ($3::text is null or result = $3) order by id desc limit $4`,
      [p.homeId, q.before ?? null, q.result ?? null, q.limit]);
    return rows.map((r) => ({ ...r, id: Number(r.id) }));
  });

  // --- vendor integrations: credentials are write-only (stored encrypted, never returned)
  const PROVIDERS = ['lifesmart', 'tcl', 'xiaomi', 'tuya', 'solarcloud', 'homeassistant'] as const;
  const vendor = z.object({ id: z.enum(PROVIDERS) });
  const credentials = z.object({
    appKey: z.string().min(1).max(200), appToken: z.string().min(1).max(400),
    userId: z.string().max(200).optional(), userToken: z.string().max(400).optional(), region: z.string().max(20).optional(),
  }).strict();
  app.get('/api/integrations', async (req) => {
    const p = needUser(req, 'integrations.view');
    const rows = await db.query<{ id: string; account: string; status: ProviderStatus; device_count: number; last_sync_at: Date | null; last_error: string | null; has: boolean }>(
      'select id, account, status, device_count, last_sync_at, last_error, credentials_enc is not null as has from integrations where home_id = $1', [p.homeId]);
    const known = new Map(rows.map((r) => [r.id, r]));
    const connections: ProviderConnection[] = [
      ...rows.map((r) => ({ id: r.id as ProviderConnection['id'], account: r.account, status: r.status, deviceCount: r.device_count,
        lastSyncAt: r.last_sync_at?.toISOString() ?? null, error: r.last_error, hasCredentials: r.has })),
      // Vendors without a row yet. LifeSmart waits for the Open Platform review, so it is never shown as connectable.
      ...PROVIDERS.filter((id) => !known.has(id)).map((id) => ({ id, account: 'main', status: (id === 'lifesmart' ? 'pending_approval' : 'not_connected') as ProviderStatus,
        deviceCount: 0, lastSyncAt: null, error: null, hasCredentials: false })),
    ];
    return { encryptionReady: !!vault, items: connections };
  });
  app.put('/api/integrations/:id/credentials', async (req) => {
    const p = needUser(req, 'integrations.manage');
    const { id } = vendor.parse(req.params);
    const data = credentials.parse(req.body);
    if (!vault) throw new HttpError(503, 'encryption_not_configured');
    // Saved only. Status leaves not_connected after a real verified read, never on save.
    await db.query(
      `insert into integrations (home_id, id, account, status, credentials_enc) values ($1, $2, 'main', 'not_connected', $3)
       on conflict (home_id, id, account) do update set credentials_enc = excluded.credentials_enc, status = 'not_connected', connected_at = null, last_error = null`,
      [p.homeId, id, vault.encrypt(data as Record<string, string>)]);
    return { ok: true };
  });
  // Read-only look at what the gateway sees, so the owner can pick devices to import. Token stays on the server.
  app.get('/api/integrations/homeassistant/entities', async (req) => {
    const p = needUser(req, 'integrations.manage');
    const url = process.env.HA_URL, token = process.env.HA_TOKEN;
    if (!url || !token) throw new HttpError(503, 'ha_not_configured');
    const upsert = (status: ProviderStatus, count: number, err: string | null) => db.query(
      `insert into integrations (home_id, id, account, status, device_count, last_sync_at, last_error) values ($1, 'homeassistant', 'main', $2, $3, now(), $4)
       on conflict (home_id, id, account) do update set status = $2, device_count = $3, last_sync_at = now(), last_error = $4`, [p.homeId, status, count, err]);
    try {
      // Only the Xiaomi appliances and the Tuya sprinkler, every domain (sensor, number, select, switch, button...), so the owner can see what is readable and what is writable.
      const list = (await new HaClient(url, token).states()).filter((e) => /_(rd01j2|f35th)_|sprinkler_controller/.test(e.entity_id));
      await upsert('connected', list.length, null);
      return list.map((e) => ({ id: e.entity_id, name: e.attributes.friendly_name ?? null, state: e.state, deviceClass: e.attributes.device_class ?? null,
        unit: e.attributes.unit_of_measurement ?? null, min: e.attributes.min ?? null, max: e.attributes.max ?? null, step: e.attributes.step ?? null,
        options: e.attributes.options ?? null, updatedAt: e.last_updated }));
    } catch (e) {
      const code = e instanceof AdapterError ? e.code : 'upstream_error';
      await upsert(code === 'auth_failed' ? 'auth_required' : 'error', 0, e instanceof Error ? e.message : 'error');
      throw new HttpError(502, code);
    }
  });
  // Disconnect: forgets credentials and synced state of this vendor. Devices in the vendor app are untouched.
  app.delete('/api/integrations/:id/credentials', async (req) => {
    const p = needUser(req, 'integrations.manage');
    await db.query('delete from integrations where home_id = $1 and id = $2', [p.homeId, vendor.parse(req.params).id]);
    return { ok: true };
  });

  // --- per-user settings, kept in PostgreSQL
  // The caller's own limits that the snapshot cannot show: access expiry and per-device restrictions (counts only, never names of hidden devices).
  app.get('/api/me/access', async (req) => {
    const p = realUser(req);
    const [m] = await db.query<{ expires_at: Date | null }>('select expires_at from memberships where user_id = $1 and home_id = $2', [p.userId, p.homeId]);
    return { expiresAt: m?.expires_at ? new Date(m.expires_at).toISOString() : null, rooms: p.roomIds ? { limited: true, count: p.roomIds.length } : { limited: false, count: 0 }, devices: { allowed: p.deviceAllow.length, denied: p.deviceDeny.length } };
  });
  app.get('/api/me/settings', async (req) => {
    const p = realUser(req);
    const [row] = await db.query<{ settings: unknown }>('select settings from user_settings where user_id = $1', [p.userId]);
    return userSettingsSchema.parse(row?.settings ?? {});
  });
  app.put('/api/me/settings', async (req) => {
    const p = realUser(req);
    const settings = userSettingsSchema.parse(req.body);
    await db.query(
      'insert into user_settings (user_id, settings) values ($1, $2) on conflict (user_id) do update set settings = excluded.settings',
      [p.userId, JSON.stringify(settings)]);
    return settings;
  });

  app.get('/api/members', async (req) => members.list(realUser(req)));
  app.get('/api/members/:id/sessions', async (req) => members.sessionsOf(realUser(req), uuidParam.parse(req.params).id));
  app.patch('/api/members/:id', async (req) => {
    await members.update(realUser(req), uuidParam.parse(req.params).id, memberUpdateSchema.parse(req.body));
    return { ok: true };
  });
  app.post('/api/members/:id/block', async (req) => { await members.setBlocked(realUser(req), uuidParam.parse(req.params).id, true); return { ok: true }; });
  app.post('/api/members/:id/unblock', async (req) => { await members.setBlocked(realUser(req), uuidParam.parse(req.params).id, false); return { ok: true }; });
  app.delete('/api/members/:id', async (req) => { await members.revokeAccess(realUser(req), uuidParam.parse(req.params).id); return { ok: true }; });
  app.post('/api/members/:id/reset-link', async (req) => members.createResetLink(realUser(req), uuidParam.parse(req.params).id));

  app.get('/api/invitations', async (req) => members.listInvitations(realUser(req)));
  app.post('/api/invitations', async (req) => members.invite(realUser(req), inviteSchema.parse(req.body)));
  app.delete('/api/invitations/:id', async (req) => { await members.revokeInvitation(realUser(req), uuidParam.parse(req.params).id); return { ok: true }; });

  void auth;
}
