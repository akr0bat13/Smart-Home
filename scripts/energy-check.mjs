// Energy on mock data: the snapshot is patched in the browser; the page is read-only, so any write fails the check.
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const HOURLY = Array.from({ length: 24 }, (_, h) => ({ hour: h, generationKw: h < 6 || h > 11 ? (h > 11 ? null : 0) : (h - 5) * 0.55, consumptionKw: 0.4 }));
const E = (o = {}) => ({ generationKw: 3.2, consumptionKw: 1, importKw: 0, exportKw: 0, today: { generationKwh: 12.8, consumptionKwh: 5, importKwh: 0, exportKwh: 0 }, month: { generationKwh: 1, consumptionKwh: 1, costThb: 0 }, hourly: HOURLY, daily: [], battery: null, ...o });
const sc = (o = {}) => ({ energy: E(), integ: [{ id: 'solarcloud', name: 'SolarCloud', connectionType: 'cloud', status: 'connected', lastSyncAt: new Date().toISOString() }], perms: ['integrations.view', 'energy.view'], ...o });
async function open(ctxOpts, s) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], writes = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && writes.push(r.url()));
  await p.route('**/api/snapshot', async (route) => {
    let r = await route.fetch();
    for (let i = 0; i < 4 && !r.ok(); i++) { await new Promise((x) => setTimeout(x, 2000)); r = await route.fetch(); } // the API rate-limits bursts of test visitors (429)
    const j = await r.json();
    j.appMode = 'live'; j.energy = s.energy; j.integrations = s.integ;
    j.access.permissions = [...new Set([...j.access.permissions.filter((x) => !/^(integrations|energy)\./.test(x)), ...s.perms])];
    route.fulfill({ json: j });
  });
  await p.goto(base + '/energy', { waitUntil: 'networkidle' });
  if (!(await p.locator('.energy').count())) { await p.waitForTimeout(500); await p.reload({ waitUntil: 'networkidle' }); } // first load after a server restart is sometimes slow
  return { p, ctx, errors, writes };
}
const body = (p) => p.locator('.energy').innerText();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll ${w}`);

{ // connected, mobile light/dark
  const { p, ctx, errors, writes } = await open({ ...M, colorScheme: 'light' }, sc());
  await p.waitForSelector('.en-card');
  const t = await body(p);
  check(/Станция на связи/.test(t) && /3,2 кВт/.test(t) && /12,8 кВт·ч/.test(t), `values: ${t.replace(/\n/g, ' ').slice(0, 200)}`);
  check(/Обновлено в \d\d:\d\d/.test(t) && /SolarCloud/.test(t), 'source and update time');
  check(await p.locator('svg.chart').count() === 1, 'chart with history');
  check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  await noScroll(p, 390); await shot(p, 'energy-mobile-light'); check(writes.length === 0 && errors.length === 0, `writes/errors ${writes} ${errors}`); await ctx.close();
  const d = await open({ ...M, colorScheme: 'dark' }, sc()); await d.p.waitForSelector('.en-card'); await shot(d.p, 'energy-mobile-dark'); await d.ctx.close();
}
{ // not connected (the real live state today), with and without the integrations right
  let c = await open({ ...M, colorScheme: 'light' }, sc({ energy: null, integ: [] }));
  await c.p.waitForSelector('.en-empty'); let t = await body(c.p);
  check(/Нет подключения/.test(t) && /SolarCloud не подключён/.test(t) && /появятся после подключения/.test(t), 'not connected texts');
  check(!/кВт|0,0/.test(t) && await c.p.locator('svg.chart, .en-card').count() === 0, 'no invented values');
  check(await c.p.locator('a[href="/settings/integrations"]').count() === 1, 'integrations link for permitted users'); await shot(c.p, 'energy-none'); await c.ctx.close();
  c = await open(M, sc({ energy: null, integ: [], perms: ['energy.view'] })); await c.p.waitForSelector('.en-empty');
  check(await c.p.locator('a[href="/settings/integrations"]').count() === 0, 'no link without the right'); await c.ctx.close();
  c = await open(M, sc({ energy: null, perms: [] })); await c.p.waitForTimeout(500); check(/нет доступа|Нет доступа|доступ/i.test(await c.p.locator('main').innerText()), 'no access page'); await c.ctx.close();
}
{ // error with last values, missing metrics, real zero, no history
  let c = await open(M, sc({ integ: [{ id: 'solarcloud', name: 'SolarCloud', connectionType: 'cloud', status: 'error', lastSyncAt: new Date(Date.now() - 3600e3).toISOString() }] }));
  await c.p.waitForSelector('.en-card'); let t = await body(c.p);
  check(/Ошибка подключения/.test(t) && /не текущие измерения/.test(t) && /3,2 кВт/.test(t), 'error keeps last values marked'); await shot(c.p, 'energy-error'); await c.ctx.close();
  c = await open(M, sc({ energy: E({ generationKw: null, today: { generationKwh: null } }) })); await c.p.waitForSelector('.en-card'); t = await body(c.p);
  check((t.match(/Нет данных/g) ?? []).length === 2 && !/0,0/.test(t), 'missing values are not zero'); await shot(c.p, 'energy-missing'); await c.ctx.close();
  c = await open(M, sc({ energy: E({ generationKw: 0, today: { generationKwh: 0 } }) })); await c.p.waitForSelector('.en-card'); t = await body(c.p);
  check(/0,0 кВт/.test(t) && /0,0 кВт·ч/.test(t), 'real zero shown as zero'); await c.ctx.close();
  c = await open(M, sc({ energy: E({ hourly: HOURLY.map((h) => ({ ...h, generationKw: null })) }) })); await c.p.waitForSelector('.en-card');
  check(await c.p.locator('svg.chart').count() === 0, 'no chart without history'); await c.ctx.close();
}
for (const w of [360, 430, 768, 1024, 1920]) { const c = await open({ viewport: { width: w, height: 900 } }, sc()); await c.p.waitForSelector('.en-card', { timeout: 8000 }).catch(async () => { console.log('DBG', w, (await c.p.locator('body').innerText()).slice(0, 300), c.errors); }); await noScroll(c.p, w); check(c.errors.length === 0, `console ${w}`); await c.ctx.close(); }
for (const scheme of ['light', 'dark']) {
  const c = await open({ ...D, colorScheme: scheme }, sc()); await c.p.waitForSelector('.en-card');
  const h = await c.p.locator('.en-card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  check(h.length === 2 && Math.abs(h[0] - h[1]) < 2, `desktop tiles equal height ${h}`); await shot(c.p, `energy-desktop-${scheme}`); await c.ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: energy checks passed');
process.exit(problems.length ? 1 : 0);
