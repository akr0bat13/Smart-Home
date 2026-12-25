import type { Command, Device } from '@smart-home/shared';
import {
  AdapterError, type AdapterHealth, type CommandResult, type IntegrationAdapter,
} from '../adapters/types.js';

export interface HaEntity {
  entity_id: string; state: string; attributes: Record<string, unknown>; last_updated: string; last_changed?: string;
}

/** Thin REST client. The long-lived token lives only on the server (Railway Variables) and never appears in errors. */
export class HaClient {
  constructor(private baseUrl: string, private token: string, private doFetch: typeof fetch = fetch) {}

  private async get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await this.doFetch(new URL(path, this.baseUrl), {
        headers: { authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AdapterError('not_connected', 'Home Assistant is unreachable');
    }
    if (res.status === 401 || res.status === 403) throw new AdapterError('auth_failed', 'Home Assistant rejected the token');
    if (res.status === 429) throw new AdapterError('rate_limited', 'Home Assistant is rate limiting');
    if (!res.ok) throw new AdapterError('upstream_error', `Home Assistant answered ${res.status}`);
    return (await res.json()) as T;
  }
  async callService(domain: string, service: string, data: Record<string, unknown>): Promise<void> {
    let res: Response;
    try {
      res = await this.doFetch(new URL(`/api/services/${domain}/${service}`, this.baseUrl), {
        method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(10_000),
      });
    } catch { throw new AdapterError('not_connected', 'Home Assistant is unreachable'); }
    if (res.status === 401 || res.status === 403) throw new AdapterError('auth_failed', 'Home Assistant rejected the token');
    if (!res.ok) throw new AdapterError('upstream_error', `Home Assistant answered ${res.status}`);
  }
  /** Services that return data (weather.get_forecasts). Read-only use only. */
  async callServiceResponse<T>(domain: string, service: string, data: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await this.doFetch(new URL(`/api/services/${domain}/${service}?return_response`, this.baseUrl), {
        method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(10_000),
      });
    } catch { throw new AdapterError('not_connected', 'Home Assistant is unreachable'); }
    if (!res.ok) throw new AdapterError('upstream_error', `Home Assistant answered ${res.status}`);
    return ((await res.json()) as { service_response: T }).service_response;
  }
  states = () => this.get<HaEntity[]>('/api/states');
  config = () => this.get<{ latitude?: number; longitude?: number; time_zone?: string; location_name?: string; version?: string; components?: string[] }>('/api/config');
  ping = () => this.get<{ message: string }>('/api/');
}

const OFFLINE = new Set(['unavailable', 'unknown']);

/** Climate entities become AC cards; other entities are kept out until the owner picks them in the import step. */
export function mapClimate(e: HaEntity, now: Date): Device {
  const a = e.attributes;
  const offline = OFFLINE.has(e.state);
  return {
    id: `homeassistant:${e.entity_id}`, name: String(a.friendly_name ?? e.entity_id), manufacturer: 'Home Assistant', model: 'climate', deviceType: 'ac',
    roomId: '', integrationId: 'homeassistant', plannedIntegrationId: 'homeassistant', capabilities: [], isDemo: false,
    availability: offline ? 'offline' : 'online', lastSeen: e.last_updated || now.toISOString(), connectionType: 'cloud', stateAccuracy: offline ? 'unknown' : 'confirmed',
    state: offline ? {} : {
      on: e.state !== 'off', mode: e.state, target: a.temperature, roomTemp: a.current_temperature, fan: a.fan_mode, swing: a.swing_mode,
    },
  } as Device;
}

const HVAC_TO_MODE: Record<string, string> = { cool: 'cool', dry: 'dry', fan_only: 'fan', auto: 'auto', heat: 'heat' };
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * TCL Home split AC through the unofficial HA integration (cloud polling, read-only phase).
 * Recognised by its sibling TCL-only "Beep Mode" switch, not by name; everything shown is what HA reports, nothing is inferred.
 * No control capabilities are exposed, so the UI keeps every control disabled.
 */
export function mapTclClimate(all: HaEntity[], now: Date = new Date()): Device | null {
  const e = all.find((c) => c.entity_id.startsWith('climate.') && all.some((x) => x.entity_id === `switch.${c.entity_id.slice(8).replace(/_climate$/, '')}_beep_mode_switch`));
  if (!e) return null;
  const a = e.attributes;
  const offline = OFFLINE.has(e.state);
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    id: `homeassistant:${e.entity_id}`, name: String(a.friendly_name ?? 'Split AC').replace(/\s+Climate$/i, ''), manufacturer: 'TCL', model: '', deviceType: 'ac',
    roomId: 'living', integrationId: 'homeassistant', plannedIntegrationId: 'tcl', capabilities: ['room_temp'], isDemo: false,
    availability: offline ? 'offline' : 'online', lastSeen: e.last_updated || now.toISOString(), connectionType: 'cloud', stateAccuracy: offline ? 'unknown' : 'confirmed',
    state: offline ? {} : {
      on: e.state !== 'off', mode: HVAC_TO_MODE[e.state] ?? 'auto', target: n(a.temperature) ?? 0, roomTemp: n(a.current_temperature), swing: false,
      schedule: { enabled: false, on: '18:00', off: '23:00' },
      fan: typeof a.fan_mode === 'string' ? a.fan_mode : null, swingV: typeof a.swing_mode === 'string' ? a.swing_mode : null, swingH: typeof a.swing_horizontal_mode === 'string' ? a.swing_horizontal_mode : null,
      tempMin: n(a.min_temp), tempMax: n(a.max_temp), fanModes: list(a.fan_modes), hvacModes: list(a.hvac_modes),
      swingModes: list(a.swing_modes), swingHModes: list(a.swing_horizontal_modes), preset: typeof a.preset_mode === 'string' ? a.preset_mode : null, presetModes: list(a.preset_modes), hvacState: e.state,
    },
  } as Device;
}

/** Looks up a Xiaomi MIoT property by model token and property suffix (siid_piid), e.g. ('rd01j2', 'p_3_1'). */
const pick = (all: HaEntity[], model: string, prop: string) => all.find((e) => e.entity_id.includes(`_${model}_`) && e.entity_id.endsWith(`_${prop}`));
const num = (e?: HaEntity) => (e && !OFFLINE.has(e.state) && e.state !== '' && Number.isFinite(Number(e.state)) ? Number(e.state) : null);
const txt = (e?: HaEntity) => (e && !OFFLINE.has(e.state) ? e.state : null);

// ponytail: room is fixed until the import step lets the owner assign rooms
const xiaomiBase = (id: string, name: string, roomId: string, model: string, deviceType: 'fridge' | 'washer', online: boolean, seen: string, state: Record<string, unknown>) => ({
  id: `homeassistant:${id}`, name, manufacturer: 'Xiaomi', model, deviceType, roomId, integrationId: 'homeassistant', plannedIntegrationId: 'xiaomi',
  capabilities: [], isDemo: false, availability: online ? 'online' : 'offline', lastSeen: seen, connectionType: 'cloud', stateAccuracy: online ? 'confirmed' : 'unknown', state,
}) as Device;

const range = (e?: HaEntity): [number, number] | null => (e && typeof e.attributes.min === 'number' && typeof e.attributes.max === 'number' ? [e.attributes.min, e.attributes.max] : null);

/** Mijia Side-by-Side 635L (rd01j2). Measured temperatures (sensor) and targets (number) are separate fields and never substituted for each other. */
export function mapFridge(all: HaEntity[]): Device | null {
  const t = pick(all, 'rd01j2', 'p_3_1'), z = pick(all, 'rd01j2', 'p_4_1'), door = pick(all, 'rd01j2', 'p_10_11');
  const tt = pick(all, 'rd01j2', 'p_3_2'), zt = pick(all, 'rd01j2', 'p_4_2'), mode = pick(all, 'rd01j2', 'p_2_2');
  if (!t && !z) return null;
  const seen = [t, z, door, tt, zt, mode].filter(Boolean).map((e) => e!.last_changed ?? e!.last_updated).sort().pop() ?? '';
  return xiaomiBase('fridge', 'Mijia Refrigerator Side-by-Side 635L', 'kitchen', 'MRS64HMPATH', 'fridge', !OFFLINE.has(t?.state ?? 'unknown'), seen, {
    fridgeTemp: num(t), freezerTemp: num(z), fridgeTarget: num(tt), freezerTarget: num(zt), fridgeTargetRange: range(tt), freezerTargetRange: range(zt),
    mode: txt(mode), modeOptions: mode?.attributes.options ?? null,
    // Door code semantics are not confirmed by the MIoT spec or by observation yet: raw only, never interpreted.
    doorStatusRaw: txt(door), fault: txt(pick(all, 'rd01j2', 'p_2_1')), defrost: txt(pick(all, 'rd01j2', 'p_10_1')),
  });
}

const PHASE: Record<string, string> = { Running: 'running', Standby: 'idle', Off: 'idle', Paused: 'paused', Completed: 'done', 'Delayed start': 'delayed' };

const pickD = (all: HaEntity[], domain: string, prop: string) => all.find((e) => e.entity_id.startsWith(`${domain}.`) && e.entity_id.includes('_f35th_') && e.entity_id.endsWith(`_${prop}`));
/** Washer entities that commands may write. Resolved on the server from the gateway's own entity list; nothing is assumed to exist. */
export const washerEntities = (all: HaEntity[]) => ({
  status: pick(all, 'f35th', 'p_2_2'), door: pick(all, 'f35th', 'p_2_9'), fault: pick(all, 'f35th', 'p_2_4'),
  program: pickD(all, 'select', 'p_2_3'), temperature: pickD(all, 'select', 'p_2_5'), spin: pickD(all, 'select', 'p_2_7'), drying: pickD(all, 'select', 'p_2_26'),
  delay: pickD(all, 'number', 'p_2_17'), start: pickD(all, 'button', 'a_2_2'), pause: pickD(all, 'button', 'a_2_3'), stop: pickD(all, 'button', 'a_2_1'),
});
const opts = (e?: HaEntity) => (Array.isArray(e?.attributes.options) ? (e!.attributes.options as string[]) : null);

/**
 * The machine reports its remaining time only now and then; the cloud keeps the last value (seen: "1 min" for 25 h). So it is a fact only while a cycle runs
 * and the value changed recently; otherwise the card shows no time instead of a frozen number.
 */
const STALE_REMAINING_MS = 10 * 60_000;
export const remainingOf = (e: HaEntity | undefined, phase: string, now = Date.now()): number | null => {
  const n = num(e);
  if (n == null || phase === 'idle' || phase === 'done' || phase === 'unknown') return null;
  return phase === 'running' && now - Date.parse(e!.last_changed ?? e!.last_updated) > STALE_REMAINING_MS ? null : n;
};

/** Mijia Front Load Washer Dryer 10.5 kg (f35th). */
export function mapWasher(all: HaEntity[]): Device | null {
  const st = pick(all, 'f35th', 'p_2_2');
  if (!st) return null;
  const run = pick(all, 'f35th', 'p_2_11');
  const raw = txt(st);
  const w = washerEntities(all);
  return xiaomiBase('washer', 'Mijia Front Load Washer Dryer 10.5kg', 'laundry', 'WD105MJA10TH', 'washer', !OFFLINE.has(st.state), run?.last_changed ?? run?.last_updated ?? st.last_updated, {
    statusRaw: raw, status: (raw && PHASE[raw]) || 'unknown', runStatus: txt(run), door: txt(pick(all, 'f35th', 'p_2_9')), fault: txt(pick(all, 'f35th', 'p_2_4')),
    remainingMin: remainingOf(pick(all, 'f35th', 'p_2_10'), (raw && PHASE[raw]) || 'unknown'), program: txt(pick(all, 'f35th', 'p_2_3')), temperature: txt(pick(all, 'f35th', 'p_2_5')),
    spin: txt(pick(all, 'f35th', 'p_2_7')), dryLevel: txt(pick(all, 'f35th', 'p_2_26')), washedTimes: num(pick(all, 'f35th', 'p_2_13')),
    energyKwh: num(pick(all, 'f35th', 'p_2_36')), water: num(pick(all, 'f35th', 'p_2_35')),
    // what the gateway really exposes for writing (the UI shows only these)
    can: { program: opts(w.program), temperature: opts(w.temperature), spin: opts(w.spin), drying: opts(w.drying), delayRange: range(w.delay), delayMin: num(w.delay), start: !!w.start, pause: !!w.pause, stop: !!w.stop },
  });
}

/** Tuya sprinkler controller via the HA Tuya integration: one valve entity plus battery. Zones are exactly what the gateway exposes, nothing invented. */
export function mapIrrigation(all: HaEntity[], tuya: Record<string, unknown> | null = null): Device | null {
  const mine = all.filter((e) => e.entity_id.includes('sprinkler_controller'));
  const valve = mine.find((e) => /^(valve|switch)\./.test(e.entity_id));
  if (!valve) return null;
  const battery = mine.find((e) => e.entity_id.startsWith('sensor.') && e.attributes.device_class === 'battery');
  const online = !OFFLINE.has(valve.state);
  let open: boolean | null = valve.state === 'open' || valve.state === 'on';
  // HA and Tuya must agree; otherwise the state is undefined and a new start is refused.
  const conflict = online && typeof tuya?.switch_1 === 'boolean' && tuya.switch_1 !== open;
  if (conflict) open = null;
  return {
    id: 'homeassistant:irrigation', name: String(valve.attributes.friendly_name ?? 'Sprinkler Controller').replace(/\s+(Valve|Клапан)$/i, ''), manufacturer: 'Tuya', model: 'Sprinkler Controller',
    deviceType: 'irrigation', roomId: 'garden', integrationId: 'homeassistant', plannedIntegrationId: 'tuya', capabilities: [], isDemo: false,
    availability: online ? 'online' : 'offline', lastSeen: valve.last_changed ?? valve.last_updated, connectionType: 'cloud', stateAccuracy: online ? 'confirmed' : 'unknown',
    state: {
      zones: [{ id: valve.entity_id, name: 'zone1', open: online ? open : null, remainingSec: Number(tuya?.countdown_left ?? 0) * 60, runMinutes: Number(tuya?.countdown_1 ?? 0) }],
      batteryPct: num(battery) ?? (typeof tuya?.battery_percentage === 'number' ? tuya.battery_percentage : null), schedule: null, valveState: online && !conflict ? valve.state : null, conflict,
      ...(tuya ? tuyaState(tuya) : {}),
    },
  } as Device;
}

/** Tuya OpenAPI data points -> display state. Water values have scale 3 and are reported in litres (flow_unit_convert = l). */
export function tuyaState(t: Record<string, unknown>) {
  const L = (v: unknown) => (typeof v === 'number' ? v / 1000 : null);
  return {
    countdownMin: typeof t.countdown_1 === 'number' ? t.countdown_1 : null,
    leftMin: typeof t.countdown_left === 'number' ? t.countdown_left : null,
    workState: typeof t.work_state === 'string' ? t.work_state : null,
    weatherDelay: typeof t.weather_delay === 'string' ? t.weather_delay : null,
    weatherSwitch: typeof t.weather_switch === 'boolean' ? t.weather_switch : null,
    scheduleEnabled: typeof t.switch_enabled === 'boolean' ? t.switch_enabled : null,
    scheduleRaw: typeof t.normal_timer === 'string' ? t.normal_timer : null,
    childLock: typeof t.child_lock === 'boolean' ? t.child_lock : null,
    lastRunSec: typeof t.use_time_1 === 'number' ? t.use_time_1 : null,
    lastRunLiters: L(t.one_current),
    totalLiters: L(t.water_total),
    flowLpm: L(t.water_current),
    run: (t.__run as { startedAt: number | null; totalMin: number | null } | null | undefined) ?? null,
  };
}

/** Entity ids the owner-approved fridge commands may write. Resolved on the server, never taken from the client. */
export const fridgeTargets = (all: HaEntity[]) => ({
  fridge: pick(all, 'rd01j2', 'p_3_2'), freezer: pick(all, 'rd01j2', 'p_4_2'), mode: pick(all, 'rd01j2', 'p_2_2'),
});

/** Gateway adapter, read-only phase: discovery and state; every command is refused until the owner approves a device. */
export class HomeAssistantAdapter implements IntegrationAdapter {
  readonly id = 'homeassistant' as const;
  readonly name = 'Home Assistant';
  readonly connectionType = 'cloud' as const;
  readonly rateLimit = { requests: 60, perSeconds: 60 };

  constructor(private client: HaClient, private clock = () => new Date()) {}

  authenticate = async () => { await this.client.ping(); };
  refreshToken = async () => {}; // long-lived token, nothing to refresh

  /** Raw entities for the owner's import screen. */
  listEntities = () => this.client.states();

  async discoverDevices(): Promise<Device[]> {
    const all = await this.client.states();
    return [...all.filter((e) => e.entity_id.startsWith('climate.')).map((e) => mapClimate(e, this.clock())), mapFridge(all), mapWasher(all)].filter((d): d is Device => !!d);
  }
  async getDeviceState(deviceId: string) {
    const d = (await this.discoverDevices()).find((x) => x.id === deviceId);
    if (!d) throw new AdapterError('invalid_state', 'Unknown device');
    return d.state;
  }
  refreshState = (id: string) => this.getDeviceState(id);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async executeCommand(_device: Device, _command: Command): Promise<CommandResult> {
    throw new AdapterError('unsupported', 'Home Assistant control is disabled: read-only phase');
  }

  async healthCheck(): Promise<AdapterHealth> {
    try { await this.client.ping(); return { ok: true, status: 'connected' }; }
    catch (e) { return { ok: false, status: e instanceof AdapterError && e.code === 'not_connected' ? 'not_connected' : 'error' }; }
  }
}
