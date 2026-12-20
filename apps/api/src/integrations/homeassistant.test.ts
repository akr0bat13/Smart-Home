import { describe, expect, it } from 'vitest';
import { AdapterError } from '../adapters/types.js';
import { HaClient, HomeAssistantAdapter } from './homeassistant.js';

const states = [
  { entity_id: 'climate.bedroom', state: 'cool', last_updated: '2026-12-20T00:00:00Z', attributes: { friendly_name: 'AC', temperature: 24, current_temperature: 27.5, fan_mode: 'auto' } },
  { entity_id: 'climate.old', state: 'unavailable', last_updated: '2026-12-19T00:00:00Z', attributes: {} },
  { entity_id: 'sensor.fridge_temp', state: '4', last_updated: '2026-12-20T00:00:00Z', attributes: {} },
];
const reply = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
const adapter = (f: typeof fetch) => new HomeAssistantAdapter(new HaClient('http://ha.internal:8123', 'secret-token', f), () => new Date('2026-12-20T00:00:00Z'));

describe('Home Assistant adapter (read-only phase)', () => {
  it('maps climate entities, marks unavailable ones offline with no invented state, skips other domains', async () => {
    const devices = await adapter(reply(200, states)).discoverDevices();
    expect(devices.map((d) => d.id)).toEqual(['homeassistant:climate.bedroom', 'homeassistant:climate.old']);
    expect(devices[0]).toMatchObject({ availability: 'online', stateAccuracy: 'confirmed', state: { mode: 'cool', target: 24, roomTemp: 27.5 } });
    expect(devices[1]).toMatchObject({ availability: 'offline', stateAccuracy: 'unknown', state: {} });
  });
  it('refuses every command and never leaks the token in errors', async () => {
    const a = adapter(reply(401));
    await expect(a.executeCommand({} as never, { type: 'power', on: true })).rejects.toMatchObject({ code: 'unsupported' });
    const err = await a.discoverDevices().catch((e) => e as AdapterError);
    expect(err).toMatchObject({ code: 'auth_failed' });
    expect(String((err as Error).message)).not.toContain('secret-token');
  });
  it('reports unreachable, rate-limited and server errors distinctly', async () => {
    const down = (async () => { throw new Error('ECONNREFUSED secret-token'); }) as typeof fetch;
    expect(await adapter(down).healthCheck()).toEqual({ ok: false, status: 'not_connected' });
    await expect(adapter(reply(429)).discoverDevices()).rejects.toMatchObject({ code: 'rate_limited' });
    expect(await adapter(reply(500)).healthCheck()).toEqual({ ok: false, status: 'error' });
    expect(await adapter(reply(200, { message: 'API running.' })).healthCheck()).toEqual({ ok: true, status: 'connected' });
  });
});
