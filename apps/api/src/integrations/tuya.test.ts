import { describe, expect, it } from 'vitest';
import { TuyaAdapter, TuyaClient } from './tuya.js';

const cfg = { accessId: 'id-1', accessSecret: 'secret-xyz', baseUrl: 'https://openapi.example.test', uid: 'u1' };
const devices = [
  { id: 'v1', name: 'Garden valve', category: 'sfkzq', online: true, status: [{ code: 'switch_1', value: false }], update_time: 1766188800 },
  { id: 'v2', name: 'Old valve', category: 'sfkzq', online: false },
  { id: 'p1', name: 'Plug', category: 'cz', online: true },
];
function server() {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), headers: init.headers as Record<string, string> });
    const result = url.pathname.endsWith('/token') ? { access_token: 'tok', expire_time: 7200 } : devices;
    return new Response(JSON.stringify({ success: true, result }));
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('Tuya adapter (read-only phase)', () => {
  it('signs requests, reuses the token, maps only valve controllers and keeps offline ones without invented state', async () => {
    const s = server();
    const a = new TuyaAdapter(new TuyaClient(cfg, s.f), () => new Date('2026-12-20T00:00:00Z'));
    const found = await a.discoverDevices();
    await a.discoverDevices();
    expect(found.map((d) => d.id)).toEqual(['tuya:v1', 'tuya:v2']);
    expect(found[0]).toMatchObject({ deviceType: 'irrigation', availability: 'online', state: { switch_1: false } });
    expect(found[1]).toMatchObject({ availability: 'offline', state: {} });
    expect(s.calls.filter((c) => c.url.includes('/token'))).toHaveLength(1);
    expect(s.calls[0]!.headers.sign).toMatch(/^[0-9A-F]{64}$/);
    expect(s.calls[1]!.headers.access_token).toBe('tok');
    expect(JSON.stringify(s.calls)).not.toContain('secret-xyz');
  });
  it('refuses commands and maps API errors without leaking secrets', async () => {
    const bad = (async () => new Response(JSON.stringify({ success: false, code: 1004, msg: 'sign invalid secret-xyz' }))) as unknown as typeof fetch;
    const a = new TuyaAdapter(new TuyaClient(cfg, bad));
    await expect(a.executeCommand({} as never, { type: 'power', on: true })).rejects.toMatchObject({ code: 'unsupported' });
    const err = (await a.authenticate().catch((e) => e)) as Error;
    expect(err).toMatchObject({ code: 'auth_failed' });
    expect(err.message).not.toContain('secret-xyz');
    expect(await a.healthCheck()).toEqual({ ok: false, status: 'error' });
  });
});
