import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { AuthService } from './service.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
let ctx: Awaited<ReturnType<typeof buildApp>>;
let cookie = '';
let ownerId = '';
const call = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, payload?: object, ck = cookie) =>
  ctx.app.inject({ method, url, payload, headers: { ...H, ...(ck ? { cookie: ck } : {}) } });

beforeAll(async () => {
  process.env.NODE_ENV = 'production';
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true });
  await call('POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, '');
  const r = await call('POST', '/api/auth/login', { email: 'o@example.com', password: PW }, '');
  const c = r.cookies.find((x) => x.name === '__Host-sh_session')!;
  expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
  expect(c.domain).toBeUndefined();
  cookie = `${c.name}=${c.value}`;
  ownerId = (await call('GET', '/api/members')).json().find((m: { role: string }) => m.role === 'owner').id;
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

describe('hardening', () => {
  it('admin APIs answer 401 without a session', async () => {
    for (const [m, u] of [['GET', '/api/members'], ['GET', '/api/audit'], ['GET', '/api/integrations'], ['GET', '/api/invitations'], ['GET', '/api/me/settings']] as const)
      expect((await call(m, u, undefined, '')).statusCode, u).toBe(401);
  });

  it('bootstrap stays closed once an owner exists, even with the right token', async () => {
    const r = await call('POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'x@example.com', name: 'X', password: PW }, '');
    expect(r.statusCode).toBe(403);
  });

  it('the last owner cannot be blocked, removed or edited through the API', async () => {
    for (const [m, u] of [['POST', `/api/members/${ownerId}/block`], ['DELETE', `/api/members/${ownerId}`], ['PATCH', `/api/members/${ownerId}`]] as const)
      expect((await call(m, u, m === 'PATCH' ? { role: 'viewer' } : undefined)).statusCode, u).toBeGreaterThanOrEqual(400);
    expect((await call('GET', '/api/auth/session')).json().authenticated).toBe(true);
  });

  it('sessions expire after their lifetime', async () => {
    const later = new AuthService(ctx.db, () => new Date(Date.now() + 15 * 24 * 3600_000));
    const token = cookie.split('=')[1]!;
    expect(await later.authenticate(token)).toBeNull();
    expect(await new AuthService(ctx.db).authenticate(token)).not.toBeNull();
  });

  it('integrations list never fakes a connection: LifeSmart waits for approval, others are not connected', async () => {
    const items = (await call('GET', '/api/integrations')).json().items as { id: string; status: string }[];
    expect(items.find((i) => i.id === 'lifesmart')?.status).toBe('pending_approval');
    expect(items.filter((i) => i.id !== 'lifesmart').every((i) => i.status === 'not_connected')).toBe(true);
  });

  it('an invitation works once', async () => {
    const inv = (await call('POST', '/api/invitations', { name: 'G', email: 'g@example.com', role: 'viewer' })).json();
    const token = inv.token as string;
    expect((await call('POST', '/api/auth/accept-invite', { token, password: PW }, '')).statusCode).toBe(201);
    expect((await call('POST', '/api/auth/accept-invite', { token, password: PW }, '')).statusCode).toBe(400);
  });
});
