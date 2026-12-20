import type { Command, Device } from '@smart-home/shared';
import {
  AdapterError, type AdapterHealth, type CommandResult, type IntegrationAdapter,
} from '../adapters/types.js';

export interface HaEntity {
  entity_id: string; state: string; attributes: Record<string, unknown>; last_updated: string;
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
  states = () => this.get<HaEntity[]>('/api/states');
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
    return (await this.client.states()).filter((e) => e.entity_id.startsWith('climate.')).map((e) => mapClimate(e, this.clock()));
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
