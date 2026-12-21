/** Litres used in the running cycle = counter now minus counter at the start. Anything not provable (no start reading, counter reset, bad values) is null, never 0. */
export function cycleLiters(total: number | null | undefined, start: number | null | undefined): number | null {
  if (typeof total !== 'number' || typeof start !== 'number' || !Number.isFinite(total) || !Number.isFinite(start) || total < start) return null;
  return Math.round((total - start) * 10) / 10;
}
/** "5 мин 35 с" from a start time; null while the start is unknown. */
export function elapsed(startedAt: number | null | undefined, now: number, ru: boolean): string | null {
  if (!startedAt || now < startedAt) return null;
  const s = Math.floor((now - startedAt) / 1000);
  const [m, r] = [Math.floor(s / 60), s % 60];
  return ru ? `${m} мин ${r} с` : `${m} min ${r} s`;
}
