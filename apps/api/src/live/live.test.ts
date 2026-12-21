import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { LiveHub } from './hub.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
const e = (entity_id: string, state: string) => ({ entity_id, state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
const ents = [e('sensor.x_rd01j2_temperature_p_3_1', '5'), e('sensor.x_f35th_status_p_2_2', 'Off')];
const hub = new LiveHub({ states: async () => ents } as never);
let ctx: Awaited<ReturnType<typeof buildApp>>;
let cookie = '';
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'o@example.com', password: PW }, headers: H });
  const c = r.cookies.find((x) => x.name === '__Host-sh_session')!;
  cookie = `${c.name}=${c.value}`;
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

it('demo shows demo devices, live shows only real ones and never writes the sandbox', async () => {
  const demo = (await call('GET', '/api/snapshot')).json();
  expect(demo.appMode).toBe('demo');
  expect(demo.devices.some((d: { isDemo: boolean }) => !d.isDemo)).toBe(false);

  expect((await call('POST', '/api/mode', { mode: 'live' })).statusCode).toBe(200);
  const live = (await call('GET', '/api/snapshot')).json();
  expect(live.appMode).toBe('live');
  expect(live.devices.map((d: { deviceType: string }) => d.deviceType).sort()).toEqual(['fridge', 'washer']);
  expect(live.devices.every((d: { isDemo: boolean }) => !d.isDemo)).toBe(true);
  expect(live.automations).toEqual([]);
  expect((await call('POST', '/api/home/mode', { mode: 'away' })).statusCode).toBe(409);
  // verified functions are allowed for the owner by default (this fixture has no target entity, so the device refuses with 400); an explicit owner "off" gives 403
  expect((await call('POST', '/api/live/devices/homeassistant:fridge/commands', { type: 'fridge_target', zone: 'fridge', value: 4 })).statusCode).toBe(400);
  expect((await call('PUT', '/api/live/capabilities/fridge.temperature', { enabled: false })).statusCode).toBe(200);
  expect((await call('POST', '/api/live/devices/homeassistant:fridge/commands', { type: 'fridge_target', zone: 'fridge', value: 4 })).statusCode).toBe(403);
  expect((await call('POST', '/api/live/devices/homeassistant:fridge/commands', { type: 'anything_else' })).statusCode).toBe(400);

  await call('POST', '/api/mode', { mode: 'demo' });
  expect((await call('GET', '/api/snapshot')).json().devices.some((d: { isDemo: boolean }) => !d.isDemo)).toBe(false);
});
