import { expect, it } from 'vitest';
import { fridgeRecorder } from './fridge-history.js';

it('fridge recorder: writes on change, at most every 5 min, never for stale or demo data', async () => {
  const rows: unknown[][] = []; let t = 3_600_000;
  const db = { query: async (_: string, p?: unknown[]) => { if (p) rows.push(p); return []; } } as never;
  const rec = fridgeRecorder(db, async () => 'h', () => t);
  const dev = (a: number, extra = {}) => [{ deviceType: 'fridge', state: { fridgeTemp: a, freezerTemp: -18 }, ...extra }];
  await rec(dev(10)); t += 60_000; await rec(dev(9)); // too soon
  t += 5 * 60_000; await rec(dev(9)); await rec(dev(8)); // 9 recorded (changed from 10), 8 too soon again
  t += 6 * 60_000; await rec(dev(8, { stale: true })); await rec(dev(8, { isDemo: true })); await rec(dev(8));
  expect(rows.map((r) => r[2])).toEqual([10, 9, 8]);
});
