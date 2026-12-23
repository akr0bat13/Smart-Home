import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';

const MIN_GAP_MS = 5 * 60_000, KEEP_H = 72;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Remembers the measured temperatures when they change, so a 24 h graph exists without any extra polling. */
export function fridgeRecorder(db: Db, homeId: () => Promise<string | null | undefined>, now = () => Date.now()) {
  let last = { at: 0, a: null as number | null, b: null as number | null }, pruned = 0;
  return async (devices: { deviceType?: string; isDemo?: boolean; stale?: boolean; state?: unknown }[]) => {
    const d = devices.find((x) => x.deviceType === 'fridge' && !x.isDemo && !x.stale);
    if (!d) return;
    const s = d.state as Record<string, unknown>, a = num(s.fridgeTemp), b = num(s.freezerTemp);
    if ((a === null && b === null) || (a === last.a && b === last.b) || now() - last.at < MIN_GAP_MS) return;
    const id = await homeId();
    if (!id) return;
    last = { at: now(), a, b };
    await db.query('insert into fridge_temps (home_id, at, fridge_c, freezer_c) values ($1,$2,$3,$4)', [id, new Date(now()).toISOString(), a, b]);
    if (now() - pruned > 3_600_000) { pruned = now(); await db.query(`delete from fridge_temps where at < now() - interval '${KEEP_H} hours'`); }
  };
}

export function registerFridgeHistory(app: FastifyInstance, d: { db: Db; needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string } }) {
  app.get('/api/live/fridge/history', async (req) => {
    const u = d.needUser(req, 'appliances.view');
    if (u.mode !== 'live') return { points: [] };
    const points = await d.db.query<{ at: string; fridge: number | null; freezer: number | null }>(`select at, fridge_c as fridge, freezer_c as freezer from fridge_temps where home_id = $1 and at > now() - interval '24 hours' order by at`, [u.homeId]);
    return { points };
  });
}
