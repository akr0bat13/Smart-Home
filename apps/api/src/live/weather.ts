import type { Db } from '../db/index.js';
import type { LiveHub } from './hub.js';

export interface Hour { datetime: string; precipitation?: number | null; precipitation_probability?: number | null; temperature?: number | null; condition?: string }
export interface WeatherNow {
  available: boolean; updatedAt?: string; forecastAt?: string | null;
  current?: { condition: string; temperature: unknown; humidity: unknown; windSpeed: unknown; unit: string; windUnit: string };
  hourly: Hour[]; daily: unknown[];
}

/** Open-Meteo through Home Assistant. Forecasts are cached for 10 minutes; nothing is invented when unavailable. */
export function weatherSource(hub: LiveHub) {
  let cache: { at: number; entity: string; hourly: Hour[]; daily: unknown[] } | null = null;
  return async (): Promise<WeatherNow> => {
    await hub.refresh();
    const e = hub.entityList.find((x) => x.entity_id.startsWith('weather.'));
    if (!e || !hub.haClient) return { available: false, hourly: [], daily: [] };
    if (!cache || cache.entity !== e.entity_id || Date.now() - cache.at > 600_000) {
      try {
        const get = async (type: 'hourly' | 'daily') => ((await hub.haClient!.callServiceResponse<Record<string, { forecast: unknown[] }>>('weather', 'get_forecasts', { entity_id: e.entity_id, type }))[e.entity_id]?.forecast ?? []);
        cache = { at: Date.now(), entity: e.entity_id, hourly: ((await get('hourly')).slice(0, 48)) as Hour[], daily: (await get('daily')).slice(0, 5) };
      } catch { cache = null; }
    }
    const a = e.attributes;
    return {
      available: true, updatedAt: e.last_updated, forecastAt: cache ? new Date(cache.at).toISOString() : null,
      current: { condition: e.state, temperature: a.temperature ?? null, humidity: a.humidity ?? null, windSpeed: a.wind_speed ?? null, unit: (a.temperature_unit as string) ?? '°C', windUnit: (a.wind_speed_unit as string) ?? 'km/h' },
      hourly: cache?.hourly ?? [], daily: cache?.daily ?? [],
    };
  };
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
