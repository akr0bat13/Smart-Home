import type { Device, Snapshot } from '@smart-home/shared';

export type AcState = {
  on: boolean; target: number; roomTemp: number | null; mode: string; fan: string; swing: boolean;
  schedule: { enabled: boolean; on: string; off: string };
};
export type Zone = { id: string; name: string; remainingSec: number; runMinutes: number; open?: boolean | null };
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
    case 'irrigation': return (s.zones as Zone[]).some((z) => z.remainingSec > 0 || z.open === true);
    default: return false;
  }
}

/** Known vendor strings → i18n keys. Anything else is shown as unknown (with the raw code), never as a confirmed status. */
const KNOWN: Record<string, string> = {
  'off': 'st.off',
  'standby': 'st.standby',
  'paused': 'st.paused',
  'running': 'st.running',
  'delayed start': 'st.delayed',
  'completed': 'st.completed',
  'clean cavity completed': 'st.cavityDone',
  'clean pipe completed': 'st.pipeDone',
  'not run': 'st.notRun',
  'weighing': 'st.weighing',
  'soak': 'st.soak',
  'washing': 'st.washing',
  'rinse': 'st.rinse',
  'spinning': 'st.spinning',
  'drying': 'st.drying',
  'cooling after drying': 'st.cooling',
  'washing completed': 'st.washDone',
  'prewashing': 'st.prewash',
  'clothing care': 'st.care',
  'performing scheduled task': 'st.sched',
  'anti-crease soaking': 'st.anticrease',
  'waiting blow and shake': 'st.waitShake',
  'blowing and shaking': 'st.shaking',
  'no faults': 'st.noFaults',
  'open': 'st.doorOpen',
  'closed and can be opened': 'st.doorClosed',
  'closed and can not be opened': 'st.doorLocked',
  'unopenable and dry': 'st.lockDry',
  'unopenable and high water temperature': 'st.lockTemp',
  'unopenable and high water level': 'st.lockLevel',
  'unopenable and high speed level': 'st.lockSpeed',
  'custom': 'st.mCustom',
  'auto': 'st.mAuto',
  'super cool': 'st.mCool',
  'super freeze': 'st.mFreeze',
};
export const statusKey = (raw: unknown): string => KNOWN[String(raw ?? '').toLowerCase()] ?? 'st.unknown';
