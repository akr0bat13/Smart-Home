import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export type Row = Record<string, unknown>;

export interface Db {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  /** Connection pool numbers (PostgreSQL only). */
  stats?(): { total: number; idle: number; waiting: number };
}

/** PostgreSQL when DATABASE_URL is set; otherwise an in-process PGlite (same engine) for local work and tests. */
export async function openDb(url = process.env.DATABASE_URL): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    return {
      query: async (sql, params) => (await pool.query(sql, params as unknown[])).rows,
      exec: async (sql) => void (await pool.query(sql)),
      close: () => pool.end(),
      stats: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
    };
  }
  const lite = new PGlite();
  await lite.waitReady;
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows as never,
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}

/** Applies each migrations/*.sql file once, in name order. */
export async function migrate(db: Db, dir: string) {
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).map((r) => r.name));
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    await db.exec('begin');
    try {
      await db.exec(readFileSync(path.join(dir, file), 'utf8'));
      await db.query('insert into schema_migrations (name) values ($1)', [file]);
      await db.exec('commit');
    } catch (e) {
      await db.exec('rollback');
      throw e;
    }
  }
}
