import type { Device, Snapshot } from '@smart-home/shared';

export type AcState = {
  on: boolean; target: number; roomTemp: number | null; mode: string; fan: string; swing: boolean;
  schedule: { enabled: boolean; on: string; off: string };
};
export type Zone = { id: string; name: string; remainingSec: number; runMinutes: number };
export type IrrigationState = { schedule: { enabled: boolean; time: string; minutes: number }; zones: Zone[] };
export type WasherState = { status: 'idle' | 'running' | 'done'; program: string | null; stage: string; progress: number; remainingMin: number };
export type FridgeState = { fridgeTemp: number; freezerTemp: number; doorOpen: boolean; mode: string };

export const stateOf = <T,>(d: Device) => d.state as T;
export const ofType = (s: Snapshot, type: Device['deviceType']) => s.devices.filter((d) => d.deviceType === type);
export const can = (d: Device, capability: string) => d.capabilities.includes(capability);
export const isConnected = (d: Device) => d.availability === 'online';

/** Whether a device is "running" for dashboard counters. */
export function isActive(d: Device): boolean {
  if (!isConnected(d)) return false;
  const s = d.state;
  switch (d.deviceType) {
    case 'light': case 'ac': return Boolean(s.on);
    case 'washer': return s.status === 'running';
    case 'irrigation': return (s.zones as Zone[]).some((z) => z.remainingSec > 0);
    default: return false;
  }
}
