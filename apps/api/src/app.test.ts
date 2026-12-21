import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { HomeStore } from './store.js';

const post = (app: Awaited<ReturnType<typeof buildApp>>['app'], url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

describe('demo API', () => {
  it('refreshes all screens after a command and rejects bad input', async () => {
    const { app } = await buildApp();
    let r = await post(app, '/api/devices/ac-daikin-09/commands', { type: 'power', on: true });
    expect(r.statusCode).toBe(200);
    expect(r.json().devices.find((d: { id: string }) => d.id === 'ac-daikin-09').state.on).toBe(true);
    r = await post(app, '/api/devices/ac-tcl/commands', { type: 'target_temp', value: 99 });
    expect(r.statusCode).toBe(400);
  });

  it('never accepts commands for unsupported capabilities or unconnected devices', async () => {
    const { app } = await buildApp();
    expect((await post(app, '/api/devices/ac-daikin-09/commands', { type: 'swing', on: true })).statusCode).toBe(400);
    expect((await post(app, '/api/devices/ac-daikin-24/commands', { type: 'power', on: true })).statusCode).toBe(409);
  });

  it('keeps live mode unavailable (401 for visitors)', async () => {
    const { app } = await buildApp();
    expect((await post(app, '/api/mode', { mode: 'live' })).statusCode).toBe(401);
  });

  it('simulation: washer finishes, door automation turns ACs off', async () => {
    const store = new HomeStore();
    await store.command('washer', { type: 'washer_start', program: 'quick' });
    await store.command('door-front', { type: 'simulate_door', open: true });
    store.tick(5);
    expect(store.snapshot().devices.find((d) => d.id === 'ac-tcl')?.state.on).toBe(false);
    for (let i = 0; i < 30; i++) store.tick(5);
    expect(store.snapshot().devices.find((d) => d.id === 'washer')?.state.status).toBe('done');
    expect(store.snapshot().notifications.some((n) => n.key === 'event.washerDone')).toBe(true);
  });
});
