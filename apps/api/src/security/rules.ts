import type { Device } from '@smart-home/shared';
import { z } from 'zod';

export type SecMode = 'home' | 'away' | 'night';
export const ARMED: readonly SecMode[] = ['away', 'night'];
export const FRESH_MS = 60_000;           // an open event older than this is history, never an alarm
export const MAX_DELAY_S = 120;
/** Choices offered for a sounding; the longest one the relay's own timer is proven for is set by the owner after each physical test (stages 5 s, 15 s, 30 s). */
export const SIREN_CHOICES = [5, 10, 15, 30] as const;
export const sirenConfirmedS = () => Math.max(0, Number(process.env.SIREN_CONFIRMED_S ?? 5) || 0);
/** The automatic siren stays locked until the owner confirms the independent relay timer (test B: agent stopped, siren still ends by itself) and sets SIREN_AUTO_UNLOCKED=1 in Railway. */
export const autoSirenUnlocked = () => process.env.SIREN_AUTO_UNLOCKED === '1';
export const sirenAllowed = (sec: number) => (SIREN_CHOICES as readonly number[]).includes(sec) && sec <= sirenConfirmedS();

export const modeCfgSchema = z.object({
  sensors: z.array(z.string().min(1).max(100)).max(40).nullable(), // null = every door/window sensor
  exitDelay: z.number().int().min(0).max(MAX_DELAY_S), entryDelay: z.number().int().min(0).max(MAX_DELAY_S),
  notify: z.boolean(), sirenAuto: z.boolean(), sirenSeconds: z.number().int().refine((n) => (SIREN_CHOICES as readonly number[]).includes(n), 'unsupported duration'),
}).strict().refine((c) => !c.sirenAuto || (autoSirenUnlocked() && sirenAllowed(c.sirenSeconds)), { message: 'automatic siren is locked or the duration is not confirmed' });
export type ModeCfg = z.infer<typeof modeCfgSchema>;
export const DEFAULT_CFG: Record<'away' | 'night', ModeCfg> = {
  away: { sensors: null, exitDelay: 30, entryDelay: 30, notify: true, sirenAuto: false, sirenSeconds: 5 },
  night: { sensors: null, exitDelay: 0, entryDelay: 30, notify: true, sirenAuto: false, sirenSeconds: 5 },
};
export const configSchema = z.object({ away: modeCfgSchema, night: modeCfgSchema }).strict();
export type SecConfig = z.infer<typeof configSchema>;
export const cfgOf = (stored: Partial<SecConfig>, mode: 'away' | 'night'): ModeCfg => ({ ...DEFAULT_CFG[mode], ...(stored[mode] ?? {}) });

export const isDoor = (d: Device) => d.deviceType === 'door_sensor' && d.availability !== 'not_connected';
export const controlled = (cfg: ModeCfg, devices: Device[]) => devices.filter((d) => isDoor(d) && (cfg.sensors === null || cfg.sensors.includes(d.id)));

export type Problem = { id: string; name: string; reason: 'open' | 'offline' | 'stale' | 'unknown' };
/** What stops a clean arming. Nothing is dropped silently: every controlled sensor that is open or not trustworthy is listed. */
export function problemsOf(cfg: ModeCfg, devices: Device[], excluded: string[] = []): Problem[] {
  const out: Problem[] = [];
  for (const d of controlled(cfg, devices)) {
    // a temporarily excluded sensor is only exempt while it is open; if it becomes unavailable that is still reported
    const reason = d.availability !== 'online' ? 'offline' : d.stale ? 'stale' : typeof d.state.open !== 'boolean' ? 'unknown' : d.state.open && !excluded.includes(d.id) ? 'open' : null;
    if (reason) out.push({ id: d.id, name: d.name, reason });
  }
  return out;
}

export type SecState = 'disarmed' | 'arming' | 'armed' | 'entry_delay' | 'alarm' | 'limited' | 'agent_down';
export function stateOf(i: { mode: SecMode; armedAt: number; now: number; alarm: boolean; entryUntil: number | null; agentOnline: boolean; problems: Problem[] }): SecState {
  if (i.mode === 'home') return 'disarmed';
  if (i.alarm) return 'alarm';
  if (!i.agentOnline) return 'agent_down';
  if (i.entryUntil && i.entryUntil > i.now) return 'entry_delay';
  if (i.now < i.armedAt) return 'arming';
  return i.problems.length ? 'limited' : 'armed';
}

/** Should this sensor change start an alarm sequence? Only a fresh, real "opened" event of a controlled sensor after the exit delay. */
export function triggers(i: { mode: SecMode; cfg: ModeCfg | null; armedAt: number; now: number; id: string; open: boolean; at: string; source: 'event' | 'snapshot'; alarmActive: boolean; sequenceRunning?: boolean; excluded?: string[] }): 'start' | 'additional' | 'reconnect' | null {
  if (i.mode === 'home' || !i.cfg || !i.open || (i.cfg.sensors !== null && !i.cfg.sensors.includes(i.id)) || i.excluded?.includes(i.id)) return null;
  if (i.source === 'snapshot') return 'reconnect';            // found open after a reconnect: informative, not an intrusion
  if (i.now < i.armedAt || i.now - Date.parse(i.at) > FRESH_MS) return null; // the exit delay is a grace period; an old event is never an alarm
  return i.alarmActive || i.sequenceRunning ? 'additional' : 'start'; // later openings are journaled on their own, the incident stays one
}
export const unavailableOf = (ps: Problem[]) => ps.filter((p) => p.reason !== 'open');
