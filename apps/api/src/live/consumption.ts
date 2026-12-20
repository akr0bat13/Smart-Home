export interface Reading { at: number; total: number }
export interface DayUse { day: string; liters: number; coveredFrom: number; complete: boolean }
export interface Consumption { days: DayUse[]; unattributed: { from: number; to: number; liters: number }[]; resets: number; firstAt: number | null; latest: Reading | null }

const BKK = 7 * 3_600_000; // Asia/Bangkok has no DST
export const bangkokDay = (ms: number) => new Date(ms + BKK).toISOString().slice(0, 10);
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`) - BKK;

/**
 * Water used per Bangkok day from counter readings. The counter is cumulative, so the difference of two readings is exact however far apart they are.
 * A difference inside one day belongs to that day. A positive difference across midnight cannot be split and is reported as unattributed.
 * A zero difference across midnight proves the days in between used nothing. A decrease (reset, battery change) is skipped, never counted.
 */
export function consumption(readings: Reading[]): Consumption {
  const r = [...readings].sort((a, b) => a.at - b.at);
  const days = new Map<string, DayUse>();
  const day = (d: string, from: number) => { const x = days.get(d) ?? { day: d, liters: 0, coveredFrom: from, complete: false }; x.coveredFrom = Math.min(x.coveredFrom, from); days.set(d, x); return x; };
  const unattributed: Consumption['unattributed'] = [];
  let resets = 0;
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!, b = r[i]!, diff = Math.round((b.total - a.total) * 1000) / 1000;
    if (diff < 0) { resets++; continue; }
    const da = bangkokDay(a.at), db = bangkokDay(b.at);
    if (da === db) { day(da, a.at).liters += diff; continue; }
    if (diff > 0) { unattributed.push({ from: a.at, to: b.at, liters: diff }); day(db, b.at); continue; }
    for (let t = dayStart(da) + 864e5; t <= dayStart(db); t += 864e5) { day(bangkokDay(t), t); }
  }
  const out = [...days.values()].sort((x, y) => x.day.localeCompare(y.day)).map((d) => ({ ...d, liters: Math.round(d.liters * 1000) / 1000, complete: d.coveredFrom <= dayStart(d.day) }));
  return { days: out, unattributed, resets, firstAt: r[0]?.at ?? null, latest: r.at(-1) ?? null };
}
