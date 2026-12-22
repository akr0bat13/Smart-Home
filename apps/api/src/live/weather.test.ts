import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../app.js';
import { pastRain, storeHours, weatherSource } from './weather.js';

let ctx: Awaited<ReturnType<typeof buildApp>>;
const home = randomUUID();
beforeAll(async () => { ctx = await buildApp({ relaxLimits: true }); await ctx.db.query("insert into homes (id, name) values ($1, 'T')", [home]); });
afterAll(async () => { await ctx.app.close(); });

const NOW = Date.parse('2026-12-21T00:10:00Z'); // 07:10 in Bangkok
const H = 3600;
// Open-Meteo stamps an hour with its END. The slot ending 00:00Z (23:00-00:00Z) had 2.5 mm.
const model = (over: Record<string, unknown> = {}) => {
  const end0 = Date.parse('2026-12-21T00:00:00Z') / 1000;
  const time = Array.from({ length: 72 + 48 }, (_, i) => end0 + (i - 71) * H);
  const rainEnding = (t: number) => (t === end0 ? 2.5 : 0);
  return {
    hourly_units: { precipitation: 'mm', temperature_2m: '°C' },
    current: { temperature_2m: 27.4, relative_humidity_2m: 80, wind_speed_10m: 9, weather_code: 3, is_day: 1 },
    hourly: { time, precipitation: time.map(rainEnding), precipitation_probability: time.map(() => 10), temperature_2m: time.map(() => 27), weather_code: time.map(() => 61), is_day: time.map(() => 1) },
    daily: { time: [end0], weather_code: [61], temperature_2m_max: [31], temperature_2m_min: [25], precipitation_sum: [2.5], precipitation_probability_max: [40] },
    ...over,
  };
};
const mock = (answer: () => unknown | Error) => {
  const urls: string[] = [];
  const f = (async (u: string) => { urls.push(String(u)); const a = answer(); if (a instanceof Error) throw a; return new Response(JSON.stringify(a), { status: 200 }); }) as unknown as typeof fetch;
  return { f, urls };
};
const set = (lat = 7.5, lon = 98.3) => ctx.db.query(`insert into home_location (home_id, name, latitude, longitude, timezone) values ($1,'Test house',$2,$3,'Asia/Bangkok') on conflict (home_id) do update set latitude = excluded.latitude`, [home, lat, lon]);

it('asks for exactly the saved coordinates, in mm, with the home time zone, and reads hours by their start', async () => {
  await set();
  const m = mock(() => model());
  const w = await weatherSource(ctx.db, { fetch: m.f, now: () => NOW })(home);
  expect(m.urls[0]).toMatch(/latitude=7.5&longitude=98.3&timezone=Asia%2FBangkok&timeformat=unixtime/);
  expect(m.urls[0]).toContain('precipitation_unit=mm');
  expect(w.available).toBe(true);
  expect(w.source).toBe('open-meteo-model');
  expect(w.past!.find((h) => h.datetime === '2026-12-20T23:00:00.000Z')!.precipitation).toBe(2.5); // the hour that just ended
  expect(w.hourly[0]!.datetime).toBe('2026-12-21T00:00:00.000Z'); // current hour comes first, nothing past in it
  expect(w.hourly.length).toBe(48);
  expect(w.current).toMatchObject({ condition: 'cloudy', temperature: 27.4, unit: '°C', windUnit: 'km/h' });
  // past rain through the stored hours matches the model: 2.5 mm in the last 3 h, none before that
  await storeHours(ctx.db, home, [...w.past!, ...w.hourly]);
  expect((await pastRain(ctx.db, home, NOW - 3 * 3_600_000, NOW)).mm).toBe(2.5);
  expect((await pastRain(ctx.db, home, NOW - 48 * 3_600_000, NOW - 3 * 3_600_000)).mm).toBe(0);
});

it('one provider call per 15 minutes however many callers; a failure keeps the old answer with its old time', async () => {
  await set();
  let t = NOW; let fail = false;
  const m = mock(() => (fail ? new Error('down') : model()));
  const src = weatherSource(ctx.db, { fetch: m.f, now: () => t });
  await Promise.all([src(home), src(home), src(home)]);
  await src(home);
  expect(m.urls.length).toBe(1);
  t += 16 * 60_000; fail = true;
  const w = await src(home);
  expect(m.urls.length).toBe(2);
  expect(w.available).toBe(true);
  expect(Date.parse(w.forecastAt!)).toBe(NOW); // stale: the scheduler's age check will skip weather rules
  await src(home); expect(m.urls.length).toBe(2); // no hammering after a failure
});

it('refuses an answer in other units, and reports "unavailable" when there was never a good answer', async () => {
  await set();
  const m = mock(() => model({ hourly_units: { precipitation: 'inch', temperature_2m: '°C' } }));
  const w = await weatherSource(ctx.db, { fetch: m.f, now: () => NOW })(home);
  expect(w).toMatchObject({ available: false, reason: 'unavailable' });
});

it('no house yet: copies Home Assistant coordinates once, but never its factory placeholder', async () => {
  const other = randomUUID();
  await ctx.db.query("insert into homes (id, name) values ($1, 'T2')", [other]);
  const m = mock(() => model());
  const none = await weatherSource(ctx.db, { fetch: m.f, haConfig: async () => ({ latitude: 32.87336, longitude: -117.22743, time_zone: 'America/Los_Angeles' }), now: () => NOW })(other);
  expect(none).toMatchObject({ available: false, reason: 'no_location' });
  expect(m.urls.length).toBe(0);
  const ok = await weatherSource(ctx.db, { fetch: m.f, haConfig: async () => ({ latitude: 8.1, longitude: 98.9, time_zone: 'Asia/Bangkok', location_name: 'Home' }), now: () => NOW })(other);
  expect(ok.available).toBe(true);
  expect(ok.location).toMatchObject({ latitude: 8.1, longitude: 98.9, source: 'home_assistant' });
});

it('current weather: model precipitation with its interval, only in mm; the same single request; shorter cache window only when asked', async () => {
  await set();
  const cur = { time: NOW / 1000, interval: 900, temperature_2m: 28, relative_humidity_2m: 85, wind_speed_10m: 9, weather_code: 61, is_day: 1, precipitation: 1.2 };
  let t = NOW;
  const m = mock(() => model({ current: cur, current_units: { precipitation: 'mm' } }));
  const src = weatherSource(ctx.db, { fetch: m.f, now: () => t });
  const w = await src(home);
  expect(m.urls[0]).toContain('current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day,precipitation'.replaceAll(',', '%2C'));
  expect(w.current).toMatchObject({ condition: 'rainy', humidity: 85, precipitation: 1.2, intervalSec: 900, observedAt: new Date(NOW).toISOString() });
  t += 6 * 60_000; await src(home); expect(m.urls.length).toBe(1); // default window 15 min: still cached
  await src(home, 5 * 60_000); expect(m.urls.length).toBe(2); // rain watch during a cycle may ask for fresher data, still one call
  const bad = weatherSource(ctx.db, { fetch: mock(() => model({ current: cur, current_units: { precipitation: 'inch' } })).f, now: () => NOW });
  expect((await bad(home)).current!.precipitation).toBeNull(); // unknown unit: not guessed
});
