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
  it('visitors do not see each other\'s changes, and reset only affects their own', async () => {
    const a = browser(), b = browser();
    await a('GET', '/api/snapshot');
    await b('GET', '/api/snapshot');
    await a('POST', '/api/devices/light-bedroom/commands', { type: 'power', on: true });
    expect(lightOn(await a('GET', '/api/snapshot'))).toBe(true);
    expect(lightOn(await b('GET', '/api/snapshot'))).toBe(false);
    await b('POST', '/api/demo/reset');
    expect(lightOn(await a('GET', '/api/snapshot'))).toBe(true);
  });

  it('a signed-in session has its own sandbox, separate from anonymous visitors and other sessions', async () => {
    const anon = browser(), s1 = browser(), s2 = browser();
    for (const s of [s1, s2]) await s('POST', '/api/auth/login', { email: 'owner@example.com', password: PW });
    await s1('POST', '/api/devices/light-bedroom/commands', { type: 'power', on: true });
    expect(lightOn(await s1('GET', '/api/snapshot'))).toBe(true);
    expect(lightOn(await s2('GET', '/api/snapshot'))).toBe(false);
    expect(lightOn(await anon('GET', '/api/snapshot'))).toBe(false);
  });

  it('demo cookie is not a login: no member or account data is reachable with it', async () => {
    const v = browser();
    await v('GET', '/api/snapshot');
    expect((await v('GET', '/api/members')).statusCode).toBe(401);
    expect((await v('GET', '/api/me/settings')).statusCode).toBe(401);
    expect((await v('POST', '/api/mode', { mode: 'live' })).statusCode).toBe(401);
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
