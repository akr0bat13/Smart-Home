import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Permission } from '@smart-home/shared';
import { z } from 'zod';
import { AuthError } from './auth/service.js';
import type { Db } from './db/index.js';
import { HttpError } from './routes.js';

type NeedUser = (req: FastifyRequest, p: Permission) => { homeId: string; role: string; userId: string };

/** Tables that are not worth carrying: login sessions are re-created by signing in again. */
const SKIP = new Set(['schema_migrations', 'sessions']);
const FORMAT = 'smart-home-backup-v1';

const tables = async (db: Db) => (await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name")).map((r) => r.table_name).filter((t) => !SKIP.has(t));
const key = (pass: string, salt: Buffer) => scryptSync(pass, salt, 32);

/** Every table as JSON, encrypted with a passphrase the owner types (AES-256-GCM, scrypt). The file holds password hashes and encrypted provider credentials, so it is only ever a secret file. */
export async function exportBackup(db: Db, passphrase: string): Promise<Buffer> {
  const data: Record<string, unknown[]> = {};
  for (const t of await tables(db)) data[t] = (await db.query<{ j: unknown[] }>(`select coalesce(json_agg(x), '[]'::json) as j from "${t}" x`))[0]!.j;
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ format: FORMAT, at: new Date().toISOString(), data }), 'utf8'), c.final()]);
  return Buffer.from(JSON.stringify({ format: FORMAT, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), body: body.toString('base64') }));
}

export function decryptBackup(file: Buffer, passphrase: string): Record<string, Record<string, unknown>[]> {
  try {
    const f = JSON.parse(file.toString('utf8')) as { format: string; salt: string; iv: string; tag: string; body: string };
    if (f.format !== FORMAT) throw new Error('format');
    const d = createDecipheriv('aes-256-gcm', key(passphrase, Buffer.from(f.salt, 'base64')), Buffer.from(f.iv, 'base64'));
    d.setAuthTag(Buffer.from(f.tag, 'base64'));
    return (JSON.parse(Buffer.concat([d.update(Buffer.from(f.body, 'base64')), d.final()]).toString('utf8')) as { data: Record<string, Record<string, unknown>[]> }).data;
  } catch { throw new HttpError(400, 'bad_backup_or_passphrase'); }
}

/** Only into an empty database (no users): rows go table by table; a table that hits a foreign key waits for the next round. */
export async function importBackup(db: Db, data: Record<string, Record<string, unknown>[]>) {
  if ((await db.query<{ n: number }>('select count(*)::int as n from users'))[0]!.n > 0) throw new HttpError(409, 'database_not_empty');
  const known = new Set(await tables(db));
  let todo = Object.keys(data).filter((t) => known.has(t) && data[t]!.length > 0);
  while (todo.length) {
    const left: string[] = [];
    for (const t of todo) {
      try { await db.query(`insert into "${t}" select * from json_populate_recordset(null::"${t}", $1::json)`, [JSON.stringify(data[t])]); } catch { left.push(t); }
    }
    if (left.length === todo.length) throw new HttpError(500, `restore_stuck:${left.join(',')}`);
    todo = left;
  }
  return Object.fromEntries(Object.entries(data).filter(([t]) => known.has(t)).map(([t, r]) => [t, r.length]));
}

const pass = z.string().min(12).max(200);
export function registerBackupRoutes(app: FastifyInstance, d: { db: Db; needUser: NeedUser }) {
  // Owner downloads an encrypted copy of the database. Nothing is stored on the server or sent anywhere else.
  app.post('/api/admin/backup', async (req, reply) => {
    const p = d.needUser(req, 'integrations.manage');
    if (p.role !== 'owner') throw new AuthError('forbidden', 'only the owner can export a backup');
    const { passphrase } = z.object({ passphrase: pass }).parse(req.body);
    const file = await exportBackup(d.db, passphrase);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    return reply.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename="smart-home-${stamp}.shbak"`).send(file);
  });
  // When the last successful export happened (from the activity log), so the owner knows how old the newest copy is.
  app.get('/api/admin/backup/last', async (req) => {
    const p = d.needUser(req, 'integrations.manage');
    if (p.role !== 'owner') throw new AuthError('forbidden', 'only the owner can export a backup');
    const [r] = await d.db.query<{ at: Date }>("select at from audit_log where home_id = $1 and action = 'backup.export' and result = 'ok' order by id desc limit 1", [p.homeId]);
    return { at: r ? new Date(r.at).toISOString() : null };
  });
  // Disaster recovery: same one-time BOOTSTRAP_TOKEN as first setup, and only while the database has no users.
  app.post('/api/admin/restore', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const b = z.object({ setupToken: z.string().min(1), passphrase: pass, file: z.string().min(10) }).parse(req.body);
    const t = Buffer.from(b.setupToken), s = Buffer.from(process.env.BOOTSTRAP_TOKEN ?? '');
    if (!s.length || t.length !== s.length || !timingSafeEqual(t, s)) throw new AuthError('setup_closed');
    return { restored: await importBackup(d.db, decryptBackup(Buffer.from(b.file, 'base64'), b.passphrase)) };
  });
}
