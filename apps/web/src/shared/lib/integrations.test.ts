import { describe, expect, it } from 'vitest';
import type { Device, IntegrationStatus, ProviderConnection } from '@smart-home/shared';
import { integrationView } from './integrations';

const dev = (planned: string) => ({ id: planned, isDemo: false, plannedIntegrationId: planned, integrationId: 'homeassistant' }) as unknown as Device;
const gw = (status: IntegrationStatus['status']) => ({ id: 'homeassistant', name: 'HA', status, connectionType: 'cloud', lastSyncAt: '2026-12-21T10:00:00Z' }) as IntegrationStatus;
const conn = (status: ProviderConnection['status'], extra: Partial<ProviderConnection> = {}) => ({ id: 'xiaomi', account: 'main', status, deviceCount: 0, lastSyncAt: null, error: null, hasCredentials: false, ...extra }) as ProviderConnection;

describe('integrationView', () => {
  it('relayed devices are "data" only while the gateway answers', () => {
    expect(integrationView('xiaomi', { devices: [dev('xiaomi')], gateway: gw('connected'), appStale: false }).state).toBe('data');
    expect(integrationView('xiaomi', { devices: [dev('xiaomi')], gateway: gw('error'), appStale: false }).state).toBe('offline');
    expect(integrationView('xiaomi', { devices: [dev('xiaomi')], gateway: gw('connected'), appStale: true }).state).toBe('stale');
  });
  it('gateway is connected without owning devices', () => {
    const v = integrationView('homeassistant', { devices: [dev('xiaomi')], gateway: gw('connected'), appStale: false });
    expect(v.state).toBe('connected'); expect(v.deviceCount).toBeNull(); expect(v.devices).toHaveLength(0);
  });
  it('auth error beats everything; nothing connected stays "none"; saved settings alone are not "connected"', () => {
    expect(integrationView('xiaomi', { devices: [dev('xiaomi')], gateway: gw('connected'), conn: conn('auth_required'), appStale: false }).state).toBe('auth');
    expect(integrationView('tcl', { devices: [], conn: conn('not_connected'), appStale: false }).state).toBe('none');
    expect(integrationView('tcl', { devices: [], conn: conn('connected', { hasCredentials: true }), appStale: false }).state).toBe('nodata');
    expect(integrationView('lifesmart', { devices: [], conn: conn('pending_approval'), appStale: false }).state).toBe('pending');
  });
});
