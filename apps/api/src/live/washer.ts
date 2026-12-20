import { AdapterError } from '../adapters/types.js';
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
  const client = hub.haClient;
  if (!client) throw new AdapterError('not_connected', 'gateway not configured');
  const w = washerEntities(hub.entityList);
  const status = w.status?.state ?? 'unknown';
  const fault = w.fault?.state;
  const door = w.door?.state ?? '';
  const noFault = !fault || fault === 'No Faults';

  if (cmd.type === 'washer_set') {
    const e = w[cmd.param];
    const options = (e?.attributes.options as string[] | undefined) ?? [];
    if (!e || !options.includes(cmd.value)) throw new AdapterError('unsupported', 'this option is not available on the machine');
    if (status !== 'Standby') throw new AdapterError('invalid_state', status === 'Off' ? 'the machine is off: switch it on first' : 'settings can be changed only while the machine is idle');
    await client.callService('select', 'select_option', { entity_id: e.entity_id, option: cmd.value });
    return (await hub.waitFor(e.entity_id, (x) => x.state === cmd.value, confirmMs)) ? 'confirmed' : 'timeout';
  }
  if (cmd.type === 'washer_delay') {
    const e = w.delay;
    const { min, max } = (e?.attributes ?? {}) as { min?: number; max?: number };
    if (!e || typeof min !== 'number' || typeof max !== 'number') throw new AdapterError('unsupported', 'delayed start is not available');
    if (cmd.minutes < min || cmd.minutes > max) throw new AdapterError('invalid_state', `delay must be ${min}..${max} min`);
    if (status !== 'Standby') throw new AdapterError('invalid_state', 'delay can be set only while the machine is idle');
    await client.callService('number', 'set_value', { entity_id: e.entity_id, value: cmd.minutes });
    return (await hub.waitFor(e.entity_id, (x) => Number(x.state) === cmd.minutes, confirmMs)) ? 'confirmed' : 'timeout';
  }
  const button = w[cmd.action];
  if (!button) throw new AdapterError('unsupported', `${cmd.action} is not available on the machine`);
  if (cmd.action === 'start') {
    if (status !== 'Standby') throw new AdapterError('invalid_state', 'the machine must be idle to start');
    if (!noFault) throw new AdapterError('invalid_state', 'the machine reports a fault');
    if (!door.startsWith('Closed')) throw new AdapterError('invalid_state', 'the door must be closed');
  } else if (cmd.action === 'pause') {
    if (status !== 'Running') throw new AdapterError('invalid_state', 'only a running cycle can be paused');
  } else if (!ACTIVE.has(status)) throw new AdapterError('invalid_state', 'there is no active cycle to stop');
  await client.callService('button', 'press', { entity_id: button.entity_id });
  const ok = cmd.action === 'start' ? (s: string) => s === 'Running' || s === 'Delayed start' : cmd.action === 'pause' ? (s: string) => s === 'Paused' : (s: string) => !ACTIVE.has(s);
  return (await hub.waitFor(w.status!.entity_id, (x) => ok(x.state), Math.max(confirmMs, 20_000))) ? 'confirmed' : 'timeout';
}
