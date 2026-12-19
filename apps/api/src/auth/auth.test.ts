import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { AuthService } from './service.js';

type Ctx = Awaited<ReturnType<typeof buildApp>>;
let ctx: Ctx;
const BOOT = 'bootstrap-token-for-tests';
const PW = 'correct horse battery staple';
const headers = { origin: 'http://localhost', host: 'localhost' };

const post = (url: string, payload?: object, cookie?: string) =>
  ctx.app.inject({ method: 'POST', url, payload, headers: { ...headers, ...(cookie ? { cookie } : {}) } });
const loginCookie = async (email = 'owner@example.com', pw = PW) => {
  const r = await post('/api/auth/login', { email, password: pw });
  return { r, cookie: r.cookies[0] ? `${r.cookies[0].name}=${r.cookies[0].value}` : '' };
};

beforeAll(async () => {
  process.env.BOOTSTRAP_TOKEN = BOOT;
  ctx = await buildApp();
});
afterAll(() => ctx.app.close());

describe('authentication', () => {
  it('setup works once, only with the bootstrap token, and needs a strong password', async () => {
    expect((await post('/api/auth/setup', { setupToken: 'wrong', email: 'owner@example.com', name: 'Owner', password: PW })).statusCode).toBe(403);
    expect((await post('/api/auth/setup', { setupToken: BOOT, email: 'owner@example.com', name: 'Owner', password: 'short' })).statusCode).toBe(400);
    expect((await post('/api/auth/setup', { setupToken: BOOT, email: 'owner@example.com', name: 'Owner', password: PW })).statusCode).toBe(201);
    expect((await post('/api/auth/setup', { setupToken: BOOT, email: 'x@example.com', name: 'X', password: PW })).statusCode).toBe(403);
  });

  it('logs in with an httpOnly cookie, stores no raw token, and logs out', async () => {
    const { r, cookie } = await loginCookie();
    expect(r.statusCode).toBe(200);
    expect(r.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    const raw = r.cookies[0]!.value;
    const rows = await ctx.db.query('select token_hash from sessions');
    expect(JSON.stringify(rows)).not.toContain(raw);
    const me = await ctx.app.inject({ url: '/api/auth/session', headers: { cookie } });
    expect(me.json()).toMatchObject({ authenticated: true, user: { role: 'owner' } });
    await post('/api/auth/logout', undefined, cookie);
    expect((await ctx.app.inject({ url: '/api/auth/session', headers: { cookie } })).json().authenticated).toBe(false);
  });

  it('gives the same error for wrong password and unknown email', async () => {
    const a = await post('/api/auth/login', { email: 'owner@example.com', password: 'nope-nope-nope' });
    const b = await post('/api/auth/login', { email: 'ghost@example.com', password: 'nope-nope-nope' });
    expect(a.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
  });

  it('rejects state-changing requests from another origin', async () => {
    const { cookie } = await loginCookie();
    const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, origin: 'https://evil.example', host: 'localhost' } });
    expect(r.statusCode).toBe(403);
  });

  it('changing the password ends other sessions', async () => {
    const a = await loginCookie();
    const b = await loginCookie();
    const r = await post('/api/auth/password', { oldPassword: PW, newPassword: 'another long passphrase' }, a.cookie);
    expect(r.statusCode).toBe(200);
    expect((await ctx.app.inject({ url: '/api/auth/session', headers: { cookie: b.cookie } })).json().authenticated).toBe(false);
    expect((await ctx.app.inject({ url: '/api/auth/session', headers: { cookie: a.cookie } })).json().authenticated).toBe(true);
    expect((await loginCookie('owner@example.com', 'another long passphrase')).r.statusCode).toBe(200);
  });

  it('locks the account after repeated failures, even for the right password', async () => {
    const svc = new AuthService(ctx.db);
    for (let i = 0; i < 10; i++) await svc.login('owner@example.com', 'wrong-password-1').catch(() => {});
    await expect(svc.login('owner@example.com', 'another long passphrase')).rejects.toMatchObject({ code: 'locked' });
  });
});
