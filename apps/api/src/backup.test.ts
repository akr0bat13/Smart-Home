import { expect, it } from 'vitest';
import { buildApp } from './app.js';
import { LiveHub } from './live/hub.js';
import { decryptBackup, exportBackup, importBackup } from './backup.js';

const PW = 'correct horse battery staple';
const H = { origin: 'https://app.test', host: 'app.test' };

it('backup: encrypted export restores into an empty database, refuses a wrong passphrase and a non-empty database', async () => {
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  const a = await buildApp({ relaxLimits: true });
  await a.app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW }, headers: H });
  const [home] = await a.db.query<{ id: string }>('select id from homes limit 1');
  await a.db.query("insert into live_capabilities (home_id, capability, enabled) values ($1, 'irrigation.auto', true)", [home!.id]);
  await a.db.query("insert into irrigation_schedules (home_id, name, start_time, minutes, days, weather, enabled) values ($1, 'Утро', '07:00', 5, '{1,3}', true, false)", [home!.id]);

  const file = await exportBackup(a.db, 'a long enough passphrase');
  expect(file.toString()).not.toContain('o@example.com'); // encrypted, not just encoded
  expect(() => decryptBackup(file, 'another long passphrase')).toThrow();

  const b = await buildApp({ relaxLimits: true });
  const counts = await importBackup(b.db, decryptBackup(file, 'a long enough passphrase'));
  expect(counts).toMatchObject({ homes: 1, users: 1, memberships: 1, irrigation_schedules: 1, live_capabilities: 1 });
  expect((await b.db.query<{ name: string; days: number[] }>('select name, days from irrigation_schedules'))[0]).toEqual({ name: 'Утро', days: [1, 3] });
  expect((await b.db.query('select email from users'))[0]).toEqual({ email: 'o@example.com' });
  await expect(importBackup(b.db, decryptBackup(file, 'a long enough passphrase'))).rejects.toThrow(); // database is no longer empty
  await a.app.close(); await b.app.close();
  delete process.env.BOOTSTRAP_TOKEN;
}, 30000);

it('backup route: live owner downloads, others are refused, damaged file is rejected, last time is reported', async () => {
  process.env.BOOTSTRAP_TOKEN = 'bootstrap-token-for-tests';
  const a = await buildApp({ relaxLimits: true, hub: new LiveHub({ states: async () => [] } as never) });
  const call = (cookie: string | undefined, method: 'GET' | 'POST', url: string, payload?: object) => a.app.inject({ method, url, payload, headers: { ...H, ...(cookie ? { cookie } : {}) } });
  await call(undefined, 'POST', '/api/auth/setup', { setupToken: 'bootstrap-token-for-tests', email: 'o@example.com', name: 'O', password: PW });
  const login = async (email: string) => { const r = await call(undefined, 'POST', '/api/auth/login', { email, password: PW }); return `${r.cookies[0]!.name}=${r.cookies[0]!.value}`; };
  const owner = await login('o@example.com');
  const inv = await call(owner, 'POST', '/api/invitations', { email: 'v@example.com', name: 'V', role: 'viewer' });
  await call(undefined, 'POST', '/api/auth/accept-invite', { token: inv.json().token, password: PW });
  const viewer = await login('v@example.com');
  // an admin holds integrations.manage by default, yet the export stays owner-only on the server
  const adminInv = await call(owner, 'POST', '/api/invitations', { email: 'a@example.com', name: 'A', role: 'admin' });
  await call(undefined, 'POST', '/api/auth/accept-invite', { token: adminInv.json().token, password: PW });
  const admin = await login('a@example.com');
  expect((await call(admin, 'POST', '/api/admin/backup', { passphrase: 'a long enough passphrase' })).statusCode).toBe(403);
  expect((await call(admin, 'GET', '/api/admin/backup/last')).statusCode).toBe(403);

  expect((await call(undefined, 'POST', '/api/admin/backup', { passphrase: 'a long enough passphrase' })).statusCode).toBe(401);
  expect((await call(viewer, 'POST', '/api/admin/backup', { passphrase: 'a long enough passphrase' })).statusCode).toBe(403);
  expect((await call(owner, 'POST', '/api/admin/backup', { passphrase: 'short' })).statusCode).toBe(400);
  expect((await call(owner, 'GET', '/api/admin/backup/last')).json().at).toBeNull();

  // the real case that failed on Railway: the owner is in Live mode
  expect((await call(owner, 'POST', '/api/mode', { mode: 'live' })).statusCode).toBe(200);
  const r = await call(owner, 'POST', '/api/admin/backup', { passphrase: 'a long enough passphrase' });
  expect(r.statusCode).toBe(200);
  expect(r.headers['content-disposition']).toMatch(/smart-home-\d{8}-\d{4}\.shbak/);
  const data = decryptBackup(r.rawPayload, 'a long enough passphrase');
  expect(Object.keys(data)).toEqual(expect.arrayContaining(['users', 'memberships', 'home_location', 'irrigation_schedules', 'audit_log']));
  expect(() => decryptBackup(Buffer.from(r.rawPayload.subarray(0, 40)), 'a long enough passphrase')).toThrow(); // truncated
  expect(() => decryptBackup(Buffer.from('not a backup'), 'a long enough passphrase')).toThrow();
  expect((await call(owner, 'GET', '/api/admin/backup/last')).json().at).toMatch(/^20/);
  await a.app.close();
  delete process.env.BOOTSTRAP_TOKEN;
}, 30000);
