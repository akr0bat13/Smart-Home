/** Washer command availability from the machine's real state. One function, used by the backend (to refuse) and the UI (to show). */
export type WasherReason = 'offline' | 'off' | 'running' | 'not_idle' | 'door' | 'fault' | 'unknown_state' | 'no_cycle' | 'unsupported' | 'owner_off' | 'no_right';
export interface WasherRule { show: boolean; ok: boolean; reason?: WasherReason }
export interface WasherInput {
  statusRaw?: string | null; door?: string | null; fault?: string | null;
  can?: { program: unknown; temperature: unknown; spin: unknown; drying: unknown; delayRange: unknown; start: boolean; pause: boolean; stop: boolean } | null;
}
export type WasherPhase = 'offline' | 'off' | 'standby' | 'running' | 'paused' | 'delayed' | 'done' | 'error' | 'unknown';

const PHASE: Record<string, WasherPhase> = { Standby: 'standby', Off: 'off', Running: 'running', Paused: 'paused', 'Delayed start': 'delayed', Completed: 'done', 'Clean Cavity Completed': 'done', 'Clean Pipe Completed': 'done' };

export function washerRules(s: WasherInput, online: boolean, enabled: (cap: string) => boolean = () => true, allowed: (perm: string) => boolean = () => true) {
  const phase: WasherPhase = !online ? 'offline' : s.fault && s.fault !== 'No Faults' ? 'error' : PHASE[s.statusRaw ?? ''] ?? 'unknown';
  const can = s.can;
  const rule = (supported: boolean, cap: string, perm: string, state: WasherReason | undefined): WasherRule => {
    if (!supported) return { show: false, ok: false, reason: 'unsupported' };
    const reason: WasherReason | undefined = !online ? 'offline' : !enabled(cap) ? 'owner_off' : !allowed(perm) ? 'no_right' : state;
    return { show: true, ok: !reason, ...(reason ? { reason } : {}) };
  };
  const idleReason: WasherReason | undefined = phase === 'standby' ? undefined : phase === 'off' ? 'off' : phase === 'running' || phase === 'paused' || phase === 'delayed' ? 'running' : phase === 'error' ? 'fault' : phase === 'done' ? 'not_idle' : 'unknown_state';
  const startReason: WasherReason | undefined = idleReason ?? (String(s.door ?? '').startsWith('Closed') ? undefined : 'door');
  const activeReason: WasherReason | undefined = phase === 'off' ? 'off' : phase === 'running' || phase === 'paused' || phase === 'delayed' ? undefined : phase === 'unknown' ? 'unknown_state' : 'no_cycle';
  return {
    phase,
    settings: rule(!!(can?.program || can?.temperature || can?.spin || can?.drying), 'washer.settings', 'washer.settings', idleReason),
    delay: rule(!!can?.delayRange, 'washer.delay', 'washer.delay', idleReason),
    start: rule(!!can?.start, 'washer.start', 'washer.start', startReason),
    pause: rule(!!can?.pause, 'washer.stop', 'washer.stop', phase === 'running' ? undefined : phase === 'off' ? 'off' : 'no_cycle'),
    stop: rule(!!can?.stop, 'washer.stop', 'washer.stop', activeReason),
  };
}
