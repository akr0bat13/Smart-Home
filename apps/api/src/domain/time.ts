/** Home timezone is fixed to Asia/Bangkok (UTC+7, no DST). */
const OFFSET_MS = 7 * 3600_000;

export function bangkok(now: Date) {
  const local = new Date(now.getTime() + OFFSET_MS);
  const date = local.toISOString().slice(0, 10);
  const hhmm = local.toISOString().slice(11, 16);
  return { date, hhmm, hour: local.getUTCHours() + local.getUTCMinutes() / 60 };
}

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

/** Deterministic pseudo-random in [0,1) so demo charts are stable between requests. */
export function noise(seed: number) {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

export const daySeed = (date: string) => Math.floor(Date.parse(date) / 86400_000);
