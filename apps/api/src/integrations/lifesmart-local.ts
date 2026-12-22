import type { Device } from '@smart-home/shared';

/** One channel as the hub reports it locally. `val` 0 = open, 1 = closed on channel G of SL_SC_BG_V1 (confirmed by physical test 22.12). */
export interface LsChannel { val?: number; type?: number; rv?: number }
export interface LsRawDevice { id: string; name: string; cls: string; channels: Record<string, LsChannel> }
export interface LsEvent { at: string; id: string; channel: string; chg: LsChannel }

/** What we know about one door/window sensor. `open: null` = unknown (never reported or an unexpected value). */
export interface DoorSensor {
  id: string; name: string; open: boolean | null; volts: number | null;
  /** Last time ANY packet from this sensor arrived (also timestamp-only ones). */
  lastSeenAt: string | null; changedAt: string | null;
  /** State flips closer than FLAP_MS to the previous one: contact bounce or a real quick re-open. All of them are applied. */
  flaps: number;
  /** A resync found a different state than we had before the link dropped, so an event was missed. */
  missedChange: boolean;
}

export const FLAP_MS = 2000;
const isSensor = (d: LsRawDevice) => d.cls === 'SL_SC_BG_V1' || d.cls === 'SL_SC_BG';
const openOf = (val: number | undefined) => (val === 0 ? true : val === 1 ? false : null);
// Battery: only the hub's own voltage (rv). The library has no volts-to-percent formula for this model, so none is invented.
const voltsOf = (c?: LsChannel) => (typeof c?.rv === 'number' ? c.rv : null);

/** Full snapshot (first connect or reconnect). With `prev`, a changed state is flagged as missed instead of silently replaced. */
export function sensorsFromSnapshot(raw: LsRawDevice[], now: string, prev: DoorSensor[] = []): DoorSensor[] {
  const before = new Map(prev.map((s) => [s.id, s]));
  return raw.filter(isSensor).map((d) => {
    const open = openOf(d.channels.G?.val), old = before.get(d.id);
    return { id: d.id, name: d.name, open, volts: voltsOf(d.channels.V), lastSeenAt: now, changedAt: old && old.open !== open ? now : old?.changedAt ?? null,
      flaps: old?.flaps ?? 0, missedChange: !!old && old.open !== null && old.open !== open };
  });
}

/** Apply one push event. Timestamp-only events just prove the sensor spoke; a repeated state is not a change. */
export function applyEvent(sensors: DoorSensor[], e: LsEvent): DoorSensor[] {
  return sensors.map((s) => {
    if (s.id !== e.id) return s;
    const next = { ...s, lastSeenAt: e.at };
    if (e.channel === 'V' && voltsOf(e.chg) !== null) next.volts = voltsOf(e.chg);
    if (e.channel === 'G' && 'val' in e.chg) {
      const open = openOf(e.chg.val);
      if (open !== s.open) {
        if (s.changedAt && Date.parse(e.at) - Date.parse(s.changedAt) < FLAP_MS) next.flaps = s.flaps + 1;
        next.open = open; next.changedAt = e.at; next.missedChange = false;
      }
    }
    return next;
  });
}

/**
 * Sensors are silent while nothing happens, so silence is not a fault. Only the hub link decides trust:
 * link down -> offline; link up but the hub itself quiet for too long -> stale; otherwise confirmed. Never 'closed' by default.
 */
export function toDevice(s: DoorSensor, link: { online: boolean; lastContactAt: string | null }, now: string, staleMs = 10 * 60_000): Device {
  const stale = !link.lastContactAt || Date.parse(now) - Date.parse(link.lastContactAt) > staleMs;
  return {
    id: `lifesmart:local:${s.id}`, name: s.name.replace(/ Door\/Window Sensor$/, ''), manufacturer: 'LifeSmart', model: 'SL_SC_BG_V1', roomId: '',
    deviceType: 'door_sensor', integrationId: 'lifesmart', plannedIntegrationId: 'lifesmart', isDemo: false, capabilities: [],
    availability: link.online ? 'online' : 'offline', lastSeen: s.lastSeenAt ?? now, connectionType: 'local',
    // The UI labels the last known state itself when the link is down, so `open` stays in the state; accuracy tells how far to trust it.
    stateAccuracy: link.online && !stale && s.open !== null ? 'confirmed' : 'unknown',
    syncedAt: link.lastContactAt ?? undefined, stale: link.online && stale,
    state: { ...(s.open !== null && { open: s.open }), batteryVolts: s.volts, changedAt: s.changedAt, flaps: s.flaps, missedChange: s.missedChange },
  } as Device;
}

/** Switch channels / siren exactly as the hub reported them. Values only; nothing here is ever sent back to a device. */
export interface IoDevice { id: string; name: string; cls: 'SL_SW_CP3_V3' | 'SL_SW_MJ1_V1'; ch: Record<string, 0 | 1 | null> }
const CH_NAME = (n: string, c: string) => `${n} ${c}`;

/** Three read-only lights for the 3-gang switch (one per channel), one read-only siren. No capabilities, so no control is offered. */
export function ioToDevices(io: IoDevice, link: { online: boolean; lastContactAt: string | null }, now: string, staleMs = 10 * 60_000): Device[] {
  const stale = !link.lastContactAt || Date.parse(now) - Date.parse(link.lastContactAt) > staleMs;
  const common = { manufacturer: 'LifeSmart', model: io.cls, integrationId: 'lifesmart', plannedIntegrationId: 'lifesmart', isDemo: false, capabilities: [] as string[], roomId: '',
    availability: (link.online ? 'online' : 'offline') as Device['availability'], lastSeen: link.lastContactAt ?? now, connectionType: 'local' as const, syncedAt: link.lastContactAt ?? undefined, stale: link.online && stale };
  const acc = (v: 0 | 1 | null | undefined) => (link.online && !stale && (v === 0 || v === 1) ? 'confirmed' : 'unknown');
  if (io.cls === 'SL_SW_MJ1_V1') {
    const v = io.ch.P1;
    return [{ ...common, id: `lifesmart:local:${io.id}:P1`, name: io.name, deviceType: 'siren', stateAccuracy: acc(v), state: { ...(v === 0 || v === 1 ? { active: v === 1 } : {}), hubReported: true } } as Device];
  }
  return ['L1', 'L2', 'L3'].filter((c) => c in io.ch).map((c) => {
    const v = io.ch[c];
    return { ...common, id: `lifesmart:local:${io.id}:${c}`, name: CH_NAME(io.name, c), deviceType: 'light', stateAccuracy: acc(v), state: { ...(v === 0 || v === 1 ? { on: v === 1 } : {}), channel: c, readOnly: true } } as Device;
  });
}
