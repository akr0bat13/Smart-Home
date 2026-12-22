import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canControlDevice, type Device } from '@smart-home/shared';
import { buildApp } from '../app.js';
import { HomeStore } from '../store.js';

type Ctx = Awaited<ReturnType<typeof buildApp>>;
let ctx: Ctx;
let owner: string;
const PW = 'correct horse battery staple';
const H = { origin: 'http://localhost', host: 'localhost' };
let n = 0;

const call = (cookie: string | undefined, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  ctx.app.inject({ method, url, payload, headers: { ...H, ...(cookie ? { cookie } : {}) } });
const login = async (email: string, pw = PW) => {
  const r = await call(undefined, 'POST', '/api/auth/login', { email, password: pw });
  return r.cookies[0] ? `${r.cookies[0].name}=${r.cookies[0].value}` : '';
};

/** Owner invites, invitee accepts and logs in. Returns their cookie and id. */
async function addUser(role: string, extra: object = {}, by = owner) {
  const email = `u${++n}@example.com`;
  const inv = await call(by, 'POST', '/api/invitations', { email, name: `User ${n}`, role, ...extra });
  expect(inv.statusCode, inv.body).toBe(200);
  expect((await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.json().token, password: PW })).statusCode).toBe(201);
  const cookie = await login(email);
  const id = (await call(owner, 'GET', '/api/members')).json().find((m: { email: string }) => m.email === email).id;
  return { email, cookie, id };
}
const snap = async (cookie: string) => (await call(cookie, 'GET', '/api/snapshot')).json();
const ids = (s: { devices: { id: string }[] }) => s.devices.map((d) => d.id);
const on = (s: { devices: { id: string; state: { on?: boolean } }[] }, id: string) => s.devices.find((d) => d.id === id)?.state.on;

beforeAll(async () => {
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  ctx = await buildApp({ relaxLimits: true });
  await call(undefined, 'POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'owner@example.com', name: 'Owner', password: PW });
  owner = await login('owner@example.com');
});
afterAll(() => ctx.app.close());

describe('roles and invitations', () => {
  it('has no public registration: unknown or reused invitation tokens fail', async () => {
    expect((await call(undefined, 'POST', '/api/auth/accept-invite', { token: 'x'.repeat(40), password: PW })).statusCode).toBe(400);
    const email = 'once@example.com';
    const inv = (await call(owner, 'POST', '/api/invitations', { email, name: 'Once', role: 'viewer' })).json();
    await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.token, password: PW });
    expect((await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.token, password: PW })).statusCode).toBe(400);
  });

  it('applies role defaults: family controls comfort, sees no cameras or security', async () => {
    const f = await addUser('family');
    const s = await snap(f.cookie);
    expect(ids(s)).toContain('light-living');
    expect(ids(s)).not.toContain('cam-living');
    expect(s.security).toBeNull();
    expect((await call(f.cookie, 'POST', '/api/devices/light-living/commands', { type: 'power', on: false })).statusCode).toBe(200);
    expect((await call(f.cookie, 'POST', '/api/devices/cam-living/commands', { type: 'privacy', on: true })).statusCode).toBe(404);
  });

  it('viewer can look but not control', async () => {
    const v = await addUser('viewer');
    expect(ids(await snap(v.cookie))).toContain('light-living');
    expect((await call(v.cookie, 'POST', '/api/devices/light-living/commands', { type: 'power', on: true })).statusCode).toBe(403);
  });

  it('honours individual grants and denies, applied immediately', async () => {
    const f = await addUser('family');
    expect(ids(await snap(f.cookie))).not.toContain('cam-living');
    await call(owner, 'PATCH', `/api/members/${f.id}`, { grants: ['cameras.view'] });
    expect(ids(await snap(f.cookie))).toContain('cam-living');
    await call(owner, 'PATCH', `/api/members/${f.id}`, { denies: ['lighting.control'] });
    expect((await call(f.cookie, 'POST', '/api/devices/light-living/commands', { type: 'power', on: false })).statusCode).toBe(403);
  });
});

describe('room and device scope', () => {
  it('guest sees only allowed rooms, plus explicitly allowed devices, minus denied ones', async () => {
    const g = await addUser('guest', { roomIds: ['bedroom'], deviceAllow: ['light-kitchen'] });
    const s = await snap(g.cookie);
    expect(ids(s).sort()).toEqual(['ac-daikin-09', 'light-bedroom', 'light-kitchen']);
    expect(s.rooms.map((r: { id: string }) => r.id).sort()).toEqual(['bedroom', 'kitchen']);
    expect((await call(g.cookie, 'POST', '/api/devices/light-living/commands', { type: 'power', on: false })).statusCode).toBe(404);
    await call(owner, 'PATCH', `/api/members/${g.id}`, { deviceDeny: ['light-bedroom'] });
    expect(ids(await snap(g.cookie))).not.toContain('light-bedroom');
  });

  it('guest needs at least one room', async () => {
    expect((await call(owner, 'POST', '/api/invitations', { email: 'g@example.com', name: 'G', role: 'guest' })).statusCode).toBe(403);
  });

  it('expired temporary access stops working', async () => {
    const g = await addUser('guest', { roomIds: ['bedroom'] });
    await ctx.db.query("update memberships set expires_at = now() - interval '1 minute' where user_id = $1", [g.id]);
    expect((await call(g.cookie, 'GET', '/api/auth/session')).json().authenticated).toBe(false);
    expect(await login(g.email)).toBe('');
  });
});

describe('security system is protected on the server', () => {
  it('guest cannot touch siren, arming, cameras or security data, even by direct API calls', async () => {
    const g = await addUser('guest', { roomIds: ['living', 'bedroom', 'garden'] });
    for (const [url, body] of [['/api/security/arm', undefined], ['/api/security/disarm', undefined], ['/api/security/siren', { on: false }]] as const) {
      expect((await call(g.cookie, 'POST', url, body)).statusCode, url).toBe(403);
    }
    expect((await call(g.cookie, 'POST', '/api/devices/cam-living/commands', { type: 'privacy', on: true })).statusCode).toBe(404);
    expect((await call(g.cookie, 'POST', '/api/devices/door-front/commands', { type: 'simulate_door', open: true })).statusCode).toBe(404);
    const s = await snap(g.cookie);
    expect(s.security).toBeNull();
    expect(ids(s)).not.toContain('cam-garden');
    expect(s.events.filter((e: { kind: string }) => e.kind === 'security')).toEqual([]);
  });

  it('admin has no security rights by default; owner can grant them individually', async () => {
    const a = await addUser('admin');
    expect((await call(a.cookie, 'POST', '/api/security/disarm')).statusCode).toBe(403);
    await call(owner, 'PATCH', `/api/members/${a.id}`, { grants: ['security.disarm'] });
    expect((await call(a.cookie, 'POST', '/api/security/disarm')).statusCode).toBe(200);
    expect((await call(a.cookie, 'POST', '/api/security/arm')).statusCode).toBe(403);
  });

  it('comfort scenarios and quick actions cannot reach security, and security scenarios need security rights', async () => {
    const f = await addUser('family');
    expect((await call(f.cookie, 'POST', '/api/automations/armAway/run')).statusCode).toBe(403);
    expect((await call(f.cookie, 'PATCH', '/api/automations/armAway', { enabled: false })).statusCode).toBe(403);
  });

  it('a lights-only user cannot switch off ACs through quick actions or modes', async () => {
    const f = await addUser('family', { denies: ['climate.control'] });
    expect(on(await snap(f.cookie), 'ac-tcl')).toBe(true); // seed: running
    expect((await call(f.cookie, 'POST', '/api/quick-actions/ac_off/run')).statusCode).toBe(403);
    await call(f.cookie, 'POST', '/api/home/mode', { mode: 'away' });
    const s = await snap(f.cookie);
    expect(on(s, 'ac-tcl')).toBe(true);
    expect(on(s, 'light-living')).toBe(false);
  });

  it('quick actions and modes only touch devices in the caller\'s rooms (domain level)', () => {
    const guest = { role: 'guest' as const, grants: [], denies: [], roomIds: ['bedroom'], deviceAllow: [], deviceDeny: [] };
    const store = new HomeStore();
    const allow = (d: Device) => canControlDevice(guest, d);
    store.snapshot().devices.filter((d) => d.deviceType === 'light').forEach((d) => (d.state = { ...d.state, on: true }));
    store.quickAction('lights_off', allow);
    const lights = store.snapshot().devices.filter((d) => d.deviceType === 'light');
    expect(lights.filter((d) => !d.state.on).map((d) => d.id)).toEqual(['light-bedroom']);
    store.setArmed(true);
    store.setHomeMode('away', allow);
    store.setHomeMode('night', allow);
    expect(store.snapshot().security?.armed).toBe(true); // comfort modes never change security
    expect(store.snapshot().devices.find((d) => d.id === 'ac-tcl')?.state.on).toBe(true);
  });
});

describe('device references in access lists are checked on the server', () => {
  const patch = (cookie: string, id: string, body: object) => call(cookie, 'PATCH', `/api/members/${id}`, body);
  it('unknown ids, repeats and allow/deny conflicts are refused, valid ids pass, invitations follow the same rules', async () => {
    const g = await addUser('guest', { roomIds: ['bedroom'] });
    expect((await patch(owner, g.id, { deviceAllow: ['no-such-device'] })).statusCode).toBe(403);
    expect((await patch(owner, g.id, { deviceDeny: ['no-such-device'] })).statusCode).toBe(403);
    expect((await patch(owner, g.id, { deviceAllow: ['light-kitchen', 'light-kitchen'] })).statusCode).toBe(403);
    expect((await patch(owner, g.id, { deviceAllow: ['light-kitchen'], deviceDeny: ['light-kitchen'] })).statusCode).toBe(403);
    expect((await call(owner, 'POST', '/api/invitations', { email: 'ghost@example.com', name: 'G', role: 'guest', roomIds: ['bedroom'], deviceAllow: ['ghost'] })).statusCode).toBe(403);
    expect((await patch(owner, g.id, { deviceAllow: ['light-kitchen'], deviceDeny: ['light-bedroom'] })).statusCode).toBe(200);
  });
  it('an actor cannot allow a device they cannot see; stored stale ids are never cleaned or widened', async () => {
    const a = await addUser('admin', { grants: ['users.view', 'users.manage'], roomIds: ['bedroom'] });
    const f = await addUser('family');
    expect((await patch(a.cookie, f.id, { deviceAllow: ['light-kitchen'] })).statusCode).toBe(403); // outside the admin's own rooms
    expect((await patch(a.cookie, f.id, { deviceAllow: ['light-bedroom'] })).statusCode).toBe(200);
    await ctx.db.query("update memberships set device_allow = array['removed-device','light-bedroom'] where user_id = $1", [f.id]);
    expect((await patch(owner, f.id, { role: 'viewer' })).statusCode).toBe(200); // untouched lists keep their stored value
    expect((await patch(owner, f.id, { deviceAllow: ['removed-device', 'light-bedroom'] })).statusCode).toBe(200); // same ids resent by the editor
    expect((await patch(owner, f.id, { deviceAllow: ['removed-device', 'light-bedroom', 'other-ghost'] })).statusCode).toBe(403);
    const m = (await call(owner, 'GET', '/api/members')).json().find((x: { id: string }) => x.id === f.id);
    expect(m.deviceAllow).toEqual(['removed-device', 'light-bedroom']);
  });
});

describe('account management cannot be abused', () => {
  it('nobody escalates: no self-edit, no granting what you lack, no equal or higher roles', async () => {
    const a = await addUser('admin', { grants: ['users.view', 'users.manage'] });
    expect((await call(a.cookie, 'PATCH', `/api/members/${a.id}`, { grants: ['security.disarm'] })).statusCode).toBe(403);
    const f = await addUser('family');
    expect((await call(a.cookie, 'PATCH', `/api/members/${f.id}`, { grants: ['security.disarm'] })).statusCode).toBe(403);
    expect((await call(a.cookie, 'PATCH', `/api/members/${f.id}`, { role: 'admin' })).statusCode).toBe(403);
    expect((await call(a.cookie, 'POST', '/api/invitations', { email: 'adm2@example.com', name: 'A2', role: 'admin' })).statusCode).toBe(403);
    expect((await call(a.cookie, 'PATCH', `/api/members/${f.id}`, { grants: ['users.manage'] })).statusCode).toBe(200);
    const owners = (await call(owner, 'GET', '/api/members')).json().filter((m: { role: string }) => m.role === 'owner');
    expect((await call(a.cookie, 'DELETE', `/api/members/${owners[0].id}`)).statusCode).toBe(403);
    expect((await call(a.cookie, 'POST', `/api/members/${owners[0].id}/reset-link`)).statusCode).toBe(403);
  });

  it('users without users.manage cannot list, invite or edit', async () => {
    const f = await addUser('family');
    expect((await call(f.cookie, 'GET', '/api/members')).statusCode).toBe(403);
    expect((await call(f.cookie, 'POST', '/api/invitations', { email: 'z@example.com', name: 'Z', role: 'viewer' })).statusCode).toBe(403);
    expect((await call(undefined, 'GET', '/api/members')).statusCode).toBe(401);
  });

  it('blocking or revoking ends sessions immediately; blocked users cannot log in', async () => {
    const f = await addUser('family');
    await call(owner, 'POST', `/api/members/${f.id}/block`);
    expect((await call(f.cookie, 'GET', '/api/auth/session')).json().authenticated).toBe(false);
    expect(await login(f.email)).toBe('');
    await call(owner, 'POST', `/api/members/${f.id}/unblock`);
    const again = await login(f.email);
    expect(again).not.toBe('');
    await call(owner, 'DELETE', `/api/members/${f.id}`);
    expect((await call(again, 'GET', '/api/auth/session')).json().authenticated).toBe(false);
    expect(await login(f.email)).toBe('');
  });

  it('recovery link resets the password once and ends old sessions', async () => {
    const f = await addUser('family');
    const link = (await call(owner, 'POST', `/api/members/${f.id}/reset-link`)).json();
    expect((await call(undefined, 'POST', '/api/auth/reset-password', { token: link.token, password: 'brand new passphrase' })).statusCode).toBe(200);
    expect((await call(f.cookie, 'GET', '/api/auth/session')).json().authenticated).toBe(false);
    expect(await login(f.email, 'brand new passphrase')).not.toBe('');
    expect((await call(undefined, 'POST', '/api/auth/reset-password', { token: link.token, password: 'yet another passphrase' })).statusCode).toBe(400);
  });
});

describe('demo and live separation', () => {
  it('live mode is refused for everyone until an integration exists', async () => {
    expect((await call(undefined, 'POST', '/api/mode', { mode: 'live' })).statusCode).toBe(401);
    expect((await call(owner, 'POST', '/api/mode', { mode: 'live' })).statusCode).toBe(403);
  });
});

describe('own access limits', () => {
  it('shows a member only their own expiry and device counts; anonymous gets 401', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const g = await addUser('guest', { accessExpiresAt: soon, roomIds: ['living'] });
    const me = (await call(g.cookie, 'GET', '/api/me/access')).json();
    expect(me.expiresAt).toBe(soon);
    expect(me.rooms).toEqual({ limited: true, count: 1 });
    expect(me.devices).toEqual({ allowed: 0, denied: 0 });
    expect(JSON.stringify(me)).not.toMatch(/light|ac-|cam-/); // no device ids or names
    expect((await call(owner, 'GET', '/api/me/access')).json()).toMatchObject({ expiresAt: null, rooms: { limited: false } });
    expect((await call(undefined, 'GET', '/api/me/access')).statusCode).toBe(401);
  });
});
