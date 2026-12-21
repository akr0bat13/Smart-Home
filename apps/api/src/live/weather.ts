import type { Db } from '../db/index.js';

export interface Hour { datetime: string; precipitation?: number | null; precipitation_probability?: number | null; temperature?: number | null; condition?: string }
export interface WeatherNow {
  available: boolean; updatedAt?: string; forecastAt?: string | null;
  /** Why nothing is shown: no_location (owner has not set the house yet) or unavailable (provider unreachable and no earlier answer). */
  reason?: 'no_location' | 'unavailable';
  /** Always "model": these are forecast-model values for the coordinates, not measurements taken at the house. */
  source?: 'open-meteo-model';
  location?: { name: string; latitude: number; longitude: number; timezone: string; source: string };
  current?: {
    condition: string; temperature: unknown; humidity: unknown; windSpeed: unknown; unit: string; windUnit: string;
    /** Model precipitation (mm) summed over the preceding `intervalSec`; null when the provider did not say. Not a rain gauge. */
    precipitation?: number | null; intervalSec?: number | null; observedAt?: string | null;
  };
  /** From the current hour onward. */
  hourly: Hour[]; daily: unknown[];
  /** Completed hours of the last 72 h as the model now reports them. */
  past?: Hour[];
}

export type Location = { name: string; latitude: number; longitude: number; timezone: string; source: string };

const TTL_MS = 15 * 60_000;      // one provider call per home per 15 min, whoever and however many screens ask (Open-Meteo's own current data step is 15 min)
const RETRY_MS = 2 * 60_000;     // after a failure, do not ask again sooner than this
const HA_DEFAULT = { lat: 32.87336, lon: -117.22743 }; // the placeholder Home Assistant ships with: never a real house here

export const validTimezone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

export async function getLocation(db: Db, homeId: string): Promise<Location | null> {
  const [r] = await db.query<{ name: string; latitude: string; longitude: string; timezone: string; source: string }>('select name, latitude::text, longitude::text, timezone, source from home_location where home_id = $1', [homeId]);
  return r ? { name: r.name, latitude: Number(r.latitude), longitude: Number(r.longitude), timezone: r.timezone, source: r.source } : null;
}
export async function saveLocation(db: Db, homeId: string, l: Location, userId: string | null) {
  await db.query(`insert into home_location (home_id, name, latitude, longitude, timezone, source, updated_by) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (home_id) do update set name=excluded.name, latitude=excluded.latitude, longitude=excluded.longitude, timezone=excluded.timezone, source=excluded.source, updated_by=excluded.updated_by, updated_at=now()`,
  [homeId, l.name, l.latitude, l.longitude, l.timezone, l.source, userId]);
}

/** WMO weather code to the condition names the screens already know (the same ones Home Assistant used). */
export function condition(code: number | null | undefined, day = true): string {
  if (code == null) return 'exceptional';
  if (code <= 1) return day ? 'sunny' : 'clear-night';
  if (code === 2) return 'partlycloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code === 66 || code === 67) return 'snowy-rainy';
  if (code === 65 || code === 82) return 'pouring';
  if ([51, 53, 55, 56, 57, 61, 63, 80, 81].includes(code)) return 'rainy';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snowy';
  if (code >= 95) return 'lightning-rainy';
  return 'exceptional';
}

type Series = (number | null)[];
type Om = {
  hourly_units?: Record<string, string>; current_units?: Record<string, string>;
  current?: { time?: number; interval?: number; temperature_2m?: number; relative_humidity_2m?: number; wind_speed_10m?: number; weather_code?: number; is_day?: number; precipitation?: number };
  hourly?: { time: number[]; precipitation: Series; precipitation_probability: Series; temperature_2m: Series; weather_code: Series; is_day: Series };
  daily?: { time: number[]; weather_code: Series; temperature_2m_max: Series; temperature_2m_min: Series; precipitation_sum: Series; precipitation_probability_max: Series };
};

/** Open-Meteo forecast API (https://open-meteo.com/en/docs): free, no key, personal home automation counts as non-commercial (CC-BY 4.0 data). */
export async function fetchModel(l: Pick<Location, 'latitude' | 'longitude' | 'timezone'>, doFetch: typeof fetch, now: number): Promise<{ current: NonNullable<WeatherNow['current']>; hourly: Hour[]; past: Hour[]; daily: unknown[] }> {
  const q = new URLSearchParams({
    latitude: String(l.latitude), longitude: String(l.longitude), timezone: l.timezone, timeformat: 'unixtime',
    temperature_unit: 'celsius', wind_speed_unit: 'kmh', precipitation_unit: 'mm',
    current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day,precipitation',
    hourly: 'precipitation,precipitation_probability,temperature_2m,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max',
    past_hours: '72', forecast_hours: '48', forecast_days: '5',
  });
  const res = await doFetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`open-meteo ${res.status}`);
  const o = (await res.json()) as Om;
  if (!o.hourly?.time?.length || !o.current) throw new Error('open-meteo: empty answer');
  // Units are requested explicitly; if the answer disagrees, refuse it rather than compare mm with inches.
  if (o.hourly_units?.precipitation !== 'mm' || o.hourly_units?.temperature_2m !== '°C') throw new Error('open-meteo: unexpected units');
  const h = o.hourly;
  // Open-Meteo stamps precipitation with the END of the hour it summarises; we store the START, so a slot means [start, start+1h).
  const slots: Hour[] = h.time.map((t, i) => ({
    datetime: new Date(t * 1000 - 3_600_000).toISOString(),
    precipitation: h.precipitation[i] ?? null, precipitation_probability: h.precipitation_probability[i] ?? null,
    temperature: h.temperature_2m[i] ?? null, condition: condition(h.weather_code[i], h.is_day[i] !== 0),
  }));
  const done = (s: Hour) => Date.parse(s.datetime) + 3_600_000 <= now;
  const d = o.daily;
  const c = o.current;
  return {
    current: { condition: condition(c.weather_code, c.is_day !== 0), temperature: c.temperature_2m ?? null, humidity: c.relative_humidity_2m ?? null, windSpeed: c.wind_speed_10m ?? null, unit: '°C', windUnit: 'km/h',
      // Only trusted with the unit we asked for and a known interval; otherwise shown as unknown, never guessed.
      precipitation: o.current_units?.precipitation === 'mm' && typeof c.precipitation === 'number' ? c.precipitation : null,
      intervalSec: typeof c.interval === 'number' ? c.interval : null, observedAt: typeof c.time === 'number' ? new Date(c.time * 1000).toISOString() : null },
    hourly: slots.filter((s) => !done(s)).slice(0, 48), past: slots.filter(done),
    daily: d ? d.time.map((t, i) => ({ datetime: new Date(t * 1000).toISOString(), temperature: d.temperature_2m_max[i], templow: d.temperature_2m_min[i], precipitation: d.precipitation_sum[i], precipitation_probability: d.precipitation_probability_max[i], condition: condition(d.weather_code[i]) })) : [],
  };
}

type HaConfig = { latitude?: number; longitude?: number; time_zone?: string; location_name?: string };
export type WeatherDeps = { fetch?: typeof fetch; haConfig?: () => Promise<HaConfig | null>; now?: () => number };

/**
 * Weather for a home: Open-Meteo called directly, one request per home per 15 minutes, results shared by every caller.
 * If the owner has not set the house yet, the coordinates are copied once from Home Assistant (unless they are its factory placeholder).
 * A failed refresh keeps the last good answer with its old timestamp, so the scheduler's freshness check treats it as stale.
 */
export function weatherSource(db: Db, deps: WeatherDeps = {}) {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  type Entry = { key: string; at: number; data: Awaited<ReturnType<typeof fetchModel>> | null; retryAt: number; inflight: Promise<void> | null };
  const cache = new Map<string, Entry>();

  const resolve = async (homeId: string): Promise<Location | null> => {
    const own = await getLocation(db, homeId);
    if (own) return own;
    const c = await deps.haConfig?.().catch(() => null);
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) || !c.time_zone || !validTimezone(c.time_zone)) return null;
    if (Math.abs(c.latitude! - HA_DEFAULT.lat) < 0.01 && Math.abs(c.longitude! - HA_DEFAULT.lon) < 0.01) return null;
    const l: Location = { name: c.location_name || 'Home', latitude: c.latitude!, longitude: c.longitude!, timezone: c.time_zone, source: 'home_assistant' };
    await saveLocation(db, homeId, l, null);
    return l;
  };

  /** `maxAgeMs` lets a caller that needs fresher data (rain watch during a cycle) shorten the shared cache window; it never adds per-user requests. */
  return async (homeId: string, maxAgeMs = TTL_MS): Promise<WeatherNow> => {
    const loc = await resolve(homeId);
    if (!loc) return { available: false, reason: 'no_location', hourly: [], daily: [] };
    const key = `${loc.latitude},${loc.longitude},${loc.timezone}`;
    let e = cache.get(homeId);
    if (!e || e.key !== key) { e = { key, at: 0, data: null, retryAt: 0, inflight: null }; cache.set(homeId, e); }
    const t = now();
    if (!e.inflight && t - e.at > maxAgeMs && t >= e.retryAt) {
      const entry = e;
      entry.inflight = fetchModel(loc, doFetch, t)
        .then((data) => { entry.data = data; entry.at = t; })
        .catch(() => { entry.retryAt = t + RETRY_MS; })
        .finally(() => { entry.inflight = null; });
    }
    await e.inflight;
    if (!e.data) return { available: false, reason: 'unavailable', location: loc, hourly: [], daily: [] };
    return { available: true, source: 'open-meteo-model', location: loc, updatedAt: new Date(e.at).toISOString(), forecastAt: new Date(e.at).toISOString(), ...e.data };
  };
}

/** One-off request for the "check" button: does the provider answer for these coordinates, and how complete is it. */
export async function checkLocation(l: Pick<Location, 'latitude' | 'longitude' | 'timezone'>, doFetch: typeof fetch = fetch, now = Date.now()) {
  try {
    const d = await fetchModel(l, doFetch, now);
    return { ok: true as const, hours: d.hourly.length, pastHours: d.past.length, temperature: d.current.temperature };
  } catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : 'failed' }; }
}

/** Remembers what the model said for each hour, so "rain in the last X hours" can be answered later. Overwritten until the hour has passed. */
export async function storeHours(db: Db, homeId: string, hourly: Hour[], current?: string) {
  for (const h of hourly) {
    const t = Date.parse(h.datetime);
    if (Number.isNaN(t)) continue;
    await db.query(`insert into weather_hours (home_id, hour_start, precipitation, probability, condition) values ($1,$2,$3,$4,$5)
      on conflict (home_id, hour_start) do update set precipitation = excluded.precipitation, probability = excluded.probability, condition = excluded.condition, sampled_at = now()`,
    [homeId, new Date(t).toISOString(), h.precipitation ?? null, h.precipitation_probability ?? null, h.condition ?? current ?? null]);
  }
}

/** Precipitation (mm) reported by the model for [from, to). `hours` is how many hourly records exist, to show how complete the answer is. */
export async function pastRain(db: Db, homeId: string, from: number, to: number) {
  const [r] = await db.query<{ mm: string | null; hours: number }>(`select sum(precipitation)::text as mm, count(precipitation)::int as hours from weather_hours where home_id = $1 and hour_start >= $2 and hour_start < $3`,
    [homeId, new Date(from).toISOString(), new Date(to).toISOString()]);
  return { mm: r?.mm == null ? null : Number(r.mm), hours: r?.hours ?? 0 };
}
