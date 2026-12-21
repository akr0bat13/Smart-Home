// Shared mock for browser checks: the real snapshot is patched in the browser, no request ever reaches a device.
import { chromium } from 'playwright-core';
import { signIn } from './auth.mjs';
export const base = process.env.BASE_URL ?? 'http://localhost:3111';
export const shots = process.env.SHOTS_DIR;
const exe = process.env.CHROME ?? '/usr/bin/google-chrome';
export const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
// Every context starts signed in (the API refuses anonymous callers).
const newContext = browser.newContext.bind(browser);
browser.newContext = async (o) => signIn(await newContext(o), base);
export const problems = [];
export const iso = (m) => new Date(Date.now() + m * 60000).toISOString();
const hours = (p) => Array.from({ length: 6 }, (_, i) => ({ datetime: iso(i * 60), temperature: 31, precipitation_probability: p, precipitation: 0, condition: 'sunny' }));
export const rule = (id, name, min, mins, weather, extra = {}) => ({ ...({ id, kind: 'irrigation', category: 'irrigation', name, device: 'x', enabled: true, source: 'smart_home', trigger: { type: 'time', days: [1, 2, 3, 4, 5, 6, 7], time: new Date(Date.now() + min * 60000 + 7 * 36e5).toISOString().slice(11, 16) }, conditions: weather ? [{ type: 'weather', past: null, forecast: { hours: 3, mm: 1, probability: 60 } }] : [], action: { type: 'irrigation_start', minutes: mins }, next: iso(min), last: null }), ...extra });
export const scenario = (o = {}) => ({
  open: false, online: true, stale: false, perms: true, start: true, auto: true, manage: true, weather: 'ok', counter: 'data', hist: true, ...o,
});
export async function page(ctxOpts, sc) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], posts = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && !/\/api\/me\/settings/.test(r.url()) && posts.push(`${r.method()} ${r.url()}`));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.appMode = 'live';
    const d = j.devices.find((x) => x.deviceType === 'irrigation');
    d.isDemo = false; d.availability = sc.online ? 'online' : 'offline'; d.stale = sc.stale;
    d.state = { zones: [{ id: 'z1', name: 'Сад', remainingSec: 0, runMinutes: 0, open: sc.open }], batteryPct: 86, countdownMin: 13, leftMin: sc.open ? 8 : null, weatherSwitch: true, scheduleEnabled: true, weatherDelay: null, run: sc.open ? { startedAt: Date.now() - (5 * 60 + 35) * 1000, totalMin: 13, waterStart: sc.waterStart ?? null } : null, flowLpm: sc.flow ?? null, totalLiters: sc.total ?? null };
    j.liveCommands = [...(sc.start ? ['irrigation.start', 'irrigation.weather', 'irrigation.smart'] : []), ...(sc.auto ? ['irrigation.auto'] : [])];
    j.irrigationMaxMin = 60;
    if (sc.perms) j.access.permissions = [...new Set([...j.access.permissions, 'irrigation.start', 'irrigation.stop', 'irrigation.analytics', 'automations.view', 'irrigation.weather', 'irrigation.schedule', 'irrigation.schedule.view', ...(sc.manage ? ['irrigation.schedule.manage', 'irrigation.weather.manage'] : [])])];
    else j.access.permissions = j.access.permissions.filter((x) => !x.startsWith('irrigation.start'));
    if (!sc.manage) j.access.permissions = j.access.permissions.filter((x) => !/schedule\.manage|weather\.manage/.test(x));
    route.fulfill({ json: j });
  });
  await mockSettings(p);
  const json = (url, body) => p.route(url, (r) => r.fulfill({ json: body }));
  await json('**/api/live/weather', sc.weather === 'none' ? { available: false, reason: 'unavailable', hourly: [], daily: [] } : { available: true, forecastAt: iso(sc.weather === 'old' ? -300 : -10), updatedAt: iso(-10), current: { condition: 'sunny', temperature: 31, humidity: 60, windSpeed: 8, unit: '°C', windUnit: 'km/h' }, hourly: hours(sc.weather === 'rain' ? 80 : 5), daily: [] });
  await json('**/api/live/automations', sc.autos ?? { automations: [rule('a1', 'Вечерний полив', 125, 13, true), rule('a2', 'Утренний полив', 1000, 10, false)], history: [], categories: [{ id: 'garden', connected: true }], maxMinutes: 60 });
  await p.route('**/api/live/irrigation/schedules/**', (r) => r.fulfill({ json: { ok: true } }));
  await json('**/api/live/irrigation/history', { runs: sc.hist ? [{ started_at: iso(-300), ended_at: iso(-290), duration_sec: 600, liters: 24.5, source: 'schedule', observation: 'full' }] : [], days: [], since: iso(-5000) });
  const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  await json('**/api/live/irrigation/consumption', { days: sc.counter === 'data' ? [{ day: today, liters: 24.5, coveredFrom: 0, complete: true }] : [], unattributed: [], resets: 0, firstAt: null, latest: sc.counter === 'data' ? { at: Date.now(), total: 1204.5 } : null });
  await json('**/api/live/irrigation/schedules', { schedules: [], runs: [], settings: { past_enabled: false, past_hours: 24, past_mm: 5, forecast_enabled: true, forecast_hours: 3, forecast_mm: 1, forecast_prob: 60, rain_stop_enabled: false, weather_max_age_min: 180 }, maxMinutes: 60, timezone: 'Asia/Bangkok' });
  const writes = [];
  p.on('request', (r) => r.method() !== 'GET' && !/\/api\/me\/settings/.test(r.url()) && writes.push({ method: r.method(), url: r.url(), body: r.postData() }));
  return { p, ctx, errors, posts, writes };
}
/** Per-user settings stub (GET returns what the last PUT stored): the test server's real account is never changed. */
export async function mockSettings(p) {
  let saved = { lang: 'ru', theme: 'system', notify: true, favorites: [] };
  await p.route('**/api/me/settings', (r) => { if (r.request().method() === 'PUT') saved = JSON.parse(r.request().postData() ?? '{}'); return r.fulfill({ json: saved }); });
}
export const shot = async (p, name) => shots && p.screenshot({ path: `${shots}/${name}.png` });
export const check = (cond, msg) => cond || problems.push(msg);
export const M = { viewport: { width: 390, height: 844 } }, D = { viewport: { width: 1440, height: 900 } };
