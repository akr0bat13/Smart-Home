import { useQuery } from '@tanstack/react-query';
import { api, type SecEvent } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';

/** Live security status, polled so every signed-in device shows the same mode within seconds. null when the user may not see it. */
export function useSecurity() {
  const { snapshot } = useHome();
  const on = snapshot?.appMode === 'live' && snapshot.access.permissions.includes('security.view');
  const q = useQuery({ queryKey: ['security'], queryFn: api.security, enabled: !!on, refetchInterval: 10_000, retry: false });
  return { status: on ? q.data ?? null : null, perms: snapshot?.access.permissions ?? [] };
}

type Tr = (k: string, p?: Record<string, string | number>) => string;
/** The reason first: which mode, what kind of sensor (door or window), which one. A generic "alarm" is never the whole message. */
export const eventText = (e: SecEvent, t: Tr) => {
  const p = { device: e.deviceName ?? '', actor: e.actor ?? '', mode: e.mode ? t(`sm.${e.mode}`) : '' };
  const k = e.deviceKind ?? 'unassigned';
  if (e.kind === 'siren_on' && e.reason === 'alarm') return t('ev.siren_on.alarm', p);
  if (e.kind === 'siren_failed') return t(`ev.siren.${e.siren ?? 'failed'}`, p);
  return ['alarm', 'entry_delay', 'additional_open', 'reconnect_open', 'sensor_rearmed', 'sensor_excluded'].includes(e.kind) ? t(`ev.${e.kind}.${k}`, p) : t(`ev.${e.kind}`, p);
};
/** What happened to the siren, in words; only for alarms. */
export const sirenLine = (e: SecEvent, t: Tr) => (e.kind === 'alarm' && e.siren ? t(`ev.siren.${e.siren === 'not_triggered' ? 'auto_off' : e.siren}`) : null);
export const sirenState = (siren: string | null, t: Tr) => (siren ? t(`ev.siren.${siren}`) : null);
