import { z } from 'zod';
import type { Device } from '@smart-home/shared';
import { AdapterError } from '../adapters/types.js';
import { fridgeTargets } from '../integrations/homeassistant.js';
import type { Db } from '../db/index.js';
import type { LiveHub } from './hub.js';

/**
 * Explicit allowlist of real commands. There is no generic "call any HA service" path.
 * Each capability is OFF until the owner enables it in the app (table live_capabilities).
 * LIVE_COMMANDS_LOCK=1 in Railway is the emergency switch: it blocks every real command regardless of the table.
 * Not implemented on purpose: washer start / stop / pause, irrigation (waiting for separate approval).
 */
export const liveCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fridge_target'), zone: z.enum(['fridge', 'freezer']), value: z.number().int() }),
  z.object({ type: z.literal('fridge_mode'), value: z.enum(['Custom', 'Auto', 'Super Cool', 'Super Freeze']) }),
]);
export type LiveCommand = z.infer<typeof liveCommandSchema>;
export type CommandStatus = 'confirmed' | 'failed' | 'timeout';

/** Capabilities that exist in code; the owner can switch these on. Also the permission needed to use each. */
export const CAPABILITIES = ['fridge.temperature', 'fridge.mode'] as const;
export type Capability = (typeof CAPABILITIES)[number];
const CAP: Record<LiveCommand['type'], Capability> = { fridge_target: 'fridge.temperature', fridge_mode: 'fridge.mode' };
export const capabilityOf = (c: LiveCommand) => CAP[c.type];
export const globalLock = (env = process.env.LIVE_COMMANDS_LOCK) => env === '1' || env === 'true';

export async function enabledCapabilities(db: Db, homeId: string, lock = globalLock()): Promise<Capability[]> {
  if (lock) return [];
  const rows = await db.query<{ capability: Capability }>('select capability from live_capabilities where home_id = $1 and enabled', [homeId]);
  return rows.map((r) => r.capability).filter((c) => CAPABILITIES.includes(c));
}

const inFlight = new Set<string>();

/** Validates against the device's real limits, sends one HA service call, and reports confirmed only when the device state really changed. */
export async function runLiveCommand(hub: LiveHub, device: Device, cmd: LiveCommand, confirmMs = 10_000): Promise<CommandStatus> {
  const client = hub.haClient;
  if (!client) throw new AdapterError('not_connected', 'gateway not configured');
  if (device.deviceType !== 'fridge') throw new AdapterError('unsupported', 'command not supported by this device');
  if (device.availability !== 'online' || device.stale) throw new AdapterError('not_connected', 'device is offline');
  if (inFlight.has(device.id)) throw new AdapterError('rate_limited', 'a command for this device is already running');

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
