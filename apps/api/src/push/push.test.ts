import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { LiveHub } from '../live/hub.js';
import { securityPush, automationPush } from './events.js';
import { PushService, type Sender } from './service.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };
let ctx: Awaited<ReturnType<typeof buildApp>>;
let owner = '', viewer = '', home = '';
const sent: { token: string; title: string; body: string; data: Record<string, string>; channel: string }[] = [];
let verdict: 'ok' | 'invalid' = 'ok';
const sender: Sender = async (token, m) => { sent.push({ token, ...m }); return verdict; };
const call = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => ctx.app.inject({ method, url, payload, headers: { ...H, cookie } });
const login = async (email: string) => { const r = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: PW }, headers: H }); return `${r.cookies[0]!.name}=${r.cookies[0]!.value}`; };
const TOKEN = (n: string) => `fcm-token-${n}-${'x'.repeat(30)}`;
let push: PushService;

beforeAll(async () => {
  process.env.NODE_ENV = 'production'; process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true, hub: new LiveHub({ states: async () => [] } as never), pushSender: null });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  owner = await login('o@example.com'); await call(owner, 'POST', '/api/mode', { mode: 'live' });
  const inv = await call(owner, 'POST', '/api/invitations', { email: 'v@example.com', name: 'V', role: 'viewer' });
  await ctx.app.inject({ method: 'POST', url: '/api/auth/accept-invite', payload: { token: inv.json().token, password: PW }, headers: H });
  viewer = await login('v@example.com'); await call(viewer, 'POST', '/api/mode', { mode: 'live' });
  home = (await ctx.db.query<{ id: string }>('select id from homes'))[0]!.id;
  push = new PushService(ctx.db, sender);
});
afterAll(async () => { delete process.env.NODE_ENV; await ctx.app.close(); });

const alarm = (key: string) => securityPush({ id: 1, kind: 'alarm', deviceName: 'Окно спальни', mode: 'night', siren: 'auto_off', sensorKind: 'window', dedupe: key })!;

it('tokens: bound to the signed-in user and session; routes need a session; categories listed', async () => {
  expect((await ctx.app.inject({ method: 'POST', url: '/api/me/push/register', payload: { token: TOKEN('a') }, headers: H })).statusCode).toBe(401);
  expect((await call(owner, 'POST', '/api/me/push/register', { token: TOKEN('o') })).json()).toEqual({ ok: true });
  expect((await call(viewer, 'POST', '/api/me/push/register', { token: TOKEN('v') })).statusCode).toBe(200);
  expect((await call(owner, 'POST', '/api/me/push/register', { token: 'short' })).statusCode).toBe(400);
  const p = (await call(owner, 'GET', '/api/me/push')).json();
  expect(p.categories).toMatchObject({ security_alarm: true, automation_ok: false }); expect(p.hideOnLock).toBe(true);
});

it('security alarm: only people who may see security get it, once per event, details only when the lock-screen switch is off', async () => {
  sent.length = 0;
  await ctx.db.query("update memberships set role = role"); // no-op: roles come from the invitation
  await push.register((await ctx.db.query<{ id: string }>("select id from users where email = 'o@example.com'"))[0]!.id, (await ctx.db.query<{ id: string }>("select s.id from sessions s join users u on u.id = s.user_id where u.email = 'o@example.com' limit 1"))[0]!.id, TOKEN('o'));
  await push.register((await ctx.db.query<{ id: string }>("select id from users where email = 'v@example.com'"))[0]!.id, (await ctx.db.query<{ id: string }>("select s.id from sessions s join users u on u.id = s.user_id where u.email = 'v@example.com' limit 1"))[0]!.id, TOKEN('v'));
  await push.notify(home, alarm('k1'));
  expect(sent.map((s) => s.token)).toEqual([TOKEN('o')]); // the viewer has no security.view
  expect(sent[0]).toMatchObject({ title: 'Smart Home', body: 'Событие безопасности', channel: 'security', data: { link: '/security', category: 'security_alarm' } });
  await push.notify(home, alarm('k1')); // repeated event
  expect(sent).toHaveLength(1);
  expect((await call(owner, 'PUT', '/api/me/push', { categories: {}, hideOnLock: false })).statusCode).toBe(200);
  await push.notify(home, alarm('k2'));
  expect(sent[1]).toMatchObject({ title: 'Тревога — режим «Ночь»', body: 'Открыто окно «Окно спальни». Автосирена отключена.' });
});

it('switched-off categories, logout and dead tokens: nothing is sent; failed automation always carries a reason', async () => {
  sent.length = 0;
  const auto = (r: string, d?: string) => automationPush('Утренний полив', r, d, Date.parse('2026-12-23T02:00:00Z'));
  expect(auto('done').category).toBe('automation_ok');
  await push.notify(home, auto('done')); expect(sent).toHaveLength(0); // success notices are off by default
  expect(auto('skipped_recent_rain', '4.0 mm in 12 h').body).toBe('4.0 mm in 12 h');
  expect(auto('error').body).toBe('причина не определена'); // unknown reason is said as such
  const mine = () => sent.filter((x) => x.token === TOKEN('o')).length; // the viewer may see irrigation too and receives these as well
  await push.notify(home, auto('error')); expect(mine()).toBe(1);
  await call(owner, 'PUT', '/api/me/push', { categories: { automation_error: false }, hideOnLock: false });
  await push.notify(home, auto('skipped_device_offline', 'x')); expect(mine()).toBe(1);
  await call(owner, 'PUT', '/api/me/push', { categories: {}, hideOnLock: false });
  verdict = 'invalid';
  await push.notify(home, alarm('k3')); expect(mine()).toBe(2);
  verdict = 'ok';
  await push.notify(home, alarm('k4')); expect(mine()).toBe(2); // the dead token was revoked, never retried
  await push.register((await ctx.db.query<{ id: string }>("select id from users where email = 'o@example.com'"))[0]!.id, (await ctx.db.query<{ id: string }>("select s.id from sessions s join users u on u.id = s.user_id where u.email = 'o@example.com' limit 1"))[0]!.id, TOKEN('o2'));
  await ctx.db.query("update sessions set revoked_at = now() where user_id = (select id from users where email = 'o@example.com')"); // logout / revoked session
  await push.notify(home, alarm('k5')); expect(mine()).toBe(2);
});
