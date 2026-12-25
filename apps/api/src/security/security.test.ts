import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Device } from '@smart-home/shared';
import { buildApp } from '../app.js';
import { LiveHub } from '../live/hub.js';
import { problemsOf, stateOf, triggers, DEFAULT_CFG } from './rules.js';
import { SecurityService } from './service.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
const hub = new LiveHub({ states: async () => [] } as never);
let ctx: Awaited<ReturnType<typeof buildApp>>;
let owner = '', viewer = '', token = '', seq = 0;
const call = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });
const agent = (payload: object) => ctx.app.inject({ method: 'POST', url: '/api/agent/lifesmart', payload, headers: { ...H, authorization: `Bearer ${token}` } });
const sensor = (id: string, g: 0 | 1) => ({ id, name: `${id} Door/Window Sensor`, cls: 'SL_SC_BG_V1', g, volts: 3.04 });
const base = { session: 'session-aaaa1111', version: '1', hub: 'up' as const };
const open = (id: string, at = new Date().toISOString()) => agent({ ...base, events: [{ seq: ++seq, id, at, val: 0 }] });
const shut = (id: string) => agent({ ...base, events: [{ seq: ++seq, id, at: new Date().toISOString(), val: 1 }] });
const sec = async () => (await call(owner, 'GET', '/api/live/security')).json();
const kinds = async () => ((await call(owner, 'GET', '/api/live/security/events')).json().items as { kind: string }[]).map((e) => e.kind);
const login = async (email: string) => { const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: PW }, headers: H }); return `${r.cookies[0]!.name}=${r.cookies[0]!.value}`; };
const cfg = (a: object, n: object = a) => ({ away: { sensors: null, exitDelay: 0, entryDelay: 0, notify: true, sirenAuto: false, sirenSeconds: 5, ...a }, night: { sensors: null, exitDelay: 0, entryDelay: 0, notify: true, sirenAuto: false, sirenSeconds: 5, ...n } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  owner = await login('o@example.com'); await call(owner, 'POST', '/api/mode', { mode: 'live' });
  const inv = await call(owner, 'POST', '/api/invitations', { email: 'v@example.com', name: 'V', role: 'viewer' });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/accept-invite', payload: { token: inv.json().token, password: PW }, headers: H });
  viewer = await login('v@example.com'); await call(viewer, 'POST', '/api/mode', { mode: 'live' });
  token = (await call(owner, 'POST', '/api/integrations/lifesmart/agent-token', {})).json().token;
  await agent({ ...base, snapshot: [sensor('a', 1), sensor('b', 1)] });
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

it('default is Home; viewing needs its own permission; the automatic siren is bounded to the tested duration', async () => {
  expect(await sec()).toMatchObject({ mode: 'home', state: 'disarmed', controlledCount: 0 });
  expect((await call(viewer, 'GET', '/api/live/security')).statusCode).toBe(403);
  expect((await call(viewer, 'POST', '/api/live/security/mode', { mode: 'away' })).statusCode).toBe(403);
  expect((await call(viewer, 'PUT', '/api/live/security/config', cfg({}))).statusCode).toBe(403);
  expect((await call(owner, 'PUT', '/api/live/security/config', cfg({ sirenAuto: true, sirenSeconds: 5 }))).statusCode).toBe(400); // locked until the owner confirms the relay timer
  process.env.SIREN_AUTO_UNLOCKED = '1';
  expect((await call(owner, 'PUT', '/api/live/security/config', cfg({ sirenAuto: true, sirenSeconds: 6 }))).statusCode).toBe(400); // not an offered duration
  expect((await call(owner, 'PUT', '/api/live/security/config', cfg({ sirenAuto: true, sirenSeconds: 15 }))).statusCode).toBe(400); // longer than the confirmed step (5 s)
  delete process.env.SIREN_AUTO_UNLOCKED;
  expect((await call(owner, 'PUT', '/api/live/security/config', cfg({ entryDelay: 999 }))).statusCode).toBe(400);
  expect((await call(owner, 'PUT', '/api/live/security/config', cfg({}, { sensors: ['lifesmart:local:a'] }))).statusCode).toBe(200);
});

it('Home: sensors change, nothing alarms; arming with an open door asks first and lists it, a conscious force arms with a journal entry', async () => {
  await open('a'); await shut('a');
  expect(await kinds()).toEqual(['settings_changed']);
  await open('b');
  const r = await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' });
  expect(r.statusCode).toBe(409);
  expect(r.json()).toMatchObject({ error: 'preflight', problems: [{ name: 'b', reason: 'open' }] });
  expect((await sec()).mode).toBe('home'); // nothing changed by the refused attempt
  expect((await call(owner, 'POST', '/api/live/security/mode', { mode: 'away', force: true })).statusCode).toBe(200);
  expect(await sec()).toMatchObject({ mode: 'away', state: 'limited', controlledCount: 2 });
  expect((await kinds()).slice(0, 2)).toEqual(['mode_changed', 'armed_limited']);
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' });
  await shut('b');
});

it('Away: a fresh open event of a controlled sensor raises one alarm; resends, old events and reconnect snapshots do not', async () => {
  expect((await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' })).statusCode).toBe(200);
  expect((await sec()).state).toBe('armed');
  const at = new Date().toISOString(), ev = { ...base, events: [{ seq: ++seq, id: 'a', at, val: 0 as const }] };
  await agent(ev); await agent(ev); // the same message twice (network retry)
  const s = await sec();
  expect(s).toMatchObject({ state: 'alarm', alarm: { device: expect.stringContaining('a') } });
  expect((await kinds()).filter((k) => k === 'alarm')).toHaveLength(1);
  const first = (await call(owner, 'GET', '/api/live/security/events')).json().items.find((e: { kind: string }) => e.kind === 'alarm');
  expect(first).toMatchObject({ mode: 'away', reason: 'door_open', siren: 'auto_off', deviceName: 'a' }); // the automatic siren never runs
  await shut('a'); await open('a'); // a second opening during the same alarm: journaled on its own, still one incident
  expect((await kinds()).filter((k) => k === 'alarm')).toHaveLength(1);
  expect((await kinds())).toContain('additional_open');
  await agent({ ...base, snapshot: [sensor('a', 1), sensor('b', 0)] }); // reconnect: b found open
  expect((await kinds())[0]).toBe('reconnect_open');
  expect((await kinds()).filter((k) => k === 'alarm')).toHaveLength(1);
  expect((await call(owner, 'POST', '/api/live/security/alarm/stop')).json()).toMatchObject({ alarm: null });
  await shut('b'); await open('b', new Date(Date.now() - 5 * 60_000).toISOString()); // an old event
  expect((await sec()).alarm).toBeNull();
});

it('Night: only its own sensors count; an uncontrolled door raises nothing', async () => {
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); await shut('b'); await shut('a');
  expect((await call(owner, 'POST', '/api/live/security/mode', { mode: 'night' })).statusCode).toBe(200);
  expect(await sec()).toMatchObject({ mode: 'night', controlledCount: 1 });
  await open('b');
  expect((await sec()).alarm).toBeNull(); // b is not controlled at night
  await open('a');
  expect((await sec()).state).toBe('alarm');
});

it('entry delay: disarming in time cancels it, letting it run raises the alarm; a restart keeps the mode and raises nothing', async () => {
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); await shut('a'); await shut('b');
  await call(owner, 'PUT', '/api/live/security/config', cfg({ entryDelay: 1 }));
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' });
  await open('a');
  expect((await sec()).state).toBe('entry_delay');
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' });
  await wait(1300);
  expect((await sec()).alarm).toBeNull(); // disarmed within the delay
  await shut('a'); await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' });
  await open('a'); await wait(1300);
  expect((await sec()).state).toBe('alarm');
  const reborn = new SecurityService(ctx.db, { devices: () => hub.devices(), agentOnline: () => true });
  const home = (await ctx.db.query<{ id: string }>('select id from homes'))[0]!.id;
  expect(await reborn.view(home, '00000000-0000-0000-0000-000000000000')).toMatchObject({ mode: 'away' }); // same mode after a "restart"
  expect(await kinds()).not.toContain('agent_lost');
});

it('an open window can be left out for this arming period only; it returns under guard once closed; a reopening then alarms', async () => {
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); await shut('a'); await shut('b');
  await call(owner, 'PUT', '/api/live/security/config', cfg({ exitDelay: 0, entryDelay: 0 }));
  await open('b');
  const A = 'lifesmart:local:a', B = 'lifesmart:local:b';
  const r = await call(owner, 'POST', '/api/live/security/mode', { mode: 'away', exclude: [A, B] }); // a is closed: only the open one can be excluded
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject({ mode: 'away', state: 'armed', controlledCount: 2, excludedCount: 1, unavailableCount: 0, excluded: [{ id: B }] });
  expect((await sec()).config.away.sensors).toBeNull(); // the saved list is untouched
  await open('a'); // a different window while b is excluded: alarm
  expect((await sec()).state).toBe('alarm');
  await call(owner, 'POST', '/api/live/security/alarm/stop');
  await shut('b'); // confirmed closed: back under guard
  expect(await sec()).toMatchObject({ excludedCount: 0 });
  expect((await kinds())).toEqual(expect.arrayContaining(['sensor_excluded', 'sensor_rearmed']));
  await shut('a'); await open('b'); // its reopening is an alarm now
  expect((await sec()).state).toBe('alarm');
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' });
  await shut('b');
  await open('b');
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' }).then((x) => expect(x.statusCode).toBe(409)); // open and not excluded: still asks
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'away', exclude: [B] });
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); // the exclusion ends with the arming period
  await shut('b');
  expect((await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' })).json().excludedCount).toBe(0);
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' });
});

it('a pending entry delay is journaled as cancelled by a restart, never turned into an alarm', async () => {
  await call(owner, 'PUT', '/api/live/security/config', cfg({ exitDelay: 0, entryDelay: 60 }));
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' });
  await open('a');
  expect((await sec()).state).toBe('entry_delay');
  const home = (await ctx.db.query<{ id: string }>('select id from homes'))[0]!.id;
  const reborn = new SecurityService(ctx.db, { devices: () => hub.devices(), agentOnline: () => true });
  reborn.start(async () => home, 3_600_000);
  await wait(200); reborn.stop();
  expect((await kinds())[0]).toBe('entry_cancelled');
  expect((await sec()).alarm).toBeNull();
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); await shut('a');
});

it('exit delay is a grace period, the journal and read marks work, mode changes are audited', async () => {
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'home' }); await shut('a');
  await call(owner, 'PUT', '/api/live/security/config', cfg({ exitDelay: 30, entryDelay: 0 }));
  await call(owner, 'POST', '/api/live/security/mode', { mode: 'away' });
  expect((await sec()).state).toBe('arming');
  await open('a'); // inside the exit delay
  expect((await sec()).alarm).toBeNull();
  expect((await sec()).unread).toBeGreaterThan(0);
  await call(owner, 'POST', '/api/live/security/events/read');
  expect((await sec()).unread).toBe(0);
  const audit = await ctx.db.query<{ action: string }>("select action from audit_log where action like 'security.%'");
  expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['security.mode', 'security.config', 'security.alarmStop']));
});

it('pure rules: unavailable or unknown sensors are listed, never skipped; entry needs a real fresh open', () => {
  const dev = (id: string, o: Partial<Device> & { open?: unknown }): Device => ({ id, name: id, deviceType: 'door_sensor', availability: 'online', stale: false, state: { open: false }, ...o }) as unknown as Device;
  const ds = [dev('ok', {}), dev('off', { availability: 'offline' }), dev('old', { stale: true }), dev('unk', { state: { open: null } }), dev('op', { state: { open: true } })];
  expect(problemsOf(DEFAULT_CFG.away, ds).map((p) => `${p.name}:${p.reason}`)).toEqual(['off:offline', 'old:stale', 'unk:unknown', 'op:open']);
  expect(stateOf({ mode: 'away', armedAt: 0, now: 1, alarm: false, entryUntil: null, agentOnline: false, problems: [] })).toBe('agent_down');
  const t = { mode: 'away' as const, cfg: DEFAULT_CFG.away, armedAt: 0, now: Date.now(), id: 'x', open: true, at: new Date().toISOString(), source: 'event' as const, alarmActive: false };
  expect(triggers(t)).toBe('start');
  expect(triggers({ ...t, source: 'snapshot' })).toBe('reconnect');
  expect(triggers({ ...t, open: false })).toBeNull();
  expect(triggers({ ...t, mode: 'home' })).toBeNull();
  expect(triggers({ ...t, alarmActive: true })).toBe('additional');
  expect(triggers({ ...t, sequenceRunning: true })).toBe('additional');
  expect(triggers({ ...t, excluded: ['x'] })).toBeNull();
  expect(problemsOf(DEFAULT_CFG.away, ds, ['op', 'off']).map((p) => p.name)).toEqual(['off', 'old', 'unk']); // an excluded sensor is exempt only while open
  expect(triggers({ ...t, at: new Date(Date.now() - 120_000).toISOString() })).toBeNull();
});

const door = (id: string, open: boolean) => ({ id: `lifesmart:local:${id}`, name: id, deviceType: 'door_sensor', availability: 'online', stale: false, state: { open } }) as unknown as Device;
async function sirenRig(sirenAuto: boolean, result: 'on' | 'failed' | 'unavailable_offline' = 'on') {
  process.env.SIREN_AUTO_UNLOCKED = '1'; process.env.SIREN_CONFIRMED_S = '30';
  const home = (await ctx.db.query<{ id: string }>('select id from homes'))[0]!.id;
  const calls: string[] = [];
  const svc = new SecurityService(ctx.db, { devices: () => [door('a', false), door('b', false)], agentOnline: () => true,
    sirenOn: async (s) => { calls.push(`on:${s}`); return result; }, sirenOff: async () => { calls.push('off'); return 'on'; } });
  await call(owner, 'PUT', '/api/live/security/config', cfg({ sirenAuto, sirenSeconds: 5, entryDelay: 0, exitDelay: 0 }, { sirenAuto: false, entryDelay: 0, exitDelay: 0 }));
  await ctx.db.query("update security_settings set mode = 'home', alarm_at = null, alarm_siren = null, excluded = '[]' where home_id = $1", [home]);
  await svc.setMode(home, 'T', 'away');
  const open = (key: string, n: number) => svc.onChange(home, { key, name: key, open: true, at: new Date().toISOString(), source: 'event', eventKey: `sirig:${Math.random()}:${n}` });
  return { home, svc, calls, open };
}

it('automatic siren: off by default; on, it starts once per incident for the set time and the journal says so', async () => {
  const off = await sirenRig(false);
  await off.open('a', 1); await wait(50);
  expect(off.calls).toEqual([]); // setting off: an alarm never starts the siren
  const on = await sirenRig(true);
  const before = ((await call(owner, 'GET', '/api/live/security/events')).json().items as { id: number }[])[0]?.id ?? 0;
  await on.open('a', 1); await wait(100);
  await on.open('b', 2); await wait(100); // a second door during the incident
  expect(on.calls).toEqual(['on:5']);   // one start only
  const ev = (await call(owner, 'GET', '/api/live/security/events')).json().items as { kind: string; siren: string | null; reason: string | null }[];
  expect(ev.find((e) => e.kind === 'alarm')).toMatchObject({ siren: 'on' });
  expect(ev.find((e) => e.kind === 'siren_on')).toMatchObject({ reason: 'alarm' });
  expect(ev.filter((e) => e.kind === 'additional_open' && (e as unknown as { id: number }).id > before)).toHaveLength(1);
  expect(await on.svc.view(on.home, '00000000-0000-0000-0000-000000000000')).toMatchObject({ alarm: { siren: 'on', mode: 'away' } });
  await on.svc.setMode(on.home, 'T', 'home'); await wait(50);
  expect(on.calls).toEqual(['on:5', 'off']); // switching the guard off stops the siren
});

it('automatic siren: Home never sounds it; an unreachable or failing siren is reported with its reason, the alarm and notification stay', async () => {
  const home = await sirenRig(true);
  await home.svc.setMode(home.home, 'T', 'home');
  await home.open('a', 3); await wait(50);
  expect(home.calls.filter((c) => c.startsWith('on'))).toEqual([]);
  const bad = await sirenRig(true, 'unavailable_offline');
  await bad.open('a', 4); await wait(100);
  const ev = (await call(owner, 'GET', '/api/live/security/events')).json().items as { kind: string; siren: string | null }[];
  expect(ev.find((e) => e.kind === 'alarm')).toMatchObject({ siren: 'unavailable_offline' });
  expect(ev.map((e) => e.kind)).toContain('siren_failed');
  expect((await bad.svc.view(bad.home, '00000000-0000-0000-0000-000000000000')).state).toBe('alarm'); // the alarm itself is unaffected
  await bad.svc.setMode(bad.home, 'T', 'home');
});

afterAll(() => { delete process.env.SIREN_AUTO_UNLOCKED; delete process.env.SIREN_CONFIRMED_S; });
