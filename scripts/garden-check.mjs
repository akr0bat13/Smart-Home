// Garden / Rooms behaviour on mock data: the real snapshot is patched in the browser, no request ever reaches a device.
import { chromium } from 'playwright-core';
const base = process.env.BASE_URL ?? 'http://localhost:3111';
const shots = process.env.SHOTS_DIR;
const exe = process.env.CHROME ?? '/usr/bin/google-chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const problems = [];
const iso = (m) => new Date(Date.now() + m * 60000).toISOString();
const hours = (p) => Array.from({ length: 6 }, (_, i) => ({ datetime: iso(i * 60), temperature: 31, precipitation_probability: p, precipitation: 0, condition: 'sunny' }));
const rule = (id, name, min, mins, weather) => ({ id, kind: 'irrigation', category: 'irrigation', name, device: 'x', enabled: true, source: 'smart_home', trigger: { type: 'time', days: [1, 2, 3, 4, 5, 6, 7], time: '16:00' }, conditions: weather ? [{ type: 'weather', past: null, forecast: { hours: 3, mm: 1, probability: 60 } }] : [], action: { type: 'irrigation_start', minutes: mins }, next: iso(min), last: null });
const scenario = (o = {}) => ({
  open: false, online: true, stale: false, perms: true, start: true, weather: 'ok', counter: 'data', hist: true, ...o,
});
async function page(ctxOpts, sc) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], posts = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && posts.push(`${r.method()} ${r.url()}`));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.appMode = 'live';
    const d = j.devices.find((x) => x.deviceType === 'irrigation');
    d.isDemo = false; d.availability = sc.online ? 'online' : 'offline'; d.stale = sc.stale;
    d.state = { zones: [{ id: 'z1', name: 'Сад', remainingSec: 0, runMinutes: 0, open: sc.open }], batteryPct: 86, countdownMin: 13, leftMin: sc.open ? 8 : null, weatherSwitch: true, scheduleEnabled: true, weatherDelay: null, run: sc.open ? { startedAt: Date.now() - 5 * 60000, totalMin: 13 } : null };
    j.liveCommands = sc.start ? ['irrigation.start', 'irrigation.weather', 'irrigation.smart'] : [];
    j.irrigationMaxMin = 60;
    if (sc.perms) j.access.permissions = [...new Set([...j.access.permissions, 'irrigation.start', 'irrigation.stop', 'irrigation.analytics', 'automations.view', 'irrigation.weather', 'irrigation.schedule'])];
    else j.access.permissions = j.access.permissions.filter((x) => !x.startsWith('irrigation.start'));
    route.fulfill({ json: j });
  });
  const json = (url, body) => p.route(url, (r) => r.fulfill({ json: body }));
  await json('**/api/live/weather', sc.weather === 'none' ? { available: false, reason: 'unavailable', hourly: [], daily: [] } : { available: true, forecastAt: iso(sc.weather === 'old' ? -300 : -10), updatedAt: iso(-10), current: { condition: 'sunny', temperature: 31, humidity: 60, windSpeed: 8, unit: '°C', windUnit: 'km/h' }, hourly: hours(sc.weather === 'rain' ? 80 : 5), daily: [] });
  await json('**/api/live/automations', { automations: [rule('a1', 'Вечерний полив', 125, 13, true), rule('a2', 'Утренний полив', 1000, 10, false)], history: [], categories: [], maxMinutes: 60 });
  await json('**/api/live/irrigation/history', { runs: sc.hist ? [{ started_at: iso(-300), ended_at: iso(-290), duration_sec: 600, liters: 24.5, source: 'schedule', observation: 'full' }] : [], days: [], since: iso(-5000) });
  const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  await json('**/api/live/irrigation/consumption', { days: sc.counter === 'data' ? [{ day: today, liters: 24.5, coveredFrom: 0, complete: true }] : [], unattributed: [], resets: 0, firstAt: null, latest: sc.counter === 'data' ? { at: Date.now(), total: 1204.5 } : null });
  await json('**/api/live/irrigation/schedules', { schedules: [], runs: [], settings: { past_enabled: false, past_hours: 24, past_mm: 5, forecast_enabled: true, forecast_hours: 3, forecast_mm: 1, forecast_prob: 60, rain_stop_enabled: false, weather_max_age_min: 180 }, maxMinutes: 60, timezone: 'Asia/Bangkok' });
  return { p, ctx, errors, posts };
}
const shot = async (p, name) => shots && p.screenshot({ path: `${shots}/${name}.png` });
const check = (cond, msg) => cond || problems.push(msg);
const M = { viewport: { width: 390, height: 844 } }, D = { viewport: { width: 1440, height: 900 } };

for (const theme of ['light', 'dark']) {
  const { p, ctx, errors, posts } = await page({ ...M, colorScheme: theme }, scenario());
  await p.goto(base + '/garden', { waitUntil: 'networkidle' });
  await p.waitForSelector('.g-control');
  check(await p.locator('.g-state', { hasText: 'Выключен' }).count(), `${theme}: idle state missing`);
  check(await p.locator('.g-battery', { hasText: '86%' }).count(), `${theme}: battery missing`);
  check(await p.locator('.g-weather', { hasText: 'Дождь не ожидается' }).count(), `${theme}: no-rain line missing`);
  check(await p.locator('.g-next .next').count() === 2 && await p.locator('.g-next .next:visible').count() === 1, `${theme}: next-run list wrong on mobile`);
  check(await p.locator('.g-water', { hasText: '24.5' }).count(), `${theme}: water use missing`);
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}: horizontal scroll`);
  await shot(p, `garden-390-${theme}`);
  if (theme === 'light') {
    await p.click('.g-action'); await p.waitForSelector('.sheet');
    check(posts.length === 0, 'opening the water sheet sent a request');
    await p.fill('.sheet .numfield input', '99');
    check(await p.locator('.sheet .btn-primary:disabled').count(), 'duration above the limit is not blocked');
    await p.fill('.sheet .numfield input', '13');
    await shot(p, 'garden-sheet-390');
    await p.keyboard.press('Escape');
    await p.click('.g-hist'); await p.waitForSelector('.sheet'); await shot(p, 'garden-history-390'); await p.keyboard.press('Escape');
    await p.click('.g-water'); await p.waitForSelector('.sheet'); await shot(p, 'garden-water-390'); await p.keyboard.press('Escape');
  }
  check(errors.length === 0, `${theme}: console errors ${errors.join('|')}`);
  await ctx.close();
}
{ // active watering
  const { p, ctx } = await page({ ...M, colorScheme: 'light' }, scenario({ open: true }));
  await p.goto(base + '/garden', { waitUntil: 'networkidle' }); await p.waitForSelector('.g-control');
  check(await p.locator('.g-state', { hasText: 'Полив выполняется' }).count(), 'active state missing');
  check(await p.locator('.g-control button', { hasText: 'Остановить' }).count(), 'stop button missing');
  await shot(p, 'garden-active-390'); await ctx.close();
}
{ // no data / failure states
  const { p, ctx } = await page({ ...M }, scenario({ weather: 'none', counter: 'none', hist: false }));
  await p.goto(base + '/garden', { waitUntil: 'networkidle' }); await p.waitForSelector('.g-control');
  check(await p.locator('.g-water', { hasText: 'Нет данных за сегодня' }).count(), 'no-data water state missing');
  check(await p.locator('.g-weather', { hasText: 'Нет данных' }).count() || await p.locator('.g-weather .g-line').count(), 'no weather state missing');
  await shot(p, 'garden-nodata-390'); await ctx.close();
}
for (const [o, text, name] of [[{ online: false }, 'Контроллер недоступен', 'offline'], [{ stale: true }, 'Данные устарели', 'stale'], [{ weather: 'old' }, 'Прогноз устарел', 'oldweather'], [{ weather: 'rain' }, 'Возможен дождь', 'rain']]) {
  const { p, ctx } = await page({ ...M }, scenario(o));
  await p.goto(base + '/garden', { waitUntil: 'networkidle' }); await p.waitForSelector('.g-control');
  check(await p.locator('.garden', { hasText: text }).count(), `${name}: "${text}" missing`);
  if (name === 'offline' || name === 'stale') { await p.click('.g-action'); check(await p.locator('.sheet .btn-primary:disabled').count(), `${name}: start not blocked`); }
  await ctx.close();
}
{ // emergency lock / no right
  for (const o of [{ start: false }, { perms: false }]) {
    const { p, ctx } = await page({ ...M }, scenario(o));
    await p.goto(base + '/garden', { waitUntil: 'networkidle' }); await p.waitForSelector('.g-control');
    await p.click('.g-action'); await p.waitForSelector('.sheet');
    check(await p.locator('.sheet .btn-primary:disabled').count(), `start not blocked for ${JSON.stringify(o)}`);
    await ctx.close();
  }
}
{ // desktop
  const { p, ctx, errors } = await page({ ...D, colorScheme: 'light' }, scenario());
  await p.goto(base + '/garden', { waitUntil: 'networkidle' }); await p.waitForSelector('.g-control');
  check(await p.locator('.g-next .next:visible').count() === 2, 'desktop should show 2 next runs here');
  check(errors.length === 0, `desktop console errors ${errors.join('|')}`);
  await shot(p, 'garden-desktop-1440'); await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: garden checks passed');
process.exit(problems.length ? 1 : 0);
