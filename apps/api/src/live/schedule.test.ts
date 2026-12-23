import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../app.js';
import { LiveHub } from './hub.js';
import { runLiveCommand } from './commands.js';
import { type Ctx, type Schedule, DEFAULT_SETTINGS, Scheduler, decide, isRainingNow, nextRun, plannedOn, rainIntensity } from './schedule.js';
import type { WeatherNow } from './weather.js';

const sch: Schedule = { id: 's', name: 'Утренний', start_time: '07:00', minutes: 15, days: [1, 3, 5], once_date: null, weather: true, enabled: true, enabled_at: null };
const bkk = (iso: string) => Date.parse(`${iso}+07:00`);

it('plans in Asia/Bangkok: Mon/Wed/Fri 07:00, next run skips other days', () => {
  expect(plannedOn(sch, '2026-12-21')).toBe(bkk('2026-12-21T07:00:00')); // Monday
  expect(plannedOn(sch, '2026-12-22')).toBeNull(); // Tuesday
  expect(new Date(nextRun(sch, bkk('2026-12-21T07:00:01'))!).toISOString()).toBe('2026-12-22T00:00:00.000Z'.replace('22', '23')); // Wednesday 07:00 Bangkok = 00:00Z
  expect(nextRun({ ...sch, enabled: false }, 0)).toBeNull();
  expect(nextRun({ ...sch, days: [], once_date: '2026-12-25' }, bkk('2026-12-21T00:00:00'))).toBe(bkk('2026-12-25T07:00:00'));
});

const ok: Ctx = { s: sch, set: DEFAULT_SETTINGS, planned: bkk('2026-12-21T07:00:00'), now: bkk('2026-12-21T07:00:10'), ownerAuto: true, startEnabled: true, locked: false, creatorMayStart: true,
  device: { online: true, valve: false, conflict: false }, weather: { fresh: true, hourly: [] }, past: { mm: 0, hours: 12 } };
const cur = (precipitation: number | null, intervalSec: number | null = 900) => ({ current: { condition: 'cloudy', temperature: 1, humidity: 1, windSpeed: 1, unit: '', windUnit: '', precipitation, intervalSec } });
it('rain intensity is mm per hour of the latest interval; missing data is unknown, never zero', () => {
  expect(rainIntensity(cur(1))).toBe(4); // 1 mm in 15 min
  expect(rainIntensity(cur(0.2))).toBeCloseTo(0.8);
  expect(rainIntensity(cur(null))).toBeNull();
  expect(rainIntensity(cur(1, null))).toBeNull();
  expect(isRainingNow(cur(0.3))).toBe(true); // still used for display, not for decisions
});

const heavy = { ...DEFAULT_SETTINGS, rain_now_enabled: true };
it('decide: heavy rain now skips only when its switch is on and the model intensity reaches the limit', () => {
  const w = (intensity: number | null) => ({ fresh: true, hourly: [], intensity });
  expect(decide({ ...ok, set: heavy, weather: w(5) }).result).toBe('skipped_rain_now');
  expect(decide({ ...ok, set: heavy, weather: w(5) }).detail).toContain('5.0 mm/h');
  expect(decide({ ...ok, set: heavy, weather: w(4) }).result).toBe('skipped_rain_now'); // the limit itself counts
  expect(decide({ ...ok, set: heavy, weather: w(0.8) }).result).toBe('start'); // drizzle
  expect(decide({ ...ok, weather: w(9) }).result).toBe('start'); // protection off by default
  const unknown = decide({ ...ok, set: heavy, weather: w(null) });
  expect(unknown.result).toBe('start'); expect(unknown.detail).toContain('intensity not available'); // not read as 0 and not as rain
});

it('decide: a forecast never skips; it is only noted. 80% probability, a heavy shower in an hour, rain after the run: all start', () => {
  const hour = (h: number, precipitation: number, precipitation_probability: number) => ({ datetime: `2026-12-21T${String(7 + h).padStart(2, '0')}:00:00+07:00`, precipitation, precipitation_probability });
  for (const hourly of [[hour(0, 0, 80)], [hour(1, 12, 95)], [hour(0, 0, 5), hour(1, 0, 5), hour(2, 5, 90)]]) expect(decide({ ...ok, weather: { fresh: true, hourly, intensity: 0 } }).result).toBe('start');
  expect(decide({ ...ok, weather: { fresh: true, hourly: [hour(0, 0, 80)], intensity: 0 } }).detail).toContain('forecast');
  expect(decide({ ...ok, set: { ...DEFAULT_SETTINGS, forecast_enabled: false }, weather: { fresh: true, hourly: [hour(0, 5, 90)], intensity: 0 } }).detail).toBeUndefined();
});

it('decide: owner switch, device, busy valve and weather each skip with their own reason', () => {
  expect(decide(ok).result).toBe('start');
  expect(decide({ ...ok, ownerAuto: false }).result).toBe('skipped_owner_off');
  expect(decide({ ...ok, creatorMayStart: false }).result).toBe('skipped_no_permission');
  expect(decide({ ...ok, locked: true }).result).toBe('skipped_owner_off');
  expect(decide({ ...ok, device: { online: false, valve: null, conflict: false } }).result).toBe('skipped_device_offline');
  expect(decide({ ...ok, device: { online: true, valve: true, conflict: false } }).result).toBe('skipped_busy');
  expect(decide({ ...ok, weather: null }).result).toBe('skipped_no_weather');
  expect(decide({ ...ok, weather: null, s: { ...sch, weather: false } }).result).toBe('start'); // weather not required
  expect(decide({ ...ok, past: { mm: 4, hours: 12 } }).result).toBe('skipped_recent_rain');
  expect(decide({ ...ok, set: { ...DEFAULT_SETTINGS, past_enabled: false }, past: { mm: 4, hours: 12 } }).result).toBe('start');
  expect(decide({ ...ok, past: { mm: null, hours: 0 } }).detail).toContain('not evaluated'); // missing history is not 0 mm
  expect(decide({ ...ok, set: { ...DEFAULT_SETTINGS, past_mm: 13 }, past: { mm: 12.9, hours: 12 } }).result).toBe('start');
  expect(decide({ ...ok, set: { ...DEFAULT_SETTINGS, past_mm: 13 }, past: { mm: 13, hours: 12 } }).result).toBe('skipped_recent_rain');
  expect(decide({ ...ok, s: { ...sch, minutes: 90 } }).result).toBe('error'); // over the max duration
});

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
let ctx: Awaited<ReturnType<typeof buildApp>>;
let homeId = '';
let ownerId = '';
const sent: { code: string; value: unknown }[][] = [];
const dp: Record<string, unknown> = { switch_1: false, countdown_1: 12, countdown_left: 0, child_lock: false };
const valve = (s: string) => ({ entity_id: 'valve.x_sprinkler_controller_valve', state: s, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
let hub: LiveHub;
let clock = bkk('2026-12-21T07:00:10');
let failSend = false, noCountdown = false; // noCountdown: a controller that opens but never starts its own countdown (what happened on 23.12 16:00)
const dry = [{ datetime: '2026-12-21T07:00:00+07:00', precipitation: 0, precipitation_probability: 5 }];
let wx: WeatherNow = { available: true, current: { condition: 'sunny', temperature: 30, humidity: 70, windSpeed: 5, unit: '°C', windUnit: 'km/h' }, hourly: dry, daily: [] };
const feed = async (): Promise<WeatherNow> => ({ ...wx, forecastAt: new Date(clock).toISOString() }); // always fresh

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  hub = new LiveHub({ states: async () => [valve(dp.switch_1 ? 'open' : 'closed')], callService: async () => undefined } as never, {
    tuya: { status: async () => Object.entries(dp).map(([code, value]) => ({ code, value })), send: async (c) => { if (failSend) throw new Error('tuya down'); sent.push(c); for (const x of c) dp[x.code] = x.value; if (dp.switch_1 && !noCountdown) dp.countdown_left = dp.countdown_1; hub.setEntities([valve(dp.switch_1 ? 'open' : 'closed')]); } },
  });
  hub.setEntities([valve('closed')]);
  ctx = await buildApp({ relaxLimits: true, hub });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  homeId = (await ctx.db.query<{ id: string }>('select id from homes limit 1'))[0]!.id;
  ownerId = (await ctx.db.query<{ user_id: string }>("select user_id from memberships where role = 'owner' limit 1"))[0]!.user_id;
  for (const c of ['irrigation.start', 'irrigation.auto']) await ctx.db.query('insert into live_capabilities (home_id, capability, enabled) values ($1,$2,true)', [homeId, c]);
  await hub.pollTuya();
});
afterAll(async () => { delete process.env.NODE_ENV; hub.stop(); await ctx.app.close(); });

const addSchedule = (name: string, creator: string | null = ownerId) => ctx.db.query(`insert into irrigation_schedules (home_id, name, start_time, minutes, days, weather, enabled, enabled_at, created_by) values ($1,$2,'07:00',2,'{1}',true,true,'2026-12-20T00:00:00Z',$3)`, [homeId, name, creator]);
const results = async () => (await ctx.db.query<{ result: string }>('select result from irrigation_schedule_runs order by created_at')).map((r) => r.result);
const reset = async () => { sent.length = 0; dp.switch_1 = false; dp.countdown_left = 0; hub.setEntities([valve('closed')]); await ctx.db.query('delete from irrigation_schedule_runs'); await ctx.db.query('delete from irrigation_schedules'); };

it('scheduler: starts once at the planned time, never twice, and never late', async () => {
  await reset();
  await addSchedule('A');
  const s = new Scheduler(ctx.db, hub, feed, () => clock);
  await s.tick(); await s.tick(); await new Scheduler(ctx.db, hub, feed, () => clock).tick(); // repeated ticks and a "restarted" scheduler
  expect(await results()).toEqual(['done']);
  expect(sent).toEqual([[{ code: 'countdown_1', value: 2 }], [{ code: 'switch_1', value: true }]]); // duration first, then open: one cycle only
  const trace = (await ctx.db.query<{ trace: string[] }>('select trace from irrigation_schedule_runs'))[0]!.trace;
  expect(trace.join('\n')).toMatch(/trigger=schedule[\s\S]*valve\(HA entity\)[\s\S]*sending irrigation_start[\s\S]*result done/); // the whole run can be reconstructed

  await reset(); await addSchedule('B'); // planned 07:00, backend only back at 07:10: reported as missed, not executed
  clock = bkk('2026-12-21T07:10:00');
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['skipped_unavailable']);
  expect(sent).toEqual([]);
  clock = bkk('2026-12-21T07:00:10');
}, 20000);

it('scheduler: forecast does not skip, missing weather does; heavy rain during a scheduled cycle stops it, a rainy code alone does not', async () => {
  await reset(); await addSchedule('C');
  wx = { ...wx, hourly: [{ datetime: '2026-12-21T07:00:00+07:00', precipitation: 2, precipitation_probability: 90 }] };
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['done']); // forecast is a warning, the run goes ahead
  expect((await ctx.db.query<{ detail: string }>('select detail from irrigation_schedule_runs'))[0]!.detail).toContain('forecast');

  await reset(); await addSchedule('D');
  await new Scheduler(ctx.db, hub, async () => ({ available: false, hourly: [], daily: [] }), () => clock).tick();
  expect(await results()).toEqual(['skipped_no_weather']);
  expect(sent).toEqual([]);

  await reset(); await addSchedule('E');
  wx = { ...wx, hourly: dry };
  await ctx.db.query(`insert into irrigation_automation_settings (home_id, rain_stop_enabled) values ($1, true)`, [homeId]);
  const s = new Scheduler(ctx.db, hub, feed, () => clock);
  await s.tick();
  expect(await results()).toEqual(['done']);
  wx = { ...wx, current: { ...wx.current!, condition: 'rainy', precipitation: 0.5, intervalSec: 900 } }; // 2 mm/h: rain, but below the 4 mm/h limit
  clock += 60_000;
  await s.tick();
  expect(dp.switch_1).toBe(true);
  wx = { ...wx, current: { ...wx.current!, condition: 'rainy', precipitation: 2, intervalSec: 900 } }; // 8 mm/h
  clock += 60_000;
  await s.tick();
  expect(await results()).toEqual(['stopped_rain']);
  expect((await ctx.db.query<{ detail: string }>('select detail from irrigation_schedule_runs'))[0]!.detail).toContain('8.0 mm/h');
  expect(dp.switch_1).toBe(false);
}, 30000);

it('scheduler: a rule whose owner lost the right is skipped; a restart keeps the rain watch of a running scheduled cycle', async () => {
  await reset(); await addSchedule('F', null);
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['skipped_no_permission']);
  expect(sent).toEqual([]);

  await reset(); await addSchedule('G');
  wx = { ...wx, current: { ...wx.current!, condition: 'sunny' } };
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['done']);
  // backend restarts while the valve is open: a new Scheduler restores the context from PostgreSQL
  wx = { ...wx, current: { ...wx.current!, condition: 'rainy', precipitation: 2, intervalSec: 900 } };
  clock += 60_000;
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['stopped_rain']);
  expect(dp.switch_1).toBe(false);
}, 30000);

it('scheduler: rain now blocks the start; stale weather and manual cycles are never stopped; a failed stop is reported and retried', async () => {
  clock = bkk('2026-12-21T07:00:10');
  await reset(); await addSchedule('H');
  wx = { ...wx, hourly: dry, current: { ...wx.current!, condition: 'cloudy', precipitation: 0.4, intervalSec: 900 } }; // 1.6 mm/h
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['done']); // light rain, protection off: runs
  await reset(); await addSchedule('H2');
  await ctx.db.query('update irrigation_automation_settings set rain_now_enabled = true');
  wx = { ...wx, current: { ...wx.current!, precipitation: 1.5 } }; // 6 mm/h
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['skipped_rain_now']);
  expect(sent).toEqual([]);

  // a cycle started by hand (no schedule): rain never stops it, even with the stop option on
  await reset();
  wx = { ...wx, current: { ...wx.current!, condition: 'rainy', precipitation: 2, intervalSec: 900 } };
  dp.switch_1 = true; hub.setEntities([valve('open')]);
  await ctx.db.query('update irrigation_automation_settings set rain_stop_enabled = true');
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(dp.switch_1).toBe(true);
  expect(sent).toEqual([]);

  // scheduled cycle, rain reported by OLD data: not stopped
  await reset(); await addSchedule('I');
  wx = { ...wx, current: { ...wx.current!, condition: 'sunny', precipitation: 0 } };
  const old = async (): Promise<WeatherNow> => ({ ...wx, forecastAt: new Date(clock - 5 * 3_600_000).toISOString() });
  let s = new Scheduler(ctx.db, hub, feed, () => clock);
  await s.tick(); expect(await results()).toEqual(['done']);
  s = new Scheduler(ctx.db, hub, old, () => clock + 60_000);
  wx = { ...wx, current: { ...wx.current!, condition: 'rainy', precipitation: 2, intervalSec: 900 } };
  await s.tick();
  expect(dp.switch_1).toBe(true); expect(await results()).toEqual(['done']);

  // fresh rain but the valve command fails: status 'error', cycle still watched, next tick closes it
  failSend = true;
  s = new Scheduler(ctx.db, hub, feed, () => clock + 60_000);
  await s.tick();
  expect(await results()).toEqual(['error']);
  expect(dp.switch_1).toBe(true);
  failSend = false;
  await s.tick();
  expect(await results()).toEqual(['stopped_rain']);
  expect(dp.switch_1).toBe(false);
  // never resumed: another tick does nothing
  sent.length = 0; await s.tick(); expect(sent).toEqual([]);
}, 40000);

it('a cycle started by a schedule is saved in the irrigation history (the source "schedule" used to break the insert)', async () => {
  const run = { startedAt: Date.parse('2026-12-22T02:00:49Z'), endedAt: Date.parse('2026-12-22T02:16:11Z'), durationSec: 900, liters: 75.6, litersQuality: 'measured', observation: 'full', source: 'schedule', userId: null };
  hub.emit('runEnd', run);
  await new Promise((r) => setTimeout(r, 300));
  const rows = await ctx.db.query<{ source: string; duration_sec: number }>("select source, duration_sec from irrigation_runs where source = 'schedule'");
  expect(rows).toEqual([{ source: 'schedule', duration_sec: 900 }]);
});

it('scheduler: a cycle already running (controller schedule or Tuya app) is never overlapped; a valve still open after the cycle limit is closed and reported', async () => {
  await reset();
  await addSchedule('C');
  dp.switch_1 = true; dp.countdown_left = 5; await hub.pollTuya(); // the controller started its own cycle first
  await new Scheduler(ctx.db, hub, feed, () => clock).tick();
  expect(await results()).toEqual(['skipped_busy']);
  expect(sent).toEqual([]); // no second cycle on top

  await reset();
  const id = randomUUID();
  await ctx.db.query(`insert into irrigation_schedule_runs (id, home_id, schedule_name, planned_for, result, minutes, active_until) values ($1,$2,'D',now(),'done',2,null)`, [id, homeId]);
  const s = new Scheduler(ctx.db, hub, feed, () => clock);
  s['restored'] = true; // the in-memory cycle, not the restart path
  s.active = { runId: id, homeId, until: clock - 1000, name: 'D' };
  dp.switch_1 = true; dp.countdown_left = 3; hub.setEntities([valve('open')]); await hub.pollTuya(); // the device timer did not close it
  await s.tick();
  expect(dp.switch_1).toBe(false);
  const [row] = await ctx.db.query<{ result: string; detail: string }>('select result, detail from irrigation_schedule_runs where id = $1', [id]);
  expect(row).toMatchObject({ result: 'error' });
  expect(row!.detail).toMatch(/защитной остановкой/);
  dp.countdown_left = 0;
}, 30000);

it('scheduler: a restart after the cycle limit still closes a valve that is open (the guard is restored, and waits for a known state)', async () => {
  await reset();
  const id = randomUUID();
  await ctx.db.query(`insert into irrigation_schedule_runs (id, home_id, schedule_name, planned_for, result, minutes, active_until) values ($1,$2,'R',now(),'done',13,$3)`, [id, homeId, new Date(clock - 60_000).toISOString()]);
  dp.switch_1 = true; dp.countdown_left = 3; hub.setEntities([valve('open')]); await hub.pollTuya(); // limit passed a minute ago, the controller timer did not close it
  await new Scheduler(ctx.db, hub, feed, () => clock).tick(); // a fresh process, nothing in memory
  expect(dp.switch_1).toBe(false);
  const [row] = await ctx.db.query<{ detail: string }>('select detail from irrigation_schedule_runs where id = $1', [id]);
  expect(row!.detail).toMatch(/защитной остановкой/);
  dp.countdown_left = 0;
}, 30000);

it('scheduler: when the controller never arms its countdown, Smart Home closes at the planned minute and the run stays a success with the reason', async () => {
  await reset(); await addSchedule('T');
  wx = { ...wx, current: { ...wx.current!, condition: 'sunny', precipitation: 0 } };
  noCountdown = true;
  const s = new Scheduler(ctx.db, hub, feed, () => clock);
  await s.tick(); noCountdown = false;
  const [r0] = await ctx.db.query<{ detail: string }>('select detail from irrigation_schedule_runs');
  expect(r0!.detail).toMatch(/NOT proven/); // the fake controller shows no countdown
  clock += 3 * 60_000; dp.switch_1 = true; hub.setEntities([valve('open')]); await hub.pollTuya();
  await s.tick();
  expect(dp.switch_1).toBe(false);
  const [r] = await ctx.db.query<{ result: string; detail: string }>('select result, detail from irrigation_schedule_runs');
  expect(r!.result).toBe('done');
  expect(r!.detail).toMatch(/закрыт Smart Home в плановое время/);
}, 30000);

it('a manual start whose controller countdown is never armed is closed by Smart Home at the planned minute (and survives a restart)', async () => {
  await reset(); noCountdown = true;
  const s = new Scheduler(ctx.db, hub, feed, () => clock);
  const dev = hub.devices().find((x) => x.deviceType === 'irrigation')!;
  expect(await runLiveCommand(hub, dev, { type: 'irrigation_start', minutes: 2 })).toBe('confirmed'); // a hand start, no schedule involved
  noCountdown = false;
  expect(dp.switch_1).toBe(true);
  await new Scheduler(ctx.db, hub, feed, () => clock).tick(); // before the planned stop: nothing happens
  expect(dp.switch_1).toBe(true);
  clock += 2 * 60_000 + 1000; await new Scheduler(ctx.db, hub, feed, () => clock).tick(); // a fresh process after the planned stop
  expect(dp.switch_1).toBe(false);
  void s;
}, 40000);

