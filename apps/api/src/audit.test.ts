import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { safeMeta } from './audit.js';

type Ctx = Awaited<ReturnType<typeof buildApp>>;
let ctx: Ctx;
let owner: string;
const PW = 'correct horse battery staple';
const H = { origin: 'http://localhost', host: 'localhost' };

const call = (cookie: string | undefined, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  ctx.app.inject({ method, url, payload, headers: { ...H, ...(cookie ? { cookie } : {}) } });
const login = async (email: string) => {
  const r = await call(undefined, 'POST', '/api/auth/login', { email, password: PW });
  return r.cookies[0] ? `${r.cookies[0].name}=${r.cookies[0].value}` : '';
};
/** The log is written after the response, so wait for it. */
async function log(filter = '') {
  for (let i = 0; i < 20; i++) {
    const r = (await call(owner, 'GET', `/api/audit?limit=100${filter}`)).json();
    if (Array.isArray(r) && r.length) return r as { action: string; result: string; target: string | null; user_name: string | null; meta: Record<string, unknown> }[];
    await new Promise((res) => setTimeout(res, 20));
  }
  return [];
}
const settle = () => new Promise((res) => setTimeout(res, 100));

beforeAll(async () => {
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true });
  await call(undefined, 'POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'owner@example.com', name: 'Owner', password: PW });
  owner = await login('owner@example.com');
});
afterAll(() => ctx.app.close());

describe('activity log', () => {
  it('records actions with user, target and result, and denied attempts', async () => {
    const inv = (await call(owner, 'POST', '/api/invitations', { email: 'g@example.com', name: 'Guest', role: 'guest', roomIds: ['bedroom'] })).json();
    await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.token, password: PW });
    const guest = await login('g@example.com');
    await call(owner, 'POST', '/api/devices/light-living/commands', { type: 'power', on: true });
    await call(guest, 'POST', '/api/security/disarm');
    await call(guest, 'POST', '/api/devices/cam-living/commands', { type: 'privacy', on: true });
    await settle();
    const rows = await log();
    expect(rows.find((r) => r.action === 'device.command' && r.target === 'light-living')).toMatchObject({ result: 'ok', user_name: 'Owner', meta: { type: 'power', on: true } });
    expect(rows.find((r) => r.action === 'security.disarm')).toMatchObject({ result: 'denied', user_name: 'Guest' });
    expect(rows.find((r) => r.action === 'device.command' && r.target === 'cam-living')).toMatchObject({ result: 'error' });
    expect(rows.some((r) => r.action === 'invite.create')).toBe(true);
    expect((await log('&result=denied')).every((r) => r.result === 'denied')).toBe(true);
  });

  it('logs failed sign-ins and never stores passwords or tokens', async () => {
    await call(undefined, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'wrong-password-x' });
    await call(owner, 'POST', '/api/auth/password', { oldPassword: PW, newPassword: 'a brand new long passphrase' });
    await settle();
    const rows = await log();
    expect(rows.find((r) => r.action === 'auth.login' && r.result === 'denied')).toMatchObject({ target: 'owner@example.com' });
    const dump = JSON.stringify(await ctx.db.query('select * from audit_log'));
    for (const secret of [PW, 'wrong-password-x', 'a brand new long passphrase', owner.split('=')[1]!]) expect(dump).not.toContain(secret);
  });

  it('only people with audit.view can read it', async () => {
    const inv = (await call(owner, 'POST', '/api/invitations', { email: 'f@example.com', name: 'Fam', role: 'family' })).json();
    await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.token, password: PW });
    const fam = await login('f@example.com');
    expect((await call(fam, 'GET', '/api/audit')).statusCode).toBe(403);
  });

  it('stores vendor credentials encrypted, never returns or logs them', async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
    const { app, db } = await buildApp({ relaxLimits: true });
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o2@example.com', name: 'O2', password: PW } });
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'o2@example.com', password: PW }, headers: H });
    const cookie = `${r.cookies[0]!.name}=${r.cookies[0]!.value}`;
    const put = await app.inject({ method: 'PUT', url: '/api/integrations/lifesmart/credentials', payload: { appKey: 'KEY-VALUE-1', appToken: 'TOKEN-VALUE-2' }, headers: { ...H, cookie } });
    expect(put.statusCode).toBe(200);
    const list = await app.inject({ url: '/api/integrations', headers: { cookie } });
    expect(list.json().items.find((i: { id: string }) => i.id === 'lifesmart')).toMatchObject({ status: 'not_connected', hasCredentials: true });
    expect(list.json().items.find((i: { id: string }) => i.id === 'tcl')).toMatchObject({ status: 'not_connected', hasCredentials: false });
    await settle();
    const dump = JSON.stringify(await db.query('select * from integrations')) + JSON.stringify(await db.query('select * from audit_log')) + list.body;
    expect(dump).not.toContain('KEY-VALUE-1');
    expect(dump).not.toContain('TOKEN-VALUE-2');
    await app.close();
    delete process.env.ENCRYPTION_KEY;
  });

  it('safeMeta keeps only allow-listed, non-sensitive keys', () => {
    expect(safeMeta({ type: 'power', password: 'x', token: 'y', secret: 'z', on: true, note: 'free text' })).toEqual({ type: 'power', on: true });
  });
});
