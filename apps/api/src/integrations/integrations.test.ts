import { describe, expect, it } from 'vitest';
import { AdapterError } from '../adapters/types.js';
import { LifeSmartAdapter, UnverifiedLifeSmartApi, type LifeSmartApi } from './lifesmart.js';
import { Vault } from './vault.js';

const key = Buffer.alloc(32, 7).toString('base64');
const fake: LifeSmartApi = {
  listHubs: async () => [{ id: 'hub1', name: 'Hub' }],
  listDevices: async () => [
    { hubId: 'hub1', id: 'a', name: 'Switch', type: 'SL_SW_IF3', online: true, data: { L1: 1 } },
    { hubId: 'hub1', id: 'b', name: 'Door', type: 'SL_SC_G', online: false, data: {} },
    { hubId: 'hub1', id: 'c', name: 'Mystery', type: 'SL_XYZ', online: true, data: {} },
  ],
};

describe('vendor credential vault', () => {
  it('round-trips, never stores plaintext, and rejects tampering or the wrong key', () => {
    const v = new Vault(key);
    const blob = v.encrypt({ appToken: 'super-secret-token' });
    expect(blob).not.toContain('super-secret-token');
    expect(v.decrypt(blob)).toEqual({ appToken: 'super-secret-token' });
    expect(() => v.decrypt(blob.slice(0, -4) + 'AAAA')).toThrow();
    expect(() => new Vault(Buffer.alloc(32, 9).toString('base64')).decrypt(blob)).toThrow();
    expect(() => new Vault('short')).toThrow();
  });
});

describe('LifeSmart adapter (read-only phase)', () => {
  const adapter = new LifeSmartAdapter(fake, () => new Date('2026-12-19T00:00:00Z'));
  it('discovers devices, marks offline ones, flags unknown types, declares no controllable capabilities', async () => {
    const devices = await adapter.discoverDevices();
    expect(devices.map((d) => [d.deviceType, d.availability, d.stateAccuracy])).toEqual([
      ['light', 'online', 'confirmed'], ['door_sensor', 'offline', 'confirmed'], ['door_sensor', 'online', 'unknown'],
    ]);
    expect(devices.every((d) => d.capabilities.length === 0 && !d.isDemo)).toBe(true);
  });
  it('refuses every command', async () => {
    const [d] = await adapter.discoverDevices();
    await expect(adapter.executeCommand(d!, { type: 'power', on: true })).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('reports not connected while the transport is unverified, and surfaces API errors', async () => {
    expect(await new LifeSmartAdapter(new UnverifiedLifeSmartApi()).healthCheck()).toEqual({ ok: false, status: 'not_connected' });
    const broken: LifeSmartApi = { listHubs: async () => { throw new AdapterError('auth_failed', 'bad token'); }, listDevices: async () => [] };
    expect(await new LifeSmartAdapter(broken).healthCheck()).toEqual({ ok: false, status: 'error' });
    await expect(new LifeSmartAdapter(broken).discoverDevices()).rejects.toMatchObject({ code: 'auth_failed' });
  });
});
