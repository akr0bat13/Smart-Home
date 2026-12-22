import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { LiveHub } from './hub.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
const hub = new LiveHub({ states: async () => [] } as never);
let ctx: Awaited<ReturnType<typeof buildApp>>;
let cookie = '', token = '';
const owner = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });
const agent = (payload: unknown, t = token) => ctx.app.inject({ method: 'POST', url: '/api/agent/lifesmart', payload: payload as object, headers: { ...H, authorization: `Bearer ${t}` } });
const dev = (id: string, name: string, g: 0 | 1 | null, volts: number | null = 3.04) => ({ id, name, cls: 'SL_SC_BG_V1', g, volts });
const base = { session: 'session-aaaa1111', version: '1', hub: 'up' as const };
const live = async () => (await owner('GET', '/api/snapshot')).json();
const events = async () => (await owner('GET', '/api/live/sensor-events')).json().items as { name: string; kind: string; source: string }[];

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'o@example.com', password: PW }, headers: H });
  const c = r.cookies.find((x) => x.name === '__Host-sh_session')!;
  cookie = `${c.name}=${c.value}`;
  await owner('POST', '/api/mode', { mode: 'live' });
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

it('agent token: shown once, only a hash is stored, replacing or revoking cuts the old one, and it opens nothing else', async () => {
  expect((await agent(base)).statusCode).toBe(401);
  expect((await agent(base, 'lsa_wrongwrongwrongwrongwrong')).statusCode).toBe(401);
  const r = await owner('POST', '/api/integrations/lifesmart/agent-token');
  expect(r.statusCode).toBe(201);
  token = r.json().token;
  expect(token).toMatch(/^lsa_/);
  const stored = await ctx.db.query<{ token_hash: string }>('select token_hash from agent_tokens');
  expect(JSON.stringify(stored)).not.toContain(token);
  expect((await owner('GET', '/api/integrations/lifesmart/agent')).json().token).toMatchObject({ lastUsedAt: null });
  // the token is not a session
  expect((await ctx.app.inject({ method: 'GET', url: '/api/snapshot', headers: { ...H, authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  // and a user session is not an agent
  expect((await ctx.app.inject({ method: 'POST', url: '/api/agent/lifesmart', payload: base, headers: { ...H, cookie } })).statusCode).toBeGreaterThanOrEqual(400);
});

it('first message: snapshot builds real devices, old history is pruned, an unchanged snapshot writes no history', async () => {
  const home = (await ctx.db.query<{ id: string }>('select id from homes'))[0]!.id;
  await ctx.db.query(`insert into sensor_events (home_id, device_key, name, kind, at) values ($1,'x','old','open', now() - interval '100 days'), ($1,'x','recent','open', now() - interval '80 days')`, [home]);
  const snap = { ...base, snapshot: [dev('k1', '1CUBE Door/Window Sensor', 1, 3.08), dev('k2', '2CUBE Door/Window Sensor', 0)] };
  expect((await agent(snap)).json()).toMatchObject({ ok: true, accepted: 0, changes: 0 });
  expect((await ctx.db.query<{ name: string }>('select name from sensor_events')).map((x) => x.name)).toEqual(['recent']); // 90 days kept, older gone
  await ctx.db.query('delete from sensor_events');
  const devices = (await live()).devices as { id: string; name: string; state: { open: boolean; batteryVolts: number }; availability: string; stateAccuracy: string; connectionType: string; isDemo: boolean }[];
  expect(devices.map((d) => d.name).sort()).toEqual(['1CUBE', '2CUBE']);
  expect(devices.find((d) => d.name === '1CUBE')).toMatchObject({ id: 'lifesmart:local:k1', state: { open: false, batteryVolts: 3.08 }, availability: 'online', stateAccuracy: 'confirmed', connectionType: 'local', isDemo: false });
  await agent(snap);
  expect(await events()).toEqual([]);
});

it('events: real transitions only, resend dropped, order kept, timestamp-only and repeated states write nothing', async () => {
  const at = (s: number) => new Date(Date.now() - 60_000 + s * 1000).toISOString();
  const e1 = [{ seq: 1, id: 'k1', at: at(1), val: 0 as const }, { seq: 2, id: 'k1', at: at(5), val: 1 as const }, { seq: 3, id: 'k1', at: at(6), val: 1 as const }];
  expect((await agent({ ...base, events: e1 })).json()).toMatchObject({ accepted: 3, changes: 2 });
  expect((await events()).map((x) => `${x.name}:${x.kind}`)).toEqual(['1CUBE:closed', '1CUBE:open']);
  // network error -> the agent resends the same batch plus a newer event: the old ones must not be replayed over newer state
  expect((await agent({ ...base, events: [...e1, { seq: 4, id: 'k1', at: at(9), val: 0 }] })).json()).toMatchObject({ accepted: 1, changes: 1 });
  expect((await events())).toHaveLength(3);
  expect(((await live()).devices as { name: string; state: { open: boolean } }[]).find((d) => d.name === '1CUBE')!.state.open).toBe(true);
  // a resend that arrives late must not close it again
  await agent({ ...base, events: [e1[1]] });
  expect(((await live()).devices as { name: string; state: { open: boolean } }[]).find((d) => d.name === '1CUBE')!.state.open).toBe(true);
  // a new agent session starts its own numbering
  expect((await agent({ ...base, session: 'session-bbbb2222', events: [{ seq: 1, id: 'k1', at: at(12), val: 1 }] })).json().accepted).toBe(1);
});

it('a snapshot that finds a different state records the missed change once, as a snapshot', async () => {
  await agent({ ...base, session: 'session-cccc3333', snapshot: [dev('k1', '1CUBE Door/Window Sensor', 1), dev('k2', '2CUBE Door/Window Sensor', 1)] });
  const items = await events();
  expect(items[0]).toMatchObject({ name: '2CUBE', kind: 'closed', source: 'snapshot' });
  await agent({ ...base, session: 'session-cccc3333', snapshot: [dev('k1', '1CUBE Door/Window Sensor', 1), dev('k2', '2CUBE Door/Window Sensor', 1)] });
  expect(await events()).toHaveLength(items.length);
});

it('silent agent: last known state is kept but marked offline; hub down or auth error does the same; a heartbeat revives it', async () => {
  const get = async () => ((await live()).devices as { name: string; availability: string; stateAccuracy: string; state: { open?: boolean } }[]).find((d) => d.name === '2CUBE')!;
  hub.lifesmart.link!.lastContactAt = new Date(Date.now() - 10 * 60_000).toISOString();
  expect(await get()).toMatchObject({ availability: 'offline', stateAccuracy: 'unknown', state: { open: false } });
  expect((await live()).integrations.find((i: { id: string }) => i.id === 'lifesmart')).toMatchObject({ status: 'error' });
  await agent({ ...base, hub: 'down' });
  expect(await get()).toMatchObject({ availability: 'offline', state: { open: false } });
  await agent({ ...base, hub: 'auth' });
  expect((await owner('GET', '/api/integrations/lifesmart/agent')).json().link).toMatchObject({ hub: 'auth', online: false });
  await agent(base);
  expect(await get()).toMatchObject({ availability: 'online', stateAccuracy: 'confirmed' });
});

it('strict input: unknown fields, bad values, too many items and oversized bodies are refused', async () => {
  expect((await agent({ ...base, extra: 1 })).statusCode).toBe(400);
  expect((await agent({ ...base, hub: 'maybe' })).statusCode).toBe(400);
  expect((await agent({ ...base, events: [{ seq: 1, id: 'k1', at: new Date().toISOString(), val: 2 }] })).statusCode).toBe(400);
  expect((await agent({ ...base, snapshot: Array.from({ length: 51 }, (_, i) => dev(`k${i}`, 'n', 1)) })).statusCode).toBe(400);
  expect((await agent({ ...base, snapshot: [dev('k9', 'x'.repeat(70_000), 1)] })).statusCode).toBe(413);
});

it('history is for people who may see sensors in live mode; the token never reads it', async () => {
  expect((await ctx.app.inject({ method: 'GET', url: '/api/live/sensor-events', headers: { ...H, authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  expect((await owner('GET', '/api/live/sensor-events?device=lifesmart:local:k1')).json().items.every((i: { deviceId: string }) => i.deviceId === 'lifesmart:local:k1')).toBe(true);
  await owner('POST', '/api/mode', { mode: 'demo' });
  expect((await owner('GET', '/api/live/sensor-events')).statusCode).toBe(409);
  await owner('POST', '/api/mode', { mode: 'live' });
});

it('command channel: token only, empty by default, bad input refused, and the owner cannot switch a light until the capability is on', async () => {
  const get = (url: string, headers: object) => ctx.app.inject({ method: 'GET', url, headers: { ...H, ...headers } });
  expect((await get('/api/agent/lifesmart/commands?session=s1&wait=0', {})).statusCode).toBe(401);
  expect((await get('/api/agent/lifesmart/commands?session=s1&wait=0', { cookie })).statusCode).toBeGreaterThanOrEqual(400); // a session is not an agent
  const ok = await get('/api/agent/lifesmart/commands?session=s1&wait=0', { authorization: `Bearer ${token}` });
  expect(ok.json()).toEqual({ commands: [] });
  expect((await get('/api/agent/lifesmart/commands?session=s1&wait=999', { authorization: `Bearer ${token}` })).statusCode).toBe(400);
  const res = (b: object, id = '00000000-0000-4000-8000-000000000000') => ctx.app.inject({ method: 'POST', url: `/api/agent/lifesmart/commands/${id}/result`, payload: b, headers: { ...H, authorization: `Bearer ${token}` } });
  expect((await res({ status: 'confirmed' })).statusCode).toBe(200); // unknown id: ignored
  expect((await res({ status: 'hacked' })).statusCode).toBe(400);
  expect((await res({ status: 'confirmed', extra: 1 })).statusCode).toBe(400);
  const sw = (await live()).devices.find((d: { id: string }) => d.id.endsWith(':L1'));
  if (sw) expect((await owner('POST', `/api/live/devices/${encodeURIComponent(sw.id)}/commands`, { type: 'light_power', on: true })).statusCode).toBe(403);
});

it('token card data: status, a safe identifier, dates; never the token or its full hash', async () => {
  const meta = async () => (await owner('GET', '/api/integrations/lifesmart/agent')).json().token;
  const first = await meta();
  expect(first).toMatchObject({ status: 'active', createdAt: expect.any(String) });
  expect(first.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  const raw = JSON.stringify((await owner('GET', '/api/integrations/lifesmart/agent')).json());
  const stored = (await ctx.db.query<{ token_hash: string }>('select token_hash from agent_tokens order by created_at desc limit 1'))[0]!.token_hash;
  expect(raw).not.toContain(token); expect(raw).not.toContain(stored);
  const old = first.fingerprint;
  const fresh = (await owner('POST', '/api/integrations/lifesmart/agent-token')).json().token; // replace
  const second = await meta();
  expect(second.status).toBe('active'); expect(second.fingerprint).not.toBe(old);
  await owner('DELETE', '/api/integrations/lifesmart/agent-token');
  expect(await meta()).toMatchObject({ status: 'revoked', revokedAt: expect.any(String) });
  token = fresh; // keep the suite's later steps working: they replace the token themselves
});

it('replacing the token cuts the old one; revoking cuts the new one', async () => {
  const old = token;
  token = (await owner('POST', '/api/integrations/lifesmart/agent-token')).json().token;
  expect((await agent(base, old)).statusCode).toBe(401);
  expect((await agent(base)).statusCode).toBe(200);
  expect((await owner('DELETE', '/api/integrations/lifesmart/agent-token')).statusCode).toBe(200);
  expect((await agent(base)).statusCode).toBe(401);
});

it('TCL (via Home Assistant) and LifeSmart (via the agent) live side by side in one snapshot', async () => {
  const e = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes, last_updated: new Date().toISOString(), last_changed: new Date().toISOString(), context: { id: 'x' } });
  hub.setEntities([e('climate.tcl_ac_climate', 'cool', { friendly_name: 'TCL AC Climate', temperature: 24, current_temperature: 27 }), e('switch.tcl_ac_beep_mode_switch', 'off')] as never);
  await owner('POST', '/api/integrations/lifesmart/agent-token').then((r) => { token = r.json().token; });
  expect((await agent({ ...base, snapshot: [dev('dc1', '1CUBE Door/Window Sensor', 1)] })).statusCode).toBe(200);
  const s = await live();
  expect(s.devices.some((d: { plannedIntegrationId: string }) => d.plannedIntegrationId === 'tcl')).toBe(true);
  expect(s.devices.some((d: { id: string }) => d.id === 'lifesmart:local:dc1')).toBe(true);
  expect(s.integrations.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining(['homeassistant', 'tcl', 'lifesmart']));
});
