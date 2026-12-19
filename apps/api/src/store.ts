import type { Command, Device, HomeMode, I18nParams, Snapshot } from '@smart-home/shared';

/** Which devices the acting user may operate. System-initiated actions pass `everything`. */
export type DevicePredicate = (d: Device) => boolean;
export const everything: DevicePredicate = () => true;
import { DemoAdapter } from './adapters/demo.js';
import { AdapterRegistry } from './adapters/registry.js';
import { AdapterError } from './adapters/types.js';
import { computeEnergy, computeWeather } from './domain/energy.js';
import { createSeed, type HomeState } from './domain/seed.js';
import { bangkok } from './domain/time.js';

/** Demo washer runs 20x faster than real time so a full cycle is watchable. */
const WASHER_SPEEDUP = 20;
type Zone = { id: string; name: string; remainingSec: number; runMinutes: number };

export class HomeStore {
  private s: HomeState;
  private seq = 100;
  private readonly registry: AdapterRegistry;

  constructor(private readonly clock: () => Date = () => new Date()) {
    this.s = createSeed(clock());
    this.registry = new AdapterRegistry(new DemoAdapter((id) => this.device(id), () => this.s.devices));
  }

  deviceById = (id: string) => this.s.devices.find((d) => d.id === id);
  private device = (id: string) => this.s.devices.find((d) => d.id === id);
  private id = (p: string) => `${p}${++this.seq}`;

  private log(kind: string, key: string, params?: I18nParams, notify?: 'info' | 'warning') {
    const at = this.clock().toISOString();
    this.s.events.unshift({ id: this.id('e'), at, kind, key, params });
    this.s.events.length = Math.min(this.s.events.length, 80);
    if (notify) {
      this.s.notifications.unshift({ id: this.id('n'), kind, at, level: notify, key, params, read: false });
      this.s.notifications.length = Math.min(this.s.notifications.length, 40);
    }
  }

  /** Unfiltered state. Callers must pass it through filterSnapshot before it leaves the server. */
  snapshot(): Omit<Snapshot, 'access'> {
    const now = this.clock();
    return {
      appMode: 'demo', liveAvailable: false, serverTime: now.toISOString(),
      homeMode: this.s.homeMode, security: this.s.security, rooms: this.s.rooms, devices: this.s.devices,
      energy: computeEnergy(this.s.devices, now), weather: computeWeather(now),
      automations: this.s.automations, notifications: this.s.notifications, events: this.s.events,
      integrations: [
        ...this.registry.list().map((a) => ({
          id: a.id, name: a.name, connectionType: a.connectionType,
          status: a.id === 'demo' ? ('demo' as const) : ('not_connected' as const),
        })),
      ],
    };
  }

  reset() { this.s = createSeed(this.clock()); }

  async command(deviceId: string, cmd: Command) {
    const device = this.device(deviceId);
    if (!device) throw new AdapterError('invalid_state', 'Unknown device');
    const res = await this.registry.execute(device, cmd);
    device.state = { ...device.state, ...res.statePatch };
    device.lastSeen = this.clock().toISOString();
    if (res.event) this.log(res.event.kind, res.event.key, res.event.params);
  }

  /** Comfort modes only: they act on lights and ACs the caller may control and never touch security. */
  setHomeMode(mode: HomeMode, allow: DevicePredicate = everything) {
    this.s.homeMode = mode;
    if (mode !== 'home') this.turnOffLights(allow);
    if (mode === 'away') this.turnOffAcs(allow);
    this.log('mode', `event.mode.${mode}`);
  }

  private turnOffLights(allow: DevicePredicate) {
    this.s.devices.filter((d) => d.deviceType === 'light' && d.state.on && allow(d)).forEach((d) => (d.state = { ...d.state, on: false }));
  }
  private turnOffAcs(allow: DevicePredicate) {
    const acs = this.s.devices.filter((d) => d.deviceType === 'ac' && d.availability === 'online' && d.state.on && allow(d));
    acs.forEach((d) => (d.state = { ...d.state, on: false }));
    return acs.length;
  }

  quickAction(id: 'lights_off' | 'ac_off', allow: DevicePredicate = everything) {
    if (id === 'lights_off') { this.turnOffLights(allow); this.log('device', 'event.lightsOff'); }
    else { this.turnOffAcs(allow); this.log('device', 'event.acOff'); }
  }

  setArmed(armed: boolean) {
    this.s.security = { ...this.s.security, armed, siren: armed ? this.s.security.siren : false };
    this.log('security', armed ? 'event.armed' : 'event.disarmed', undefined, 'warning');
  }
  setSiren(on: boolean) {
    this.s.security = { ...this.s.security, siren: on };
    this.log('security', on ? 'event.sirenOn' : 'event.sirenOff', undefined, 'warning');
  }

  addRoom(name: string) { this.s.rooms.push({ id: this.id('r'), name }); }
  renameRoom(id: string, name: string) {
    const r = this.s.rooms.find((x) => x.id === id);
    if (!r) throw new AdapterError('invalid_state', 'Unknown room');
    r.name = name;
  }
  deleteRoom(id: string) {
    if (this.s.devices.some((d) => d.roomId === id)) throw new AdapterError('invalid_state', 'Room is not empty');
    this.s.rooms = this.s.rooms.filter((r) => r.id !== id);
  }
  moveDevice(id: string, roomId: string) {
    const d = this.device(id);
    if (!d || !this.s.rooms.some((r) => r.id === roomId)) throw new AdapterError('invalid_state', 'Unknown device or room');
    d.roomId = roomId;
  }

  setAutomationEnabled(id: string, enabled: boolean) {
    const a = this.s.automations.find((x) => x.id === id);
    if (!a) throw new AdapterError('invalid_state', 'Unknown automation');
    a.enabled = enabled;
  }
  automation(id: string) {
    const a = this.s.automations.find((x) => x.id === id);
    if (!a) throw new AdapterError('invalid_state', 'Unknown automation');
    return a;
  }
  runAutomation(id: string, allow: DevicePredicate = everything) {
    const a = this.automation(id);
    if (a.trigger !== 'trigger.manual') throw new AdapterError('unsupported', 'Only manual scenarios can be run');
    if (a.category === 'security') this.setArmed(true);
    else this.setHomeMode(id as HomeMode, allow);
    a.history.unshift({ at: this.clock().toISOString(), result: 'result.done' });
    a.history.length = Math.min(a.history.length, 10);
  }
  markNotificationsRead() { this.s.notifications.forEach((n) => (n.read = true)); }

  /** Advances the simulation. Called every few seconds. */
  tick(dtSec: number) {
    const now = this.clock();
    const { date, hhmm } = bangkok(now);
    const auto = (id: string) => this.s.automations.find((a) => a.id === id);
    const note = (id: string, result: string) => {
      const a = auto(id);
      if (a) { a.history.unshift({ at: now.toISOString(), result }); a.history.length = Math.min(a.history.length, 10); }
    };

    for (const d of this.s.devices) {
      if (d.deviceType === 'ac' && d.availability === 'online' && typeof d.state.roomTemp === 'number') {
        const goal = d.state.on && d.state.mode !== 'fan' ? (d.state.target as number) : 29.5;
        const diff = goal - d.state.roomTemp;
        d.state = { ...d.state, roomTemp: Math.round((d.state.roomTemp + Math.sign(diff) * Math.min(Math.abs(diff), 0.1)) * 10) / 10 };
      }
      if (d.deviceType === 'washer' && d.state.status === 'running') this.tickWasher(d, dtSec, auto('washerDone')?.enabled ?? false);
      if (d.deviceType === 'irrigation') this.tickIrrigation(d, dtSec);
    }

    const door = this.s.devices.find((d) => d.id === 'door-front');
    if (auto('doorAc')?.enabled && door?.state.open && this.turnOffAcs(everything) > 0) {
      this.log('automation', 'event.doorAc', undefined, 'info');
      note('doorAc', 'result.acOff');
    }

    const irrigation = this.device('irrigation');
    const sched = irrigation?.state.schedule as { enabled: boolean; time: string; minutes: number } | undefined;
    if (irrigation && sched?.enabled && auto('irrigation')?.enabled && sched.time === hhmm && this.s.irrigationRanOn !== date) {
      this.s.irrigationRanOn = date;
      // ponytail: zones run in parallel in the demo; sequential queue when real hardware needs it
      irrigation.state = { ...irrigation.state, zones: (irrigation.state.zones as Zone[]).map((z) => ({ ...z, runMinutes: sched.minutes, remainingSec: sched.minutes * 60 })) };
      this.log('irrigation', 'event.irrigationScheduled');
      note('irrigation', 'result.done');
    }

    const washer = this.device('washer');
    if (auto('solar')?.enabled && washer?.state.status === 'idle' && now.getTime() - this.s.solarHintAt > 3600_000
        && computeEnergy(this.s.devices, now).exportKw > 1.5) {
      this.s.solarHintAt = now.getTime();
      this.log('automation', 'event.solarSurplus', undefined, 'info');
      note('solar', 'result.notified');
    }
  }

  private tickWasher(d: Device, dtSec: number, notify: boolean) {
    const total = d.state.totalMin as number;
    const remaining = Math.max(0, (d.state.remainingMin as number) - (dtSec / 60) * WASHER_SPEEDUP);
    const progress = Math.round((1 - remaining / total) * 100);
    const dry = d.state.program === 'wash_dry';
    const cuts = dry ? [40, 55, 65] : [60, 85, 100];
    const stage = progress < cuts[0]! ? 'wash' : progress < cuts[1]! ? 'rinse' : progress < cuts[2]! ? 'spin' : 'dry';
    if (remaining === 0) {
      d.state = { ...d.state, status: 'done', stage: 'done', progress: 100, remainingMin: 0 };
      this.log('appliance', 'event.washerDone', { device: d.name }, notify ? 'info' : undefined);
    } else d.state = { ...d.state, remainingMin: remaining, progress, stage };
  }

  private tickIrrigation(d: Device, dtSec: number) {
    const zones = d.state.zones as Zone[];
    if (!zones.some((z) => z.remainingSec > 0)) return;
    const next = zones.map((z) => (z.remainingSec > 0 ? { ...z, remainingSec: Math.max(0, z.remainingSec - dtSec) } : z));
    d.state = { ...d.state, zones: next };
    next.forEach((z, i) => {
      if (z.remainingSec === 0 && zones[i]!.remainingSec > 0) this.log('irrigation', 'event.zoneDone', { zone: z.name }, 'info');
    });
  }
}
