import type { Device, IntegrationStatus, ProviderConnection } from '@smart-home/shared';

export type IntgState = 'data' | 'connected' | 'offline' | 'stale' | 'auth' | 'error' | 'connecting' | 'pending' | 'none' | 'nodata';
export const ORDER = ['xiaomi', 'tuya', 'homeassistant', 'lifesmart', 'tcl', 'solarcloud'] as const;
export type IntgId = (typeof ORDER)[number];
export interface IntgView { id: IntgId; state: IntgState; devices: Device[]; deviceCount: number | null; lastSyncAt: string | null; error: string | null; configured: boolean }

type Input = { devices: Device[]; gateway?: IntegrationStatus; conn?: ProviderConnection; appStale: boolean };

/**
 * One honest status per ecosystem. Xiaomi and Tuya devices arrive through the Home Assistant gateway, so they are "data available"
 * only while the gateway answers; the gateway itself is "connected" and never owns the devices it relays.
 */
export function integrationView(id: IntgId, { devices, gateway, conn, appStale }: Input): IntgView {
  const own = id === 'homeassistant' ? [] : devices.filter((d) => !d.isDemo && (d.plannedIntegrationId === id || d.integrationId === id));
  const base = { id, devices: own, lastSyncAt: conn?.lastSyncAt ?? null, error: conn?.error ?? null, configured: !!conn?.hasCredentials };
  const view = (state: IntgState, over: Partial<IntgView> = {}): IntgView => ({ ...base, deviceCount: id === 'homeassistant' ? null : own.length || (conn?.deviceCount ?? null), state, ...over });
  if (conn?.status === 'auth_required') return view('auth');
  if (conn?.status === 'pending_approval' && own.length === 0) return view('pending');
  if (conn?.status === 'connecting') return view('connecting');
  if (id === 'homeassistant') {
    if (!gateway) return view(conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : 'none');
    const sync = { lastSyncAt: gateway.lastSyncAt ?? base.lastSyncAt };
    return view(gateway.status === 'error' ? 'offline' : appStale ? 'stale' : 'connected', sync);
  }
  if (own.length > 0) {
    if (gateway?.status === 'error' || conn?.status === 'error') return view('offline', { lastSyncAt: gateway?.lastSyncAt ?? base.lastSyncAt });
    return view(appStale ? 'stale' : 'data', { lastSyncAt: gateway?.lastSyncAt ?? base.lastSyncAt });
  }
  if (conn?.status === 'error') return view('error');
  return view(conn?.status === 'connected' ? 'nodata' : 'none');
}

export const TONE: Record<IntgState, 'good' | 'warn' | 'off' | 'neutral'> = {
  data: 'good', connected: 'good', offline: 'warn', stale: 'warn', auth: 'warn', error: 'warn', connecting: 'neutral', pending: 'off', none: 'off', nodata: 'off',
};
