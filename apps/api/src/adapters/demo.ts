import type { Command, Device } from '@smart-home/shared';
import { AdapterError, type CommandResult, type IntegrationAdapter } from './types.js';

/** Capability a device must declare before a command is accepted. */
const requires: Record<Command['type'], string> = {
  power: 'power', brightness: 'brightness', target_temp: 'target_temp', mode: 'mode', fan: 'fan',
  swing: 'swing', schedule: 'schedule', privacy: 'privacy', simulate_door: 'simulate',
  fridge_temp: 'fridge_temp', fridge_mode: 'fridge_mode', washer_start: 'program',
  washer_stop: 'program', zone_run: 'zones', zone_stop: 'zones', irrigation_schedule: 'zones',
};

const WASHER_MINUTES = { cotton: 90, quick: 30, wash_dry: 180 } as const;

type Zone = { id: string; name: string; remainingSec: number; runMinutes: number };
const zonesOf = (d: Device) => (d.state.zones as Zone[]) ?? [];

/** Pure command reducer: validates against capabilities and returns a state patch. */
export function applyDemoCommand(device: Device, cmd: Command): CommandResult {
  if (device.availability !== 'online') throw new AdapterError('not_connected', 'Device is not connected');
  if (!device.capabilities.includes(requires[cmd.type])) {
    throw new AdapterError('unsupported', `${cmd.type} is not supported by this device`);
  }
  switch (cmd.type) {
    case 'power': return { statePatch: { on: cmd.on }, event: { kind: 'device', key: cmd.on ? 'event.on' : 'event.off', params: { device: device.name } } };
    case 'brightness': return { statePatch: { brightness: cmd.value, on: true } };
    case 'target_temp': return { statePatch: { target: cmd.value } };
    case 'mode': return { statePatch: { mode: cmd.value } };
    case 'fan': return { statePatch: { fan: cmd.value } };
    case 'swing': return { statePatch: { swing: cmd.on } };
    case 'schedule': return { statePatch: { schedule: { enabled: cmd.enabled, on: cmd.on, off: cmd.off } } };
    case 'privacy': return { statePatch: { privacy: cmd.on }, event: { kind: 'security', key: cmd.on ? 'event.privacyOn' : 'event.privacyOff', params: { device: device.name } } };
    case 'simulate_door': return { statePatch: { open: cmd.open }, event: { kind: 'security', key: cmd.open ? 'event.doorOpen' : 'event.doorClosed', params: { device: device.name } } };
    case 'fridge_temp': return { statePatch: { fridgeTemp: cmd.fridge, freezerTemp: cmd.freezer } };
    case 'fridge_mode': return { statePatch: { mode: cmd.value } };
    case 'washer_start': {
      if (device.state.status === 'running') throw new AdapterError('invalid_state', 'Washer is already running');
      const total = WASHER_MINUTES[cmd.program];
      return { statePatch: { status: 'running', program: cmd.program, totalMin: total, remainingMin: total, progress: 0, stage: 'wash' }, event: { kind: 'appliance', key: 'event.washerStart', params: { device: device.name } } };
    }
    case 'washer_stop': return { statePatch: { status: 'idle', progress: 0, remainingMin: 0, stage: 'idle' } };
    case 'zone_run': {
      if (!zonesOf(device).some((z) => z.id === cmd.zoneId)) throw new AdapterError('invalid_state', 'Unknown zone');
      const zones = zonesOf(device).map((z) => (z.id === cmd.zoneId ? { ...z, runMinutes: cmd.minutes, remainingSec: cmd.minutes * 60 } : z));
      return { statePatch: { zones }, event: { kind: 'irrigation', key: 'event.zoneStart', params: { zone: zonesOf(device).find((z) => z.id === cmd.zoneId)?.name ?? '', min: cmd.minutes } } };
    }
    case 'zone_stop': {
      const zones = zonesOf(device).map((z) => (z.id === cmd.zoneId ? { ...z, remainingSec: 0 } : z));
      return { statePatch: { zones }, event: { kind: 'irrigation', key: 'event.zoneStop', params: { zone: zonesOf(device).find((z) => z.id === cmd.zoneId)?.name ?? '' } } };
    }
    case 'irrigation_schedule': return { statePatch: { schedule: { enabled: cmd.enabled, time: cmd.time, minutes: cmd.minutes } } };
  }
}

/** Fully working adapter backed by the in-memory demo home. Never contacts the outside world. */
export class DemoAdapter implements IntegrationAdapter {
  readonly id = 'demo' as const;
  readonly name = 'Demo';
  readonly connectionType = 'demo' as const;
  readonly rateLimit = null;
  constructor(private readonly getDevice: (id: string) => Device | undefined,
              private readonly listDevices: () => Device[]) {}

  authenticate = async () => {};
  refreshToken = async () => {};
  discoverDevices = async () => this.listDevices();
  getDeviceState = async (id: string) => this.require(id).state;
  refreshState = this.getDeviceState;
  executeCommand = async (device: Device, cmd: Command) => applyDemoCommand(device, cmd);
  healthCheck = async () => ({ ok: true, status: 'demo' as const });

  private require(id: string) {
    const d = this.getDevice(id);
    if (!d) throw new AdapterError('invalid_state', 'Unknown device');
    return d;
  }
}
