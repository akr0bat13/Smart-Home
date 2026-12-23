import { describe, expect, it } from 'vitest';
import { AdapterError } from '../adapters/types.js';
import { HaClient, HomeAssistantAdapter, mapFridge, mapIrrigation, mapTclClimate, mapWasher, remainingOf } from './homeassistant.js';

const states = [
  { entity_id: 'climate.bedroom', state: 'cool', last_updated: '2026-12-20T00:00:00Z', attributes: { friendly_name: 'AC', temperature: 24, current_temperature: 27.5, fan_mode: 'auto' } },
  { entity_id: 'climate.old', state: 'unavailable', last_updated: '2026-12-19T00:00:00Z', attributes: {} },
  { entity_id: 'sensor.fridge_temp', state: '4', last_updated: '2026-12-20T00:00:00Z', attributes: {} },
];
const reply = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
const adapter = (f: typeof fetch) => new HomeAssistantAdapter(new HaClient('http://ha.internal:8123', 'secret-token', f), () => new Date('2026-12-20T00:00:00Z'));

describe('Home Assistant adapter (read-only phase)', () => {
  it('maps climate entities, marks unavailable ones offline with no invented state, skips other domains', async () => {
    const devices = await adapter(reply(200, states)).discoverDevices();
    expect(devices.map((d) => d.id)).toEqual(['homeassistant:climate.bedroom', 'homeassistant:climate.old']);
    expect(devices[0]).toMatchObject({ availability: 'online', stateAccuracy: 'confirmed', state: { mode: 'cool', target: 24, roomTemp: 27.5 } });
    expect(devices[1]).toMatchObject({ availability: 'offline', stateAccuracy: 'unknown', state: {} });
  });
  it('refuses every command and never leaks the token in errors', async () => {
    const a = adapter(reply(401));
    await expect(a.executeCommand({} as never, { type: 'power', on: true })).rejects.toMatchObject({ code: 'unsupported' });
    const err = await a.discoverDevices().catch((e) => e as AdapterError);
    expect(err).toMatchObject({ code: 'auth_failed' });
    expect(String((err as Error).message)).not.toContain('secret-token');
  });
  it('reports unreachable, rate-limited and server errors distinctly', async () => {
    const down = (async () => { throw new Error('ECONNREFUSED secret-token'); }) as typeof fetch;
    expect(await adapter(down).healthCheck()).toEqual({ ok: false, status: 'not_connected' });
    await expect(adapter(reply(429)).discoverDevices()).rejects.toMatchObject({ code: 'rate_limited' });
    expect(await adapter(reply(500)).healthCheck()).toEqual({ ok: false, status: 'error' });
    expect(await adapter(reply(200, { message: 'API running.' })).healthCheck()).toEqual({ ok: true, status: 'connected' });
  });
});

describe('Xiaomi mapping (ids from the real device list)', () => {
  const e = (entity_id: string, state: string) => ({ entity_id, state, attributes: {}, last_updated: '2026-12-20T07:00:00Z' });
  const all = [
    e('sensor.mibx5_sg_1_rd01j2_temperature_p_3_1', '14'), e('sensor.mibx5_sg_1_rd01j2_temperature_p_4_1', '-13'),
    e('sensor.mibx5_sg_1_rd01j2_door_status_p_10_11', '0'), e('number.mibx5_sg_1_rd01j2_target_temperature_p_3_2', '5'),
    e('sensor.mibx5_sg_2_f35th_status_p_2_2', 'Off'), e('sensor.mibx5_sg_2_f35th_left_time_p_2_10', '0'), e('sensor.mibx5_sg_2_f35th_run_status_p_2_11', 'Not Run'),
  ];
  it('maps fridge and washer, never invents values', () => {
    expect(mapFridge(all)?.state).toMatchObject({ fridgeTemp: 14, freezerTemp: -13, doorStatusRaw: '0', fridgeTarget: 5 });
    expect(mapWasher(all)?.state).toMatchObject({ statusRaw: 'Off', status: 'idle', remainingMin: null, runStatus: 'Not Run', energyKwh: null });
    expect(mapFridge([])).toBeNull();
  });
  it('washer remaining time: only while running and recently changed, never a frozen value', () => {
    const rem = (changed: string) => ({ ...e('sensor.mibx5_sg_2_f35th_left_time_p_2_10', '1'), last_changed: changed });
    const now = Date.parse('2026-12-23T04:55:00Z');
    expect(remainingOf(rem('2026-12-22T03:11:00Z'), 'running', now)).toBeNull(); // frozen for 25 h
    expect(remainingOf(rem('2026-12-22T03:11:00Z'), 'idle', now)).toBeNull();    // not running: no time at all
    expect(remainingOf(rem('2026-12-23T04:52:00Z'), 'running', now)).toBe(1);
    expect(remainingOf(undefined, 'running', now)).toBeNull();
  });
});

it('maps the Tuya sprinkler: one zone from the valve entity, battery separate, nothing invented', () => {
  const at = '2026-12-20T07:00:00Z';
  const d = mapIrrigation([
    { entity_id: 'valve.sprinkler_controller_valve', state: 'closed', attributes: { friendly_name: 'Sprinkler Controller Valve' }, last_updated: at },
    { entity_id: 'sensor.sprinkler_controller_battery', state: '100', attributes: { device_class: 'battery' }, last_updated: at },
  ]);
  expect(d?.state).toMatchObject({ batteryPct: 100, schedule: null, zones: [{ open: false }] });
  expect((d?.state.zones as unknown[]).length).toBe(1);
  expect(mapIrrigation([])).toBeNull();
});

it('merges Tuya data points into the irrigation card with litres converted from scale 3', () => {
  const d = mapIrrigation([
    { entity_id: 'valve.x_sprinkler_controller_valve', state: 'closed', attributes: {}, last_updated: '2026-12-20T07:00:00Z' },
  ], { countdown_1: 12, countdown_left: 5, one_current: 75226, water_total: 789253, switch_enabled: false });
  const s = d!.state as { zones: { remainingSec: number }[]; totalLiters: number; lastRunLiters: number; scheduleEnabled: boolean; countdownMin: number };
  expect(s.zones[0]!.remainingSec).toBe(300);
  expect([s.totalLiters, s.lastRunLiters, s.scheduleEnabled, s.countdownMin]).toEqual([789.253, 75.226, false, 12]);
});

describe('TCL split AC (read-only mapping)', () => {
  const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, last_updated: '2026-12-21T17:00:00Z', attributes });
  const sw = ent('switch.split_ac_beep_mode_switch', 'on');
  const clim = ent('climate.split_ac_climate', 'cool', { friendly_name: 'Split AC Climate', temperature: 26, current_temperature: 25.8, fan_mode: '2', swing_mode: 'Auto', swing_horizontal_mode: 'Left and right swing', min_temp: 16, max_temp: 36, hvac_modes: ['cool', 'off'], fan_modes: ['Auto', '1', '2'] });
  it('maps what HA reports, exposes no control capability, ignores climate without TCL siblings', () => {
    const d = mapTclClimate([clim, sw], new Date('2026-12-21T17:00:00Z'))!;
    expect(d).toMatchObject({ name: 'Split AC', manufacturer: 'TCL', capabilities: ['room_temp'], availability: 'online', state: { on: true, mode: 'cool', target: 26, roomTemp: 25.8, fan: '2', swingH: 'Left and right swing', tempMax: 36 } });
    expect(mapTclClimate([clim])).toBeNull();
    expect(mapTclClimate([ent('climate.bedroom', 'cool'), sw])).toBeNull();
  });
  it('off is off, unavailable is offline with no invented state', () => {
    expect(mapTclClimate([{ ...clim, state: 'off' }, sw])!.state).toMatchObject({ on: false });
    expect(mapTclClimate([{ ...clim, state: 'unavailable' }, sw])).toMatchObject({ availability: 'offline', stateAccuracy: 'unknown', state: {} });
  });
});
