import { AdapterError } from '../adapters/types.js';
import { washerRules } from '@smart-home/shared';
import { washerEntities } from '../integrations/homeassistant.js';
import type { LiveHub } from './hub.js';

export type WasherCommand =
  | { type: 'washer_set'; param: 'program' | 'temperature' | 'spin' | 'drying'; value: string }
  | { type: 'washer_delay'; minutes: number }
  | { type: 'washer_action'; action: 'start' | 'pause' | 'stop' };

const ACTIVE = new Set(['Running', 'Paused', 'Delayed start']);

/**
 * Washer commands go only to entities the gateway exposes, only in states the machine allows, and are confirmed by the machine's own new state.
 * The manufacturer's safeguards are not bypassed: a refused state is reported, never forced.
 */
export async function runWasher(hub: LiveHub, cmd: WasherCommand, confirmMs: number): Promise<'confirmed' | 'timeout'> {
  const real = hub.haClient;
  if (!real) throw new AdapterError('not_connected', 'gateway not configured');
  // The Xiaomi cloud answers "the device cannot do this in its current state" as a server error: say so instead of a generic failure.
  const client = { callService: async (d: string, s: string, data: Record<string, unknown>) => {
    try { await real.callService(d, s, data); } catch (e) { throw e instanceof AdapterError && e.code === 'upstream_error' ? new AdapterError('invalid_state', 'washer.refused') : e; }
  } };
  const w = washerEntities(hub.entityList);
  const rules = washerRules({
    statusRaw: w.status?.state, door: w.door?.state, fault: w.fault?.state,
    can: { program: w.program, temperature: w.temperature, spin: w.spin, drying: w.drying, delayRange: w.delay, start: !!w.start, pause: !!w.pause, stop: !!w.stop },
  }, true);
  const refuse = (r: { ok: boolean; reason?: string }) => { if (!r.ok) throw new AdapterError(r.reason === 'unsupported' ? 'unsupported' : 'invalid_state', `washer.reason.${r.reason}`); };

  if (cmd.type === 'washer_set') {
    const e = w[cmd.param];
    const options = (e?.attributes.options as string[] | undefined) ?? [];
    if (!e || !options.includes(cmd.value)) throw new AdapterError('unsupported', 'this option is not available on the machine');
    refuse(rules.settings);
    await client.callService('select', 'select_option', { entity_id: e.entity_id, option: cmd.value });
    return (await hub.waitFor(e.entity_id, (x) => x.state === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
  }
  if (cmd.type === 'washer_delay') {
    const e = w.delay;
    const { min, max } = (e?.attributes ?? {}) as { min?: number; max?: number };
    if (!e || typeof min !== 'number' || typeof max !== 'number') throw new AdapterError('unsupported', 'delayed start is not available');
    if (cmd.minutes < min || cmd.minutes > max) throw new AdapterError('invalid_state', `delay must be ${min}..${max} min`);
    refuse(rules.delay);
    if (Number(e.state) === cmd.minutes) return 'confirmed'; // already set: no needless write the machine could refuse
    await client.callService('number', 'set_value', { entity_id: e.entity_id, value: cmd.minutes });
    return (await hub.waitFor(e.entity_id, (x) => Number(x.state) === cmd.minutes, confirmMs)) ? 'confirmed' : 'timeout';
  }
  const button = w[cmd.action];
  refuse(rules[cmd.action]);
  if (!button) throw new AdapterError('unsupported', `${cmd.action} is not available on the machine`);
  await client.callService('button', 'press', { entity_id: button.entity_id });
  const ok = cmd.action === 'start' ? (s: string) => s === 'Running' || s === 'Delayed start' : cmd.action === 'pause' ? (s: string) => s === 'Paused' : (s: string) => !ACTIVE.has(s);
  return (await hub.waitFor(w.status!.entity_id, (x) => ok(x.state), Math.max(confirmMs, 20_000))) ? 'confirmed' : 'timeout';
}
