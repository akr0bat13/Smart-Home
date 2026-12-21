import { expect, it } from 'vitest';
import { buildApp } from './app.js';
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
