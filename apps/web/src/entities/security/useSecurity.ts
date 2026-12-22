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

export const eventText = (e: SecEvent, t: (k: string, p?: Record<string, string | number>) => string) =>
  t(`ev.${e.kind}`, { device: e.deviceName ?? '', actor: e.actor ?? '', mode: e.mode ? t(`sm.${e.mode}`) : '' });
