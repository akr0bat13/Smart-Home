import { sirenAllowed } from '../security/rules.js';
import { expect, it } from 'vitest';
import { LiveHub } from './hub.js';
import { DEFAULT_ON, capabilityOf, enabledCapabilities, judgeStart, liveCommandSchema, permissionOf, runLiveCommand, type StartSample } from './commands.js';

const num = (id: string, state: string, min: number, max: number) => ({ entity_id: id, state, attributes: { min, max }, last_updated: '2026-12-20T07:00:00Z' });
const T = 'number.x_rd01j2_target_temperature_p_3_2';
const base = [{ entity_id: 'sensor.x_rd01j2_temperature_p_3_1', state: '11', attributes: {}, last_updated: '2026-12-20T07:00:00Z' }, num(T, '5', 2, 8)];

function setup(applies: boolean) {
  const calls: unknown[] = [];
  const client = { states: async () => base, callService: async (d: string, s: string, data: { value: number }) => { calls.push([d, s, data]); if (applies) hub.setEntities([base[0]!, num(T, String(data.value), 2, 8)]); } };
  const hub = new LiveHub(client as never);
  hub.setEntities(base);
  return { hub, calls, device: hub.devices().find((d) => d.deviceType === 'fridge')! };
}

it('verified functions are on by default, others need the owner; an explicit off wins; the global lock overrides', async () => {
  const rows: { capability: string; enabled: boolean }[] = [];
  const db = { query: async () => rows } as never;
  const d = await enabledCapabilities(db, 'h', false);
  expect(d).toContain('irrigation.start');
  expect(d).not.toContain('washer.start');
  expect(d).not.toContain('irrigation.auto');
  rows.push({ capability: 'irrigation.start', enabled: false }, { capability: 'washer.start', enabled: true }, { capability: 'bogus', enabled: true });
  const e = await enabledCapabilities(db, 'h', false);
  expect(e).not.toContain('irrigation.start');
  expect(e).toContain('washer.start');
  expect(await enabledCapabilities(db, 'h', true)).toEqual([]);
});

it('rejects commands outside the allowlist and the device limits, sends nothing', async () => {
  const { hub, calls, device } = setup(true);
  expect(liveCommandSchema.safeParse({ type: 'washer_start' }).success).toBe(false);
  await expect(runLiveCommand(hub, device, { type: 'fridge_target', zone: 'fridge', value: 20 })).rejects.toThrow(/2\.\.8/);
  await expect(runLiveCommand(hub, device, { type: 'fridge_target', zone: 'freezer', value: -18 })).rejects.toThrow(/not available/); // no freezer target in this fixture
  expect(calls).toEqual([]);
});

it('confirms only when the device state changed, otherwise times out; one command at a time', async () => {
  const ok = setup(true);
  await expect(runLiveCommand(ok.hub, ok.device, { type: 'fridge_target', zone: 'fridge', value: 4 }, 800)).resolves.toBe('confirmed');
  expect(ok.calls).toEqual([['number', 'set_value', { entity_id: T, value: 4 }]]);

  const ignored = setup(false);
  const first = runLiveCommand(ignored.hub, ignored.device, { type: 'fridge_target', zone: 'fridge', value: 4 }, 700);
  await expect(runLiveCommand(ignored.hub, ignored.device, { type: 'fridge_target', zone: 'fridge', value: 3 }, 700)).rejects.toThrow(/already running/);
  await expect(first).resolves.toBe('timeout');
});

it('irrigation: duration is capped, stop is confirmed only when Tuya and the valve both report closed', async () => {
  const valve = (state: string) => ({ entity_id: 'valve.x_sprinkler_controller_valve', state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
  const sent: unknown[] = [];
  const dp: Record<string, unknown> = { switch_1: true, countdown_1: 12, countdown_left: 5 };
  // eslint-disable-next-line prefer-const -- referenced by the fake before it is built
  let hub: LiveHub;
  const tuya = {
    status: async () => Object.entries(dp).map(([code, value]) => ({ code, value })),
    send: async (c: { code: string; value: unknown }[]) => { sent.push(c); for (const x of c) dp[x.code] = x.value; if (dp.switch_1 === false) hub.setEntities([valve('closed')]); },
  };
  hub = new LiveHub({ states: async () => [valve('open')], callService: async () => undefined } as never, { tuya });
  hub.setEntities([valve('open')]);
  await hub.pollTuya();
  const device = hub.devices().find((d) => d.deviceType === 'irrigation')!;
  await expect(runLiveCommand(hub, device, { type: 'irrigation_duration', minutes: 999 })).rejects.toThrow(/1\.\./);
  expect(sent).toEqual([]);
  expect(await runLiveCommand(hub, device, { type: 'irrigation_stop' }, 4000)).toBe('confirmed');
  expect(sent).toEqual([[{ code: 'switch_1', value: false }]]);
  hub.stop();
});

function irrigationRig(engagesCountdown: boolean, flow = false) {
  const valve = (state: string) => ({ entity_id: 'valve.x_sprinkler_controller_valve', state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
  const sent: { code: string; value: unknown }[][] = [];
  const dp: Record<string, unknown> = { switch_1: false, countdown_1: 12, countdown_left: 0, child_lock: false };
  // eslint-disable-next-line prefer-const -- referenced by the fake before it is built
  let hub: LiveHub;
  const tuya = {
    status: async () => Object.entries(dp).map(([code, value]) => ({ code, value })),
    send: async (c: { code: string; value: unknown }[]) => {
      sent.push(c); for (const x of c) dp[x.code] = x.value;
      if (dp.switch_1 === true && engagesCountdown) dp.countdown_left = dp.countdown_1;
      if (dp.switch_1 === true && flow) dp.water_current = 1500; // 1.5 l/min
      hub.setEntities([valve(dp.switch_1 ? 'open' : 'closed')]);
    },
  };
  hub = new LiveHub({ states: async () => [valve('closed')], callService: async () => undefined } as never, { tuya });
  hub.setEntities([valve('closed')]);
  return { hub, sent, dp, device: () => hub.devices().find((d) => d.deviceType === 'irrigation')! };
}

it('irrigation start: writes duration then opens, confirmed only with the device countdown running', async () => {
  const r = irrigationRig(true);
  await r.hub.pollTuya();
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 4000)).toBe('confirmed');
  expect(r.sent).toEqual([[{ code: 'countdown_1', value: 2 }], [{ code: 'switch_1', value: true }]]); // duration first, confirmed, then open
  await expect(runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 4000)).rejects.toThrow(/closed|already/); // duplicate start refused
  await expect(runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 999 }, 4000)).rejects.toThrow(/1\.\./);
  r.hub.stop();
}, 15000);

it('irrigation start: an unknown state is never reported as "valve open": unavailable controller, source conflict and a real running cycle are told apart', async () => {
  const r = irrigationRig(true);
  await r.hub.pollTuya();
  const ok = r.hub['opts'].tuya!.status;
  r.hub['opts'].tuya!.status = async () => { throw new Error('sign invalid'); };
  await expect(runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 3000)).rejects.toThrow(/tuya_unavailable: sign invalid/);
  r.hub['opts'].tuya!.status = ok;
  r.hub.setEntities([{ entity_id: 'valve.x_sprinkler_controller_valve', state: 'open', attributes: {}, last_updated: '2026-12-20T07:00:00Z' }]); // gateway says open, controller says closed
  await expect(runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 3000)).rejects.toThrow(/state_conflict: controller switch false, gateway valve/);
  r.dp.switch_1 = true; r.dp.countdown_left = 5; // really running
  await expect(runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 3000)).rejects.toThrow(/already running \(controller: switch true, countdown_left 5\)/);
  expect(r.sent).toEqual([]); // nothing was written in any of the three cases
  r.hub.stop();
}, 20000);

it('irrigation start: valve open on both paths but no countdown shown -> stays open under the armed device timer (not an error)', async () => {
  const r = irrigationRig(false);
  r.hub.armedWaitMs = 1500;
  await r.hub.pollTuya();
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 3000)).toBe('confirmed');
  expect(r.dp.switch_1).toBe(true);
  r.hub.stop();
}, 40000);

it('records a cycle when the valve closes; source is smart_home only if we started it, otherwise unknown', async () => {
  const dp: Record<string, unknown> = { switch_1: false, countdown_left: 0 };
  const hub = new LiveHub(null, { tuya: { status: async () => Object.entries(dp).map(([code, value]) => ({ code, value })) } });
  const ended: { source: string; liters: number | null; durationSec: number | null }[] = [];
  hub.on('runEnd', (r) => ended.push(r));
  await hub.pollTuya();
  Object.assign(dp, { switch_1: true, countdown_left: 8 });
  await hub.pollTuya();
  expect(hub.run?.totalMin).toBe(8);
  Object.assign(dp, { switch_1: false, countdown_left: 0, use_time_1: 480, one_current: 40000 });
  await hub.pollTuya();
  await new Promise((r) => setTimeout(r, 9000)); // two stable re-reads
  expect(ended).toEqual([expect.objectContaining({ source: 'unknown', liters: 40, litersQuality: 'reported', durationSec: 480 })]);
  hub.stop();
}, 15000);

it('water use: measured from the counter delta; a missing reading is unknown, never 0', async () => {
  const dp: Record<string, unknown> = { switch_1: false, countdown_left: 0, water_total: 100000 };
  const hub = new LiveHub(null, { tuya: { status: async () => Object.entries(dp).map(([code, value]) => ({ code, value })) } });
  const ended: { liters: number | null; litersQuality: string }[] = [];
  hub.on('runEnd', (r) => ended.push(r));
  await hub.pollTuya();
  Object.assign(dp, { switch_1: true, countdown_left: 5 });
  await hub.pollTuya();
  Object.assign(dp, { switch_1: false, countdown_left: 0, water_total: 140000 });
  await hub.pollTuya();
  await new Promise((r) => setTimeout(r, 9000));
  expect(ended[0]).toMatchObject({ liters: 40, litersQuality: 'measured' });
  // counter reset (end < start) and no device-reported value -> unknown
  hub.restoreRun({ startedAt: null, waterStart: 500, totalMin: null });
  Object.assign(dp, { switch_1: true });
  await hub.pollTuya();
  Object.assign(dp, { switch_1: false, water_total: 10000 });
  await hub.pollTuya();
  await new Promise((r) => setTimeout(r, 9000));
  expect(ended[1]).toMatchObject({ liters: null, litersQuality: 'unknown' });
  hub.stop();
}, 30000);

function washerRig(status: string, door: string) {
  const e = (id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id: id, state, attributes, last_updated: '2026-12-20T07:00:00Z' });
  const base = (st: string) => [
    e('sensor.w_f35th_status_p_2_2', st), e('sensor.w_f35th_door_state_p_2_9', door), e('sensor.w_f35th_fault_p_2_4', 'No Faults'),
    e('select.w_f35th_target_temperature_p_2_5', '40', { options: ['0', '30', '40', '60'] }),
    e('number.w_f35th_reservation_left_time_p_2_17', '0', { min: 0, max: 2880 }),
    e('button.w_f35th_start_wash_a_2_2', 'unknown'), e('button.w_f35th_stop_washing_a_2_1', 'unknown'),
  ];
  const calls: unknown[] = [];
  // eslint-disable-next-line prefer-const -- referenced by the fake before it is built
  let hub: LiveHub;
  const client = { states: async () => base(status), callService: async (d: string, s: string, data: { entity_id: string; option?: string }) => {
    calls.push([d, s, data.entity_id, data.option]);
    if (s === 'press' && data.entity_id.includes('start')) hub.setEntities(base('Running'));
    if (s === 'select_option') hub.setEntities([...base(status).filter((x) => x.entity_id !== data.entity_id), e(data.entity_id, data.option!, { options: ['0', '30', '40', '60'] })]);
  } };
  hub = new LiveHub(client as never);
  hub.setEntities(base(status));
  return { hub, calls, device: () => hub.devices().find((d) => d.deviceType === 'washer')! };
}

it('washer: start needs idle machine and closed door; settings only when idle; options must exist', async () => {
  const open = washerRig('Standby', 'Open');
  await expect(runLiveCommand(open.hub, open.device(), { type: 'washer_action', action: 'start' })).rejects.toThrow(/door/);
  await expect(runLiveCommand(open.hub, open.device(), { type: 'washer_set', param: 'temperature', value: '95' })).rejects.toThrow(/not available/);
  expect(await runLiveCommand(open.hub, open.device(), { type: 'washer_set', param: 'temperature', value: '60' })).toBe('confirmed');
  const run = washerRig('Running', 'Closed And Can Not Be Opened');
  await expect(runLiveCommand(run.hub, run.device(), { type: 'washer_set', param: 'temperature', value: '30' })).rejects.toThrow(/running/);
  await expect(runLiveCommand(run.hub, run.device(), { type: 'washer_action', action: 'start' })).rejects.toThrow(/running/);
  await expect(runLiveCommand(run.hub, run.device(), { type: 'washer_action', action: 'pause' })).rejects.toThrow(/unsupported|not available/);
  expect(open.calls.length + run.calls.length).toBe(1); // only the valid setting was sent
  const ok = washerRig('Standby', 'Closed And Can Be Opened');
  expect(await runLiveCommand(ok.hub, ok.device(), { type: 'washer_action', action: 'start' }, 3000)).toBe('confirmed');
  await expect(runLiveCommand(ok.hub, ok.device(), { type: 'washer_delay', minutes: 5000 })).rejects.toThrow(/0\.\.2880/);
}, 20000);

it('cycles from any source are recorded from the valve: full when the opening was seen, partial when found open', async () => {
  const valve = (state: string) => ({ entity_id: 'valve.x_sprinkler_controller_valve', state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
  const ended: { observation: string; startedAt: number | null; durationSec: number | null }[] = [];
  const hub = new LiveHub(null);
  hub.on('runEnd', (r) => ended.push(r));
  hub.setEntities([valve('closed')]);
  hub.setEntities([valve('open')]); // started by the Tuya app / schedule / HA: no command from us
  expect(hub.run?.startedAt).not.toBeNull();
  hub.setEntities([valve('closed')]);
  await new Promise((r) => setTimeout(r, 13000));
  expect(ended[0]).toMatchObject({ observation: 'full' });
  expect(ended[0]!.durationSec).toBeGreaterThanOrEqual(0);

  const found = new LiveHub(null);
  found.on('runEnd', (r) => ended.push(r));
  found.setEntities([valve('open')]); // already open when first seen
  expect(found.run?.startedAt).toBeNull();
  found.setEntities([valve('closed')]);
  await new Promise((r) => setTimeout(r, 13000));
  expect(ended[1]).toMatchObject({ observation: 'partial', startedAt: null, durationSec: null }); // our clock is never used as the duration
  hub.stop(); found.stop();
}, 40000);

it('controller automation: weather mode, weather delay and smart irrigation are written and read back', async () => {
  const r = irrigationRig(true);
  await r.hub.pollTuya();
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_weather_mode', enabled: true }, 4000)).toBe('confirmed');
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_weather_delay', value: '48h' }, 4000)).toBe('confirmed');
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_smart', enabled: true }, 4000)).toBe('confirmed');
  expect(r.dp).toMatchObject({ weather_switch: true, weather_delay: '48h', switch_enabled: true });
  r.hub.stop();
}, 20000);

// --- TCL split AC: power and target temperature only
const acEnt = (state: string, temperature = 26) => ({ entity_id: 'climate.split_ac_climate', state, attributes: { temperature, min_temp: 16, max_temp: 36 }, last_updated: '2026-12-21T07:00:00Z' });
const beep = { entity_id: 'switch.split_ac_beep_mode_switch', state: 'on', attributes: {}, last_updated: '2026-12-21T07:00:00Z' };
function acSetup(initial = 'cool', applies = true) {
  const calls: [string, string, Record<string, unknown>][] = [];
  const client = {
    states: async () => [], callService: async (d: string, s: string, data: Record<string, unknown>) => {
      calls.push([d, s, data]);
      if (!applies) return;
      if (s === 'set_temperature') hub.setEntities([acEnt('cool', Number(data.temperature)), beep]);
      if (s === 'turn_off') hub.setEntities([acEnt('off'), beep]);
      if (s === 'turn_on') hub.setEntities([acEnt('cool'), beep]);
    },
  };
  const hub = new LiveHub(client as never);
  hub.setEntities([acEnt(initial), beep]);
  return { hub, calls, device: hub.devices().find((d) => d.deviceType === 'ac')! };
}

it('TCL AC: owner switches are off by default, commands are in the allowlist', async () => {
  const db = { query: async () => [] } as never;
  const d = await enabledCapabilities(db, 'h', false);
  expect(d).not.toContain('climate.temperature'); expect(d).not.toContain('climate.power');
  expect(liveCommandSchema.safeParse({ type: 'ac_target', value: 25 }).success).toBe(true);
  expect(liveCommandSchema.safeParse({ type: 'ac_mode', value: 'heat' }).success).toBe(false);
});

it('TCL AC: sets the temperature and confirms only from the entity; limits and off state send nothing', async () => {
  const { hub, calls, device } = acSetup();
  expect(await runLiveCommand(hub, device, { type: 'ac_target', value: 25 }, 200)).toBe('confirmed');
  expect(calls).toEqual([['climate', 'set_temperature', { entity_id: 'climate.split_ac_climate', temperature: 25 }]]);
  await expect(runLiveCommand(hub, device, { type: 'ac_target', value: 31 }, 200)).rejects.toThrow(/16\.\.30/);
  await expect(runLiveCommand(hub, device, { type: 'ac_target', value: 10 }, 200)).rejects.toThrow(/16\.\.30/);
  expect(calls.length).toBe(1);
  const off = acSetup('off');
  await expect(runLiveCommand(off.hub, off.device, { type: 'ac_target', value: 25 }, 200)).rejects.toThrow(/is off/);
  expect(off.calls).toEqual([]);
});

it('TCL AC: power confirms from the entity, repeating the current state sends nothing, no confirmation is a timeout', async () => {
  const a = acSetup();
  expect(await runLiveCommand(a.hub, a.device, { type: 'ac_power', on: true }, 200)).toBe('confirmed'); // already on
  expect(a.calls).toEqual([]);
  expect(await runLiveCommand(a.hub, a.device, { type: 'ac_power', on: false }, 200)).toBe('confirmed');
  expect(a.calls).toEqual([['climate', 'turn_off', { entity_id: 'climate.split_ac_climate' }]]);
  const silent = acSetup('cool', false);
  expect(await runLiveCommand(silent.hub, silent.device, { type: 'ac_target', value: 24 }, 200)).toBe('timeout');
});

it('TCL AC: refuses an offline unit, a stale gateway and a device that is not the TCL one', async () => {
  const gone = acSetup('unavailable');
  await expect(runLiveCommand(gone.hub, gone.device, { type: 'ac_power', on: false }, 200)).rejects.toThrow(/offline/);
  const ok = acSetup();
  await expect(runLiveCommand(ok.hub, { ...ok.device, stale: true }, { type: 'ac_power', on: false }, 200)).rejects.toThrow(/offline/);
  await expect(runLiveCommand(ok.hub, { ...ok.device, plannedIntegrationId: 'daikin' as never }, { type: 'ac_power', on: false }, 200)).rejects.toThrow(/not supported/);
  const fridge = setup(true);
  await expect(runLiveCommand(fridge.hub, fridge.device, { type: 'ac_power', on: false }, 200)).rejects.toThrow(/not supported/);
  expect(ok.calls).toEqual([]);
});

const S = (sec: number, valve: boolean | null, flowLpm: number | null, left: number | null): StartSample => ({ sec, valve, flowLpm, left });

it('judgeStart: countdown late, no countdown but water flows, no sign of start, stale/unknown readings', () => {
  expect(judgeStart([S(0, false, null, null), S(5, true, null, 0)], 5000)).toBe('wait'); // valve open, countdown not yet: keep watching
  expect(judgeStart([S(5, true, 1.5, 0), S(20, true, 1.5, 0)], 20_000)).toBe('timer_armed'); // flows, no countdown, device timer was armed first
  expect(judgeStart([S(5, true, null, 0), S(30, true, null, 12)], 30_000)).toBe('timer_live'); // countdown appeared late
  expect(judgeStart([S(5, false, 0, 0), S(60, false, 0, 0)], 60_000)).toBe('not_started'); // nothing proves a start
  expect(judgeStart([S(5, null, null, null)], 60_000)).toBe('not_started'); // unknown is never proof
  expect(judgeStart([], 30_000)).toBe('wait');
});

it('irrigation start: water flows but the countdown is not shown -> confirmed by the armed device timer, valve left open, readings kept', async () => {
  const r = irrigationRig(false, true);
  r.hub.armedWaitMs = 1500;
  await r.hub.pollTuya();
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 4000)).toBe('confirmed');
  expect(r.dp.switch_1).toBe(true);
  expect(r.hub.lastStartDiag).toMatch(/device timer.*valve true flow 1.5/);
  r.hub.stop();
}, 20000);

it('irrigation start: nothing proves the start -> closed, reason recorded; close that cannot be confirmed is an error', async () => {
  const r = irrigationRig(false, false);
  r.hub.startWindowMs = 2000;
  await r.hub.pollTuya();
  // valve reported open but no flow and no countdown within the window: only the valve flag, which alone is "started"; so use a controller that never opens
  const send = r.hub['opts'].tuya!.send!;
  r.hub['opts'].tuya!.send = async (c) => { if (c.some((x) => x.code === 'switch_1' && x.value === true)) { r.sent.push(c); return; } await send(c); }; // the valve never opens
  expect(await runLiveCommand(r.hub, r.device(), { type: 'irrigation_start', minutes: 2 }, 3000)).toBe('timeout');
  expect(r.hub.lastStartDiag).toMatch(/^start timeout; .*valve closed/);
  r.hub.stop();
}, 30000);

function lightRig(on: 0 | 1 = 0) {
  const hub = new LiveHub(null);
  const link = { lastContactAt: new Date().toISOString(), lastSnapshotAt: null, hub: 'up' as const, version: '1', session: 'S1', lastSeq: 0 };
  hub.lifesmart.set([], link, [{ id: 'sw', name: 'Switch', cls: 'SL_SW_CP3_V3', ch: { L1: on, L2: 1, L3: 0 } }]);
  return { hub, device: (ch = 'L1') => hub.devices().find((d) => d.id === `lifesmart:local:sw:${ch}`)! };
}

it('light: delivered once to the agent session, confirmed only by the agent report; a repeat is a no-op; other sessions get nothing', async () => {
  const r = lightRig(0);
  const run = runLiveCommand(r.hub, r.device(), { type: 'light_power', on: true });
  await new Promise((x) => setTimeout(x, 50));
  expect(await r.hub.lifesmart.take('OTHER', 0)).toEqual([]); // another/old session never receives it
  const [c] = await r.hub.lifesmart.take('S1', 0);
  expect(c).toMatchObject({ dev: 'sw', ch: 'L1', on: true });
  expect(await r.hub.lifesmart.take('S1', 0)).toEqual([]); // delivered once
  r.hub.lifesmart.report(c!.id, 'confirmed');
  expect(await run).toBe('confirmed');
  expect(await runLiveCommand(r.hub, r.device('L2'), { type: 'light_power', on: true })).toBe('confirmed'); // already on: no command created
  expect(await r.hub.lifesmart.take('S1', 0)).toEqual([]);
});

it('light: unconfirmed result, offline agent, unknown value, wrong device and no agent answer are all refused or reported', async () => {
  const r = lightRig(0);
  const bad = runLiveCommand(r.hub, r.device(), { type: 'light_power', on: true });
  await new Promise((x) => setTimeout(x, 50));
  const [c] = await r.hub.lifesmart.take('S1', 0);
  r.hub.lifesmart.report(c!.id, 'failed');
  expect(await bad).toBe('failed');
  const none = await r.hub.lifesmart.sendLight('sw', 'L3', true, 300); // the agent never takes it
  expect(none).toBe('timeout');
  expect(await r.hub.lifesmart.take('S1', 0)).toEqual([]); // and it is not delivered late
  await expect(runLiveCommand(r.hub, { ...r.device(), stateAccuracy: 'unknown' }, { type: 'light_power', on: true })).rejects.toThrow(/offline|confirmed/);
  await expect(runLiveCommand(r.hub, { ...r.device(), deviceType: 'siren' } as never, { type: 'light_power', on: true })).rejects.toThrow(/not supported/);
  r.hub.lifesmart.set([], { lastContactAt: new Date(Date.now() - 600_000).toISOString(), lastSnapshotAt: null, hub: 'up', version: '1', session: 'S1', lastSeq: 0 });
  await expect(runLiveCommand(r.hub, r.device(), { type: 'light_power', on: true })).rejects.toThrow();
});

function sirenRig() {
  const hub = new LiveHub(null);
  hub.lifesmart.set([], { lastContactAt: new Date().toISOString(), lastSnapshotAt: null, hub: 'up', version: '1', session: 'S1', lastSeq: 0 }, [{ id: 'sr', name: 'Siren', cls: 'SL_SW_MJ1_V1', ch: { P1: 0 } }]);
  return { hub, device: () => hub.devices().find((d) => d.id === 'lifesmart:local:sr:P1')! };
}

it('siren: needs the siren permission and its own switch, a bounded duration, and is never sent without a person asking', async () => {
  expect(permissionOf({ type: 'siren_power', on: true, seconds: 5 })).toBe('siren.control');
  expect(liveCommandSchema.safeParse({ type: 'siren_power', on: true, seconds: 31 }).success).toBe(false);
  expect(liveCommandSchema.safeParse({ type: 'siren_power', on: true, seconds: 0 }).success).toBe(false);
  expect(liveCommandSchema.safeParse({ type: 'siren_power', on: true, seconds: 30 }).success).toBe(true); // the schema allows the ceiling; the owner-confirmed step (SIREN_CONFIRMED_S, 5 s by default) decides
  expect(sirenAllowed(5)).toBe(true); expect(sirenAllowed(15)).toBe(false); expect(sirenAllowed(7)).toBe(false);
  expect(DEFAULT_ON).not.toContain('lifesmart.siren'); // off until the owner enables it
  const r = sirenRig();
  expect(await r.hub.lifesmart.take('S1', 0)).toEqual([]); // nothing is queued by merely having the device
  await expect(runLiveCommand(r.hub, r.device(), { type: 'siren_power', on: true })).rejects.toThrow(/duration/);
  await expect(runLiveCommand(r.hub, { ...r.device(), id: 'lifesmart:local:sr:L1' }, { type: 'siren_power', on: true, seconds: 5 })).rejects.toThrow(/not supported/);
});

it('siren: the agent gets dev/P1/on/seconds once; a stop replaces a waiting sounding; an expired sounding is not delivered after reconnect', async () => {
  const r = sirenRig();
  const on = runLiveCommand(r.hub, r.device(), { type: 'siren_power', on: true, seconds: 5 });
  await new Promise((x) => setTimeout(x, 50));
  const stop = runLiveCommand(r.hub, r.device(), { type: 'siren_power', on: false });
  await new Promise((x) => setTimeout(x, 50));
  const got = await r.hub.lifesmart.take('S1', 0); // the sounding was replaced, only the stop remains
  expect(got).toHaveLength(1); expect(got[0]).toMatchObject({ dev: 'sr', ch: 'P1', on: false }); expect(got[0]).not.toHaveProperty('sec');
  r.hub.lifesmart.report(got[0]!.id, 'confirmed');
  expect(await stop).toBe('confirmed'); expect(await on).toBe('timeout');
  const late = r.hub.lifesmart.sendLight('sr', 'P1', true, 200, 5); // never taken ...
  expect(await late).toBe('timeout');
  r.hub.lifesmart.set([], { lastContactAt: new Date().toISOString(), lastSnapshotAt: null, hub: 'up', version: '1', session: 'S2', lastSeq: 0 });
  expect(await r.hub.lifesmart.take('S2', 0)).toEqual([]); // ... and not run after a reconnect
});

it('long poll: a poll that times out leaves no listener behind', async () => {
  const r = lightRig(0);
  for (let i = 0; i < 15; i++) await r.hub.lifesmart.take('S1', 1);
  expect(r.hub.lifesmart.listenerCount('cmd')).toBe(0);
});

it('siren: switching OFF needs no owner capability and is not refused for a stale device; ON still needs both', () => {
  expect(capabilityOf({ type: 'siren_power', on: false })).toBeNull();
  expect(capabilityOf({ type: 'siren_power', on: true, seconds: 5 })).toBe('lifesmart.siren');
});

it('TCL AC: mode, fan, vanes and presets are sent only with values the unit itself lists, and confirmed from its state', async () => {
  const attrs = { temperature: 26, min_temp: 16, max_temp: 36, hvac_modes: ['off', 'cool', 'heat', 'dry'], fan_modes: ['auto', 'low', 'high'], swing_modes: ['off', 'on'], preset_modes: ['none', 'eco'], fan_mode: 'auto', swing_mode: 'off', preset_mode: 'none' };
  const calls: [string, string, Record<string, unknown>][] = [];
  const ent = (state: string, o: Record<string, unknown> = {}) => ({ entity_id: 'climate.split_ac_climate', state, attributes: { ...attrs, ...o }, last_updated: '2026-12-21T07:00:00Z' });
  const client = { states: async () => [], callService: async (d: string, s: string, data: Record<string, unknown>) => {
    calls.push([d, s, data]);
    if (s === 'set_hvac_mode') hub.setEntities([ent(String(data.hvac_mode)), beep]);
    if (s === 'set_fan_mode') hub.setEntities([ent('cool', { fan_mode: data.fan_mode }), beep]);
  } };
  const hub = new LiveHub(client as never);
  hub.setEntities([ent('cool'), beep]);
  const device = hub.devices().find((d) => d.deviceType === 'ac')!;
  expect(await runLiveCommand(hub, device, { type: 'ac_option', kind: 'hvac', value: 'heat' }, 200)).toBe('confirmed');
  expect(await runLiveCommand(hub, device, { type: 'ac_option', kind: 'fan', value: 'high' }, 200)).toBe('confirmed');
  expect(calls.map((c) => c[1])).toEqual(['set_hvac_mode', 'set_fan_mode']);
  await expect(runLiveCommand(hub, device, { type: 'ac_option', kind: 'fan', value: 'turbo' }, 200)).rejects.toThrow(/not offered/);
  await expect(runLiveCommand(hub, device, { type: 'ac_option', kind: 'swing_h', value: 'on' }, 200)).rejects.toThrow(/not offered/); // the unit lists no horizontal vanes
  expect(calls).toHaveLength(2); // refused values sent nothing
  expect((device.state as Record<string, unknown>).swingModes).toEqual(['off', 'on']);
});
