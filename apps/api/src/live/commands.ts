import { z } from 'zod';
import type { Device, Permission } from '@smart-home/shared';
import { AdapterError } from '../adapters/types.js';
import { fridgeTargets } from '../integrations/homeassistant.js';
import type { Db } from '../db/index.js';
import type { LiveHub } from './hub.js';
import { CMD_WAIT_MS } from './lifesmart-store.js';
import { sirenAllowed } from '../security/rules.js';
import { runWasher, type WasherCommand } from './washer.js';

/**
 * Explicit allowlist of real commands. There is no generic "call any HA service" path.
 * Each capability is OFF until the owner enables it in the app (table live_capabilities).
 * LIVE_COMMANDS_LOCK=1 in Railway is the emergency switch: it blocks every real command regardless of the table.
 */
export const SIREN_MAX_S = 30; // hard ceiling of the protocol side; what is allowed now is the owner-confirmed step (SIREN_CONFIRMED_S)
export const liveCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fridge_target'), zone: z.enum(['fridge', 'freezer']), value: z.number().int() }),
  z.object({ type: z.literal('fridge_mode'), value: z.enum(['Custom', 'Auto', 'Super Cool', 'Super Freeze']) }),
  z.object({ type: z.literal('irrigation_duration'), minutes: z.number().int().min(1) }),
  z.object({ type: z.literal('irrigation_start'), minutes: z.number().int().min(1) }),
  z.object({ type: z.literal('irrigation_stop') }),
  z.object({ type: z.literal('irrigation_weather_mode'), enabled: z.boolean() }),
  z.object({ type: z.literal('irrigation_weather_delay'), value: z.enum(['24h', '48h', '72h', 'cancel']) }),
  z.object({ type: z.literal('irrigation_smart'), enabled: z.boolean() }),
  z.object({ type: z.literal('washer_set'), param: z.enum(['program', 'temperature', 'spin', 'drying']), value: z.string().min(1).max(60) }),
  z.object({ type: z.literal('washer_delay'), minutes: z.number().int().min(0) }),
  z.object({ type: z.literal('washer_action'), action: z.enum(['start', 'pause', 'stop']) }),
  z.object({ type: z.literal('ac_target'), value: z.number().int() }),
  z.object({ type: z.literal('ac_power'), on: z.boolean() }),
  // mode, fan speed, vanes and presets: the value must be one the air conditioner itself lists
  z.object({ type: z.literal('ac_option'), kind: z.enum(['hvac', 'fan', 'swing', 'swing_h', 'preset']), value: z.string().min(1).max(40) }),
  z.object({ type: z.literal('light_power'), on: z.boolean() }),
  // the siren sounds only for a short, fixed time (the relay's own timer); stopping needs no time
  z.object({ type: z.literal('siren_power'), on: z.boolean(), seconds: z.number().int().min(1).max(SIREN_MAX_S).optional() }),
]);
export type LiveCommand = z.infer<typeof liveCommandSchema>;
export type CommandStatus = 'confirmed' | 'failed' | 'timeout';

/** Capabilities that exist in code; the owner can switch these on. Also the permission needed to use each. */
export const CAPABILITIES = ['fridge.temperature', 'fridge.mode', 'irrigation.duration', 'irrigation.start', 'irrigation.weather', 'irrigation.smart', 'irrigation.auto', 'washer.settings', 'washer.start', 'washer.stop', 'washer.delay', 'climate.temperature', 'climate.power', 'lifesmart.light', 'lifesmart.siren'] as const;
export type Capability = (typeof CAPABILITIES)[number];
const CAP: Record<LiveCommand['type'], Capability | null> = { fridge_target: 'fridge.temperature', fridge_mode: 'fridge.mode', irrigation_duration: 'irrigation.duration', irrigation_start: 'irrigation.start', irrigation_stop: null, light_power: 'lifesmart.light', siren_power: 'lifesmart.siren', irrigation_weather_mode: 'irrigation.weather', irrigation_weather_delay: 'irrigation.weather', irrigation_smart: 'irrigation.smart', washer_set: 'washer.settings', washer_delay: 'washer.delay', washer_action: null, ac_target: 'climate.temperature', ac_power: 'climate.power', ac_option: 'climate.temperature' };
/** null = a safe action (closing the valve) that needs only the user's permission. */
export const capabilityOf = (c: LiveCommand): Capability | null => (c.type === 'siren_power' && !c.on ? null /* switching the siren OFF is always allowed */ : c.type === 'washer_action' ? (c.action === 'start' ? 'washer.start' : 'washer.stop') : CAP[c.type]);
export const permissionOf = (c: LiveCommand): Permission => (c.type === 'light_power' ? 'lighting.control' : c.type === 'siren_power' ? 'siren.control' : c.type === 'ac_target' || c.type === 'ac_power' || c.type === 'ac_option' ? 'climate.control' : c.type === 'irrigation_weather_mode' || c.type === 'irrigation_weather_delay' ? 'irrigation.weather' : c.type === 'irrigation_smart' ? 'irrigation.schedule' : c.type === 'washer_set' ? 'washer.settings' : c.type === 'washer_delay' ? 'washer.delay' : c.type === 'washer_action' ? (c.action === 'start' ? 'washer.start' : 'washer.stop') : c.type === 'irrigation_stop' ? 'irrigation.stop' : c.type === 'irrigation_duration' ? 'irrigation.duration' : c.type === 'irrigation_start' ? 'irrigation.start' : c.type === 'fridge_mode' ? 'fridge.mode' : 'fridge.temperature') as Permission;
/** Longest run the app will ever ask for; the controller's own limit is 240 min. */
export const MAX_RUN_MIN = Number(process.env.IRRIGATION_MAX_MIN ?? 60);
export const globalLock = (env = process.env.LIVE_COMMANDS_LOCK) => env === '1' || env === 'true';

/** Verified functions are allowed for permitted users by default. Anything else needs an explicit owner switch. An explicit owner "off" always wins. */
export const DEFAULT_ON: readonly Capability[] = ['fridge.temperature', 'fridge.mode', 'irrigation.duration', 'irrigation.start', 'irrigation.weather'];

export async function enabledCapabilities(db: Db, homeId: string, lock = globalLock()): Promise<Capability[]> {
  if (lock) return [];
  const rows = await db.query<{ capability: Capability; enabled: boolean }>('select capability, enabled from live_capabilities where home_id = $1', [homeId]);
  const explicit = new Map(rows.map((r) => [r.capability, r.enabled]));
  return CAPABILITIES.filter((c) => explicit.get(c) ?? DEFAULT_ON.includes(c));
}

const inFlight = new Set<string>();

/** Validates against the device's real limits, sends one HA service call, and reports confirmed only when the device state really changed. */
export async function runLiveCommand(hub: LiveHub, device: Device, cmd: LiveCommand, confirmMs = 10_000): Promise<CommandStatus> {
  if (cmd.type === 'light_power') return runLight(hub, device, cmd.on);
  if (cmd.type === 'siren_power') return runSiren(hub, device, cmd.on, cmd.seconds);
  const client = hub.haClient;
  if (!client) throw new AdapterError('not_connected', 'gateway not configured');
  const irrigation = cmd.type.startsWith('irrigation_');
  const washer = cmd.type.startsWith('washer_');
  const ac = cmd.type.startsWith('ac_');
  if (device.deviceType !== (irrigation ? 'irrigation' : washer ? 'washer' : ac ? 'ac' : 'fridge')) throw new AdapterError('unsupported', 'command not supported by this device');
  if (device.availability !== 'online' || (device.stale && !irrigation)) throw new AdapterError('not_connected', 'device is offline');
  if (inFlight.has(device.id)) throw new AdapterError('rate_limited', 'a command for this device is already running');
  if (irrigation) {
    inFlight.add(device.id);
    try {
      if (!hub.canTuyaWrite) throw new AdapterError('unsupported', 'Tuya control is not configured');
      if (cmd.type === 'irrigation_duration') {
        if (cmd.minutes > MAX_RUN_MIN) throw new AdapterError('invalid_state', `duration must be 1..${MAX_RUN_MIN}`);
        return (await hub.tuyaCommand([{ code: 'countdown_1', value: cmd.minutes }], (s) => s.countdown_1 === cmd.minutes, confirmMs)) ? 'confirmed' : 'timeout';
      }
      if (cmd.type === 'irrigation_weather_mode') return (await hub.tuyaCommand([{ code: 'weather_switch', value: cmd.enabled }], (x) => x.weather_switch === cmd.enabled, confirmMs)) ? 'confirmed' : 'timeout';
      if (cmd.type === 'irrigation_weather_delay') return (await hub.tuyaCommand([{ code: 'weather_delay', value: cmd.value }], (x) => x.weather_delay === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
      if (cmd.type === 'irrigation_smart') return (await hub.tuyaCommand([{ code: 'switch_enabled', value: cmd.enabled }], (x) => x.switch_enabled === cmd.enabled, confirmMs)) ? 'confirmed' : 'timeout';
      if (cmd.type === 'irrigation_start') return startIrrigation(hub, device, cmd.minutes, confirmMs);
      // Stop: the valve counts as closed only when Tuya reports switch_1 off AND the gateway shows the valve closed.
      const off = await hub.tuyaCommand([{ code: 'switch_1', value: false }], (s) => s.switch_1 === false, confirmMs);
      const closed = off && (await hub.waitFor(hub.entityList.find((e) => /^valve\./.test(e.entity_id) && e.entity_id.includes('sprinkler_controller'))?.entity_id ?? '', (e) => e.state === 'closed', confirmMs));
      return closed ? 'confirmed' : 'timeout';
    } finally { inFlight.delete(device.id); }
  }

  if (washer) {
    inFlight.add(device.id);
    try { return await runWasher(hub, cmd as WasherCommand, confirmMs); } finally { inFlight.delete(device.id); }
  }

  if (cmd.type === 'ac_target' || cmd.type === 'ac_power' || cmd.type === 'ac_option') {
    inFlight.add(device.id);
    try { return await runTclAc(hub, device, cmd, confirmMs); } finally { inFlight.delete(device.id); }
  }

  if (cmd.type !== 'fridge_target' && cmd.type !== 'fridge_mode') throw new AdapterError('unsupported', 'command not supported');
  const t = fridgeTargets(hub.entityList);
  inFlight.add(device.id);
  try {
    if (cmd.type === 'fridge_target') {
      const e = cmd.zone === 'fridge' ? t.fridge : t.freezer;
      const { min, max } = (e?.attributes ?? {}) as { min?: number; max?: number };
      if (!e || typeof min !== 'number' || typeof max !== 'number') throw new AdapterError('unsupported', 'target temperature is not available');
      if (cmd.value < min || cmd.value > max) throw new AdapterError('invalid_state', `value must be ${min}..${max}`);
      await client.callService('number', 'set_value', { entity_id: e.entity_id, value: cmd.value });
      return (await hub.waitFor(e.entity_id, (x) => Number(x.state) === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
    }
    const e = t.mode;
    if (!e || !(e.attributes.options as string[] | undefined)?.includes(cmd.value)) throw new AdapterError('unsupported', 'mode is not available');
    await client.callService('select', 'select_option', { entity_id: e.entity_id, option: cmd.value });
    return (await hub.waitFor(e.entity_id, (x) => x.state === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
  } finally { inFlight.delete(device.id); }
}

/** What the controller reported at one moment of a start. `flowLpm` is litres per minute from the flow meter. */
export interface StartSample { sec: number; valve: boolean | null; flowLpm: number | null; left: number | null }
export const START_WINDOW_MS = 60_000, ARMED_WAIT_MS = 20_000;

/**
 * Pure verdict on a start whose duration (countdown_1) was written and read back BEFORE the valve opened, so the device timer is armed.
 * water really flows (valve open, flow or countdown seen after the command) = started; started + visible countdown = confirmed at once;
 * started + armed timer but no visible countdown = confirmed only after ARMED_WAIT_MS (the controller's own timer closes it; the flow alone proves nothing).
 */
export function judgeStart(samples: StartSample[], elapsedMs: number, windowMs = START_WINDOW_MS, armedMs = ARMED_WAIT_MS): 'timer_live' | 'timer_armed' | 'wait' | 'not_started' {
  const started = samples.some((x) => x.valve === true || (x.flowLpm ?? 0) > 0 || (x.left ?? 0) > 0);
  if (started && samples.some((x) => (x.left ?? 0) > 0)) return 'timer_live';
  if (started && elapsedMs >= armedMs) return 'timer_armed';
  return elapsedMs >= windowMs && !started ? 'not_started' : 'wait';
}
const fmtSamples = (s: StartSample[]) => s.map((x) => `${x.sec}s valve ${x.valve ?? '?'} flow ${x.flowLpm ?? '?'} left ${x.left ?? '?'}`).join(' | ');

/**
 * Start = write the duration and read it back (the valve is not touched otherwise), then open and watch up to 60 s of FRESH readings.
 * Values are kept at 0/5/20/60 s for the journal. Water flowing with the timer armed counts as started; if nothing proves the start,
 * or the close cannot be confirmed, the result says so and the valve is closed again.
 */
async function startIrrigation(hub: LiveHub, device: Device, minutes: number, confirmMs: number): Promise<CommandStatus> {
  if (minutes > MAX_RUN_MIN) throw new AdapterError('invalid_state', `duration must be 1..${MAX_RUN_MIN}`);
  await hub.pollTuya();
  const t = hub.tuyaStatus;
  const valve = (device.state as { valveState?: string | null }).valveState;
  // Three different things, named apart (an unknown state is never reported as "the valve is open"):
  if (!t) throw new AdapterError('upstream_error', `tuya_unavailable: ${hub.tuyaError ?? 'no data'}`.slice(0, 160));
  if (t.switch_1 === true || Number(t.countdown_left) > 0) throw new AdapterError('invalid_state', `irrigation is already running (controller: switch ${String(t.switch_1)}, countdown_left ${String(t.countdown_left)})`);
  if (t.switch_1 !== false || valve !== 'closed') throw new AdapterError('invalid_state', `state_conflict: controller switch ${String(t.switch_1)}, gateway valve ${String(valve)}`);
  if (t.child_lock === true) throw new AdapterError('invalid_state', 'child lock is on');
  const stop = () => hub.tuyaCommand([{ code: 'switch_1', value: false }], (x) => x.switch_1 === false, confirmMs).catch(() => false);
  if (!(await hub.tuyaCommand([{ code: 'countdown_1', value: minutes }], (x) => x.countdown_1 === minutes, confirmMs))) throw new AdapterError('upstream_error', 'duration was not confirmed, valve not opened');
  const t0 = hub.now(), samples: StartSample[] = [{ sec: 0, valve: false, flowLpm: null, left: null }], marks = [5, 20, 60];
  // 'open' needs both the Tuya report and the gateway's valve entity; one alone is not proof
  const take = (x: Record<string, unknown>) => ({ sec: Math.round((hub.now() - t0) / 1000), valve: x.switch_1 === false ? false : x.switch_1 === true && haOpen() ? true : null, flowLpm: typeof x.water_current === 'number' ? x.water_current / 1000 : null, left: typeof x.countdown_left === 'number' ? x.countdown_left : null });
  const haOpen = () => hub.entityList.find((e) => /^valve\./.test(e.entity_id) && e.entity_id.includes('sprinkler_controller'))?.state === 'open';
  const all: StartSample[] = [];
  let verdict: ReturnType<typeof judgeStart> = 'wait';
  const window = hub.startWindowMs;
  const fail = async (why: string): Promise<never> => {
    const closed = await stop();
    hub.lastStartDiag = `${why}; ${fmtSamples(samples)}${closed ? '; valve closed' : '; CLOSE NOT CONFIRMED'}`;
    throw new AdapterError('upstream_error', hub.lastStartDiag.slice(0, 200));
  };
  try {
    await hub.armGuard?.(minutes); // planned stop counted from the moment the valve is opened (the 20 s proof wait is not added), for manual starts too: the controller does not close this valve itself
    await hub.tuyaCommand([{ code: 'switch_1', value: true }], (x) => {
      const s = take(x); all.push(s);
      if (marks.length && s.sec >= marks[0]!) { samples.push(s); marks.shift(); }
      verdict = judgeStart(all, s.sec * 1000, window, hub.armedWaitMs);
      return verdict !== 'wait';
    }, window);
  } catch (e) { await fail(`state unknown (${e instanceof Error ? e.message.slice(0, 60) : 'error'})`); }
  const last = all[all.length - 1];
  if (last && samples[samples.length - 1]?.sec !== last.sec) samples.push(last); // the reading that decided the outcome is always kept
  if (verdict === 'wait' || verdict === 'not_started') { // nothing proved the start (or only the timer is missing): close, with the reason
    const closed = await stop();
    hub.lastStartDiag = `start timeout; ${fmtSamples(samples)}${closed ? '; valve closed' : '; CLOSE NOT CONFIRMED'}`;
    if (!closed) throw new AdapterError('upstream_error', 'start not confirmed and valve close not confirmed');
    return 'timeout';
  }
  hub.lastStartDiag = `${verdict === 'timer_live' ? 'countdown running' : 'device timer NOT proven (countdown never seen), closing relies on the Smart Home protective stop'}; ${fmtSamples(samples)}`;
  return 'confirmed';
}

/**
 * One channel (L1-L3) of the LifeSmart 3-gang switch, through the home agent. Only a fresh, confirmed state may be switched;
 * a channel already in the wanted state is a no-op (no repeated command); confirmed only when the hub itself reports the new value.
 */
/** Siren: on = a timed sounding of at most SIREN_MAX_S seconds; the stop is always allowed and replaces a waiting command. Never started by anything but a person's tap. */
async function runSiren(hub: LiveHub, device: Device, on: boolean, seconds?: number): Promise<CommandStatus> {
  const m = /^lifesmart:local:(.+):P1$/.exec(device.id);
  if (device.deviceType !== 'siren' || device.integrationId !== 'lifesmart' || !m) throw new AdapterError('unsupported', 'command not supported by this device');
  if (on && (device.availability !== 'online' || device.stale)) throw new AdapterError('not_connected', 'device is offline'); // an OFF is always attempted
  if (on && !seconds) throw new AdapterError('invalid_state', 'a sounding needs a duration');
  if (on && seconds && !sirenAllowed(seconds)) throw new AdapterError('invalid_state', 'this duration is not confirmed by a physical test yet');
  if (on && inFlight.has(device.id)) throw new AdapterError('rate_limited', 'a command for this device is already running');
  inFlight.add(device.id);
  try { return await hub.lifesmart.sendLight(m[1]!, 'P1', on, CMD_WAIT_MS, seconds, !on); }
  catch (e) { throw e instanceof AdapterError ? e : new AdapterError(/already/.test(String(e)) ? 'rate_limited' : 'not_connected', e instanceof Error ? e.message : 'failed'); }
  finally { inFlight.delete(device.id); }
}

async function runLight(hub: LiveHub, device: Device, on: boolean): Promise<CommandStatus> {
  const m = /^lifesmart:local:(.+):(L[1-3])$/.exec(device.id);
  if (device.deviceType !== 'light' || device.integrationId !== 'lifesmart' || !m) throw new AdapterError('unsupported', 'command not supported by this device');
  if (device.availability !== 'online' || device.stale || device.stateAccuracy !== 'confirmed' || typeof device.state.on !== 'boolean') throw new AdapterError('not_connected', 'device is offline or its state is not confirmed');
  if (device.state.on === on) return 'confirmed';
  if (inFlight.has(device.id)) throw new AdapterError('rate_limited', 'a command for this device is already running');
  inFlight.add(device.id);
  try { return await hub.lifesmart.sendLight(m[1]!, m[2]!, on); }
  catch (e) { throw e instanceof AdapterError ? e : new AdapterError(/already/.test(String(e)) ? 'rate_limited' : 'not_connected', e instanceof Error ? e.message : 'failed'); }
  finally { inFlight.delete(device.id); }
}

/** Temperatures the app ever sends to an air conditioner (the same bounds the control shows); the entity's own limits may narrow them further. */
export const AC_MIN = 16, AC_MAX = 30;

/**
 * TCL split AC through the gateway: power and target temperature only (mode, fan and vanes are not enabled).
 * The device must be online and not stale; a change is confirmed only when the entity itself reports the new value.
 */
async function runTclAc(hub: LiveHub, device: Device, cmd: Extract<LiveCommand, { type: 'ac_target' | 'ac_power' | 'ac_option' }>, confirmMs: number): Promise<CommandStatus> {
  const client = hub.haClient;
  if (!client) throw new AdapterError('not_connected', 'gateway not configured');
  if (device.plannedIntegrationId !== 'tcl') throw new AdapterError('unsupported', 'command not supported by this device');
  const entityId = device.id.replace(/^homeassistant:/, '');
  if (!/^climate\.[a-z0-9_]+$/.test(entityId)) throw new AdapterError('unsupported', 'unknown air conditioner');
  const e = hub.entityList.find((x) => x.entity_id === entityId);
  if (!e || e.state === 'unavailable' || e.state === 'unknown') throw new AdapterError('not_connected', 'air conditioner is offline');
  if (cmd.type === 'ac_power') {
    const isOn = e.state !== 'off';
    if (isOn === cmd.on) return 'confirmed'; // already there: nothing is sent
    await client.callService('climate', cmd.on ? 'turn_on' : 'turn_off', { entity_id: entityId });
    return (await hub.waitFor(entityId, (x) => (cmd.on ? x.state !== 'off' && x.state !== 'unavailable' : x.state === 'off'), confirmMs)) ? 'confirmed' : 'timeout';
  }
  if (cmd.type === 'ac_option') {
    const A = e.attributes as Record<string, unknown>;
    const K = { hvac: ['hvac_modes', 'set_hvac_mode', 'hvac_mode'], fan: ['fan_modes', 'set_fan_mode', 'fan_mode'], swing: ['swing_modes', 'set_swing_mode', 'swing_mode'], swing_h: ['swing_horizontal_modes', 'set_swing_horizontal_mode', 'swing_horizontal_mode'], preset: ['preset_modes', 'set_preset_mode', 'preset_mode'] }[cmd.kind] as [string, string, string];
    const allowedValues = cmd.kind === 'hvac' ? (A.hvac_modes as unknown) : A[K[0]];
    if (!Array.isArray(allowedValues) || !allowedValues.includes(cmd.value)) throw new AdapterError('invalid_state', 'this value is not offered by the air conditioner');
    if (cmd.kind !== 'hvac' && e.state === 'off') throw new AdapterError('invalid_state', 'air conditioner is off');
    if ((cmd.kind === 'hvac' ? e.state : A[K[2]]) === cmd.value) return 'confirmed'; // already there: nothing is sent
    await client.callService('climate', K[1], { entity_id: entityId, [K[2]]: cmd.value });
    return (await hub.waitFor(entityId, (x) => (cmd.kind === 'hvac' ? x.state : (x.attributes as Record<string, unknown>)[K[2]]) === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
  }
  const a = e.attributes as { min_temp?: number; max_temp?: number };
  const min = Math.max(AC_MIN, typeof a.min_temp === 'number' ? a.min_temp : AC_MIN), max = Math.min(AC_MAX, typeof a.max_temp === 'number' ? a.max_temp : AC_MAX);
  if (cmd.value < min || cmd.value > max) throw new AdapterError('invalid_state', `value must be ${min}..${max}`);
  if (e.state === 'off') throw new AdapterError('invalid_state', 'air conditioner is off');
  await client.callService('climate', 'set_temperature', { entity_id: entityId, temperature: cmd.value });
  return (await hub.waitFor(entityId, (x) => Number((x.attributes as { temperature?: number }).temperature) === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
}
