import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { DeviceMeta } from './device-meta.js';
import { LiveHub } from './hub.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
const hub = new LiveHub({ states: async () => [] } as never);
let ctx: Awaited<ReturnType<typeof buildApp>>;
let owner = '', viewer = '', token = '';
const call = (cookie: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });
const agent = (payload: object) => ctx.app.inject({ method: 'POST', url: '/api/agent/lifesmart', payload, headers: { ...H, authorization: `Bearer ${token}` } });
const sensor = (id: string, name: string, g: 0 | 1) => ({ id, name, cls: 'SL_SC_BG_V1', g, volts: 3.04 });
const base = { session: 'session-aaaa1111', version: '1', hub: 'up' as const };
const devices = async (c = owner) => ((await call(c, 'GET', '/api/snapshot')).json().devices as { id: string; name: string; roomId: string; state: Record<string, unknown> }[]).filter((d) => d.id.startsWith('lifesmart:'));
const login = async (email: string) => { const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: PW }, headers: H }); return `${r.cookies[0]!.name}=${r.cookies[0]!.value}`; };

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  owner = await login('o@example.com');
  await call(owner, 'POST', '/api/mode', { mode: 'live' });
  const inv = await call(owner, 'POST', '/api/invitations', { email: 'v@example.com', name: 'V', role: 'viewer' });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/accept-invite', payload: { token: inv.json().token, password: PW }, headers: H });
  viewer = await login('v@example.com');
  await call(viewer, 'POST', '/api/mode', { mode: 'live' });
  token = (await call(owner, 'POST', '/api/integrations/lifesmart/agent-token', {})).json().token;
  await agent({ ...base, snapshot: [sensor('k10', '10CUBE Door/Window Sensor', 1), sensor('k2', '2CUBE Door/Window Sensor', 0), sensor('k1', '1CUBE Door/Window Sensor', 1)] });
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

it('sensors start as "unassigned" in a fixed natural order, not by state', async () => {
  const d = await devices();
  expect(d.map((x) => x.name)).toEqual(['1CUBE', '2CUBE', '10CUBE']);
  expect(d.every((x) => x.state.userKind === 'unassigned')).toBe(true);
  await agent({ ...base, events: [{ seq: 1, id: 'k10', at: new Date().toISOString(), val: 0 }] }); // opening must not move a card
  expect((await devices()).map((x) => x.name)).toEqual(['1CUBE', '2CUBE', '10CUBE']);
});

it('name, kind and room survive new snapshots, agent restarts and a backend restart; the technical name stays visible', async () => {
  const id = 'lifesmart:local:k1';
  const rooms = (await call(owner, 'GET', '/api/snapshot')).json().roomOptions as { id: string }[];
  expect(rooms.length).toBeGreaterThan(0);
  const r = await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { name: 'Входная дверь', kind: 'door', roomId: rooms[0]!.id });
  expect(r.statusCode, r.body).toBe(200);
  await agent({ ...base, session: 'session-bbbb2222', snapshot: [sensor('k1', '1CUBE Door/Window Sensor', 0), sensor('k2', '2CUBE Door/Window Sensor', 0), sensor('k10', '10CUBE Door/Window Sensor', 0)] });
  const d = (await devices()).find((x) => x.id === id)!;
  expect(d).toMatchObject({ name: 'Входная дверь', roomId: rooms[0]!.id, state: { userKind: 'door', originalName: '1CUBE', open: true } });
  const fresh = new DeviceMeta(); await fresh.load(ctx.db); // what a restarted backend reads
  expect(fresh.get(id)).toEqual({ name: 'Входная дверь', kind: 'door', roomId: rooms[0]!.id });
  expect((await devices()).map((x) => x.state.originalName)).toEqual(['1CUBE', '2CUBE', '10CUBE']); // order does not follow the title
  await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { kind: 'window' });
  expect((await devices()).find((x) => x.id === id)).toMatchObject({ name: 'Входная дверь', state: { userKind: 'window' } });
  await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { name: null, kind: null, roomId: null });
  expect((await devices()).find((x) => x.id === id)).toMatchObject({ name: '1CUBE', roomId: '', state: { userKind: 'unassigned' } });
});

it('editing needs devices.manage, not just sensors.view; bad input is refused', async () => {
  const id = 'lifesmart:local:k2';
  expect((await devices(viewer)).length).toBe(3); // the viewer sees sensors...
  expect((await call(viewer, 'PATCH', `/api/live/devices/${id}/meta`, { name: 'X' })).statusCode).toBe(403); // ...but cannot rename them
  expect((await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { name: '' })).statusCode).toBe(400);
  expect((await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { roomId: 'no-such-room' })).statusCode).toBe(400);
  expect((await call(owner, 'PATCH', `/api/live/devices/${id}/meta`, { color: 'red' })).statusCode).toBe(400);
  expect((await call(owner, 'PATCH', '/api/live/devices/nope/meta', { name: 'X' })).statusCode).toBe(404);
  expect((await call(owner, 'GET', '/api/snapshot')).json().roomOptions).toBeDefined();
  expect((await call(viewer, 'GET', '/api/snapshot')).json().roomOptions).toBeUndefined();
});

describe('switch and siren (read-only)', () => {
  it('maps channels to read-only lights and the siren to a state-only device; nothing is controllable', async () => {
    const { ioToDevices } = await import('../integrations/lifesmart-local.js');
    const link = { online: true, lastContactAt: new Date().toISOString() };
    const sw = ioToDevices({ id: 'sw', name: 'Switch', cls: 'SL_SW_CP3_V3', ch: { L1: 1, L2: 0, L3: null } }, link, new Date().toISOString());
    expect(sw.map((d) => [d.deviceType, d.state.on, d.stateAccuracy])).toEqual([['light', true, 'confirmed'], ['light', false, 'confirmed'], ['light', undefined, 'unknown']]);
    const si = ioToDevices({ id: 'si', name: 'Siren', cls: 'SL_SW_MJ1_V1', ch: { P1: 0 } }, { online: false, lastContactAt: null }, new Date().toISOString());
    expect(si[0]?.deviceType).toBe('siren');
    expect(si[0]?.stateAccuracy).toBe('unknown');
    expect([...sw, ...si].every((d) => d.capabilities.length === 0)).toBe(true);
  });
});

it('meta renames a switch channel or siren without a door/window kind and keeps the technical name', async () => {
  const { ioToDevices } = await import('../integrations/lifesmart-local.js');
  const m = new DeviceMeta();
  const now = new Date().toISOString();
  const [l1] = ioToDevices({ id: 'sw', name: 'Switch', cls: 'SL_SW_CP3_V3', ch: { L1: 1 } }, { online: true, lastContactAt: now }, now);
  m.set(l1!.id, { name: 'Гостиная', kind: null, roomId: 'living' });
  const [out] = m.apply([l1!]);
  expect([out!.name, out!.roomId, out!.state.originalName, 'userKind' in out!.state]).toEqual(['Гостиная', 'living', 'Switch L1', false]);
});

it('a device can be taken out of its own room: "" means no room, null means back to the default', () => {
  const m = new DeviceMeta();
  const fridge = { id: 'ha:fridge', name: 'Fridge', roomId: 'kitchen', state: {}, deviceType: 'fridge' } as never;
  m.set('ha:fridge', { name: null, kind: null, roomId: '' });
  expect(m.apply([fridge])[0]!.roomId).toBe('');
  m.set('ha:fridge', { name: null, kind: null, roomId: null });
  expect(m.apply([fridge])[0]!.roomId).toBe('kitchen');
});

it('rooms can be renamed by someone who may manage rooms; empty or duplicate names are refused; null restores the original', async () => {
  const opts = () => call(owner, 'GET', '/api/snapshot').then((r) => r.json().roomOptions as { id: string; name: string }[]);
  const [a, b] = await opts();
  expect((await call(owner, 'PATCH', `/api/live/rooms/${a!.id}`, { name: 'Моя комната' })).statusCode).toBe(200);
  expect((await opts()).find((r) => r.id === a!.id)!.name).toBe('Моя комната');
  expect((await call(owner, 'PATCH', `/api/live/rooms/${b!.id}`, { name: 'моя комната' })).statusCode).toBe(409);
  expect((await call(owner, 'PATCH', `/api/live/rooms/${a!.id}`, { name: '  ' })).statusCode).toBe(400);
  expect((await call(viewer, 'PATCH', `/api/live/rooms/${a!.id}`, { name: 'X' })).statusCode).toBe(403);
  await call(owner, 'PATCH', `/api/live/rooms/${a!.id}`, { name: null });
  expect((await opts()).find((r) => r.id === a!.id)!.name).toBe(a!.name);
});
