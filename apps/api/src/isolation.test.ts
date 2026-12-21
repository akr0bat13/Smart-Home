import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { DemoSandboxes } from './sandboxes.js';
import { HomeStore } from './store.js';

type Ctx = Awaited<ReturnType<typeof buildApp>>;
let ctx: Ctx;
const PW = 'correct horse battery staple';
const H = { origin: 'http://localhost', host: 'localhost' };

/** A browser: keeps cookies between calls. */
function browser() {
  const jar = new Map<string, string>();
  return async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const r = await ctx.app.inject({ method, url, payload, headers: { ...H, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    r.cookies.forEach((c) => (c.value ? jar.set(c.name, c.value) : jar.delete(c.name)));
    return r;
  };
}
const lightOn = (r: { json: () => { devices: { id: string; state: { on: boolean } }[] } }) => r.json().devices.find((d) => d.id === 'light-bedroom')?.state.on;

beforeAll(async () => {
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true });
  await browser()('POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'owner@example.com', name: 'Owner', password: PW });
});
afterAll(() => ctx.app.close());

describe('demo isolation', () => {
  const signedIn = async () => { const s = browser(); await s('POST', '/api/auth/login', { email: 'owner@example.com', password: PW }); return s; };

  it('each session has its own sandbox, and reset only affects its own', async () => {
    const s1 = await signedIn(), s2 = await signedIn();
    await s1('POST', '/api/devices/light-bedroom/commands', { type: 'power', on: true });
    expect(lightOn(await s1('GET', '/api/snapshot'))).toBe(true);
    expect(lightOn(await s2('GET', '/api/snapshot'))).toBe(false);
    await s2('POST', '/api/demo/reset');
    expect(lightOn(await s1('GET', '/api/snapshot'))).toBe(true);
  });

  it('anonymous callers get 401 on every protected route and no demo cookie', async () => {
    const v = browser();
    const routes: ['GET' | 'POST' | 'PUT', string][] = [
      ['GET', '/api/snapshot'], ['GET', '/api/stream'], ['GET', '/api/members'], ['GET', '/api/invitations'], ['GET', '/api/audit'],
      ['GET', '/api/integrations'], ['GET', '/api/me/settings'], ['GET', '/api/live/weather'], ['GET', '/api/live/irrigation/history'],
      ['GET', '/api/live/irrigation/consumption'], ['GET', '/api/live/capabilities'], ['GET', '/api/meta'], ['GET', '/api/admin/backup/last'],
      ['POST', '/api/mode'], ['POST', '/api/devices/light-bedroom/commands'], ['POST', '/api/security/siren'], ['POST', '/api/notifications/read'],
      ['PUT', '/api/me/settings'], ['GET', '/api/auth/sessions'],
    ];
    for (const [m, u] of routes) {
      const r = await v(m, u, m === 'GET' ? undefined : {});
      expect(r.statusCode, `${m} ${u}`).toBe(401);
      expect(r.cookies.length, `${m} ${u} sets a cookie`).toBe(0);
    }
    expect((await v('GET', '/api/health')).json()).toEqual({ status: 'ok' });
    expect((await (await signedIn()) ('GET', '/api/snapshot')).headers['cache-control']).toBe('no-store');
    expect((await v('GET', '/api/auth/session')).json()).toEqual({ authenticated: false, user: null });
  });

  it('a logged-out cookie is closed again', async () => {
    const s = await signedIn();
    expect((await s('GET', '/api/snapshot')).statusCode).toBe(200);
    await s('POST', '/api/auth/logout');
    expect((await s('GET', '/api/snapshot')).statusCode).toBe(401);
  });

  it('sandbox registry is bounded and forgets idle homes', () => {
    let t = 0;
    const reg = new DemoSandboxes(2, 1000, () => t, () => new HomeStore());
    reg.get('a'); t = 1; reg.get('b'); t = 2; reg.get('c');
    expect(reg.size).toBe(2);
    t = 5000; reg.tick(5);
    expect(reg.size).toBe(0);
  });
});

describe('user settings', () => {
  it('are stored per user in the database', async () => {
    const u = browser();
    await u('POST', '/api/auth/login', { email: 'owner@example.com', password: PW });
    expect((await u('GET', '/api/me/settings')).json()).toMatchObject({ lang: 'ru', theme: 'system' });
    await u('PUT', '/api/me/settings', { lang: 'en', theme: 'dark', notify: false, favorites: ['light-living'] });
    expect((await u('GET', '/api/me/settings')).json()).toMatchObject({ lang: 'en', theme: 'dark', favorites: ['light-living'] });
    expect((await u('PUT', '/api/me/settings', { lang: 'xx' })).statusCode).toBe(400);
  });
});
