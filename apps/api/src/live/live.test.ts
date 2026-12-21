import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { LiveHub } from './hub.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
const e = (entity_id: string, state: string) => ({ entity_id, state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
const ents = [e('sensor.x_rd01j2_temperature_p_3_1', '5'), e('sensor.x_f35th_status_p_2_2', 'Off')];
const hub = new LiveHub({ states: async () => ents } as never);
let omOk = true;
const omFetch = (async () => (omOk ? new Response(JSON.stringify({ hourly_units: { precipitation: 'mm', temperature_2m: '°C' }, current: { temperature_2m: 28 }, hourly: { time: [Date.parse('2026-12-21T01:00:00Z') / 1000], precipitation: [0], precipitation_probability: [0], temperature_2m: [28], weather_code: [0], is_day: [1] } })) : new Response('x', { status: 500 }))) as unknown as typeof fetch;
let ctx: Awaited<ReturnType<typeof buildApp>>;
let cookie = '';
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub, fetch: omFetch });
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

it('house location: saved only when the weather provider answers for it; invalid values are refused', async () => {
  const loc = { name: 'House', latitude: 8.0, longitude: 98.4, timezone: 'Asia/Bangkok' };
  await call('POST', '/api/mode', { mode: 'live' });
  expect((await call('GET', '/api/live/home-location')).json().location).toBeNull();
  expect((await call('PUT', '/api/live/home-location', { ...loc, latitude: 95 })).statusCode).toBe(400);
  expect((await call('PUT', '/api/live/home-location', { ...loc, timezone: 'Mars/Base' })).statusCode).toBe(400);
  omOk = false;
  expect((await call('PUT', '/api/live/home-location', loc)).statusCode).toBe(422);
  expect((await call('GET', '/api/live/home-location')).json().location).toBeNull();
  omOk = true;
  expect((await call('POST', '/api/live/home-location/check', loc)).json().ok).toBe(true);
  expect((await call('PUT', '/api/live/home-location', loc)).statusCode).toBe(200);
  expect((await call('GET', '/api/live/home-location')).json().location).toMatchObject({ name: 'House', latitude: 8, source: 'manual' });
});

it('keeps the TCL AC pair from the gateway feed, drops unrelated climate and switches', () => {
  const h = new LiveHub(null);
  h.setEntities([e('climate.split_ac_climate', 'cool'), e('switch.split_ac_beep_mode_switch', 'on'), e('climate.other_thing', 'off'), e('switch.garage_light', 'on'), e('light.kitchen', 'on')]);
  expect(h.entityList.map((x) => x.entity_id).sort()).toEqual(['climate.split_ac_climate', 'switch.split_ac_beep_mode_switch']);
  expect(h.devices().map((d) => d.deviceType)).toEqual(['ac']);
});

it('TCL AC over HTTP: off for everyone until the owner switches it on, then the command reaches the gateway', async () => {
  const calls: string[] = [];
  const ac = { entity_id: 'climate.split_ac_climate', state: 'cool', attributes: { temperature: 26, min_temp: 16, max_temp: 36 }, last_updated: '2026-12-21T07:00:00Z' };
  const acHub = new LiveHub({ states: async () => acHub.entityList, callService: async (_d: string, s: string) => { calls.push(s); acHub.setEntities([{ ...ac, state: 'off' }, e('switch.split_ac_beep_mode_switch', 'on')]); } } as never);
  acHub.setEntities([ac, e('switch.split_ac_beep_mode_switch', 'on')]);
  const c2 = await buildApp({ relaxLimits: true, hub: acHub, fetch: omFetch });
  await c2.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o2@example.com', name: 'O', password: PW }, headers: H });
  const r = await c2.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'o2@example.com', password: PW }, headers: H });
  const ck = r.cookies.find((x) => x.name === '__Host-sh_session')!;
  const go = (method: 'POST' | 'PUT', url: string, payload: object) => c2.app.inject({ method, url, payload, headers: { ...H, cookie: `${ck.name}=${ck.value}` } });
  await go('POST', '/api/mode', { mode: 'live' });
  const id = 'homeassistant:climate.split_ac_climate';
  expect((await go('POST', `/api/live/devices/${id}/commands`, { type: 'ac_power', on: false })).statusCode).toBe(403); // switch is off by default
  expect(calls).toEqual([]);
  expect((await go('PUT', '/api/live/capabilities/climate.power', { enabled: true })).statusCode).toBe(200);
  expect((await go('POST', `/api/live/devices/${id}/commands`, { type: 'ac_target', value: 24 })).statusCode).toBe(403); // another function stays off
  expect((await go('POST', `/api/live/devices/${id}/commands`, { type: 'ac_power', on: false })).statusCode).toBe(200);
  expect(calls).toEqual(['turn_off']);
  await c2.app.close();
});
