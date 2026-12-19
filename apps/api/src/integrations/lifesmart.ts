import type { Command, Device } from '@smart-home/shared';
import {
  AdapterError, type AdapterHealth, type CommandResult, type IntegrationAdapter,
} from '../adapters/types.js';

/** A device as the LifeSmart cloud reports it (fields we rely on; names must be verified against the official spec). */
export interface LifeSmartRawDevice {
  hubId: string; id: string; name: string; type: string; online: boolean; data: Record<string, unknown>;
}

/**
 * Transport to the LifeSmart Open Platform. The real implementation needs the official request-signing
 * specification and regional hosts (Thailand returns region "th", which community clients mishandle),
 * so it stays unimplemented until verified with Oleg's developer credentials.
 */
export interface LifeSmartApi {
  listHubs(): Promise<{ id: string; name: string }[]>;
  listDevices(hubId: string): Promise<LifeSmartRawDevice[]>;
}

export class UnverifiedLifeSmartApi implements LifeSmartApi {
  private fail(): never {
    throw new AdapterError('not_connected', 'LifeSmart transport is not verified yet');
  }
  listHubs = async () => this.fail();
  listDevices = async () => this.fail();
}

/** Provisional mapping from LifeSmart type prefixes; anything unknown is kept but flagged unsupported. */
export function mapDevice(raw: LifeSmartRawDevice, now: Date): Device {
  const t = raw.type;
  const base = {
    id: `lifesmart:${raw.hubId}:${raw.id}`, name: raw.name, manufacturer: 'LifeSmart', model: t, roomId: '',
    integrationId: 'lifesmart' as const, plannedIntegrationId: 'lifesmart' as const, isDemo: false,
    availability: raw.online ? ('online' as const) : ('offline' as const), lastSeen: now.toISOString(), connectionType: 'cloud' as const,
    stateAccuracy: 'confirmed' as const, state: raw.data,
  };
  // Read-only phase: no device declares a controllable capability.
  if (t.startsWith('SL_SW_') || t.startsWith('SL_OL_')) return { ...base, deviceType: 'light', capabilities: [] };
  if (t === 'SL_SC_G' || t === 'SL_SC_BG' || t === 'SL_DF_GG') return { ...base, deviceType: 'door_sensor', capabilities: [] };
  if (t.startsWith('SL_SPOT')) return { ...base, deviceType: 'ac', connectionType: 'infrared', stateAccuracy: 'assumed', capabilities: [] };
  return { ...base, deviceType: 'door_sensor', capabilities: [], stateAccuracy: 'unknown' };
}

/** Phase A: discovery and state reading only. Every command is refused until a device is explicitly approved. */
export class LifeSmartAdapter implements IntegrationAdapter {
  readonly id = 'lifesmart' as const;
  readonly name = 'LifeSmart';
  readonly connectionType = 'cloud' as const;
  readonly rateLimit = { requests: 60, perSeconds: 60 };

  constructor(private api: LifeSmartApi = new UnverifiedLifeSmartApi(), private clock = () => new Date()) {}

  authenticate = async () => { await this.api.listHubs(); };
  refreshToken = async () => {};

  async discoverDevices(): Promise<Device[]> {
    const hubs = await this.api.listHubs();
    const all = await Promise.all(hubs.map((h) => this.api.listDevices(h.id)));
    return all.flat().map((d) => mapDevice(d, this.clock()));
  }
  async getDeviceState(deviceId: string) {
    const d = (await this.discoverDevices()).find((x) => x.id === deviceId);
    if (!d) throw new AdapterError('invalid_state', 'Unknown device');
    return d.state;
  }
  refreshState = (id: string) => this.getDeviceState(id);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async executeCommand(_device: Device, _command: Command): Promise<CommandResult> {
    throw new AdapterError('unsupported', 'LifeSmart control is disabled: read-only phase');
  }

  async healthCheck(): Promise<AdapterHealth> {
    try { await this.api.listHubs(); return { ok: true, status: 'connected' }; }
    catch (e) { return { ok: false, status: e instanceof AdapterError && e.code === 'not_connected' ? 'not_connected' : 'error' }; }
  }
}
