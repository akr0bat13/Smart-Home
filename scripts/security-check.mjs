// Security on mock data: device state is patched in the browser. The page is read-only: any non-GET request fails the check.
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const door = (id, name, room, o = {}) => ({ id, name, manufacturer: 'LifeSmart', model: 'Door/Window Sensor', deviceType: 'door_sensor', roomId: room, integrationId: 'lifesmart', plannedIntegrationId: 'lifesmart', connectionType: 'cloud', capabilities: [], isDemo: false, availability: 'online', stateAccuracy: 'confirmed', lastSeen: new Date().toISOString(), syncedAt: new Date().toISOString(), stale: false, state: { open: false }, ...o });
const cam = (id, name, room) => ({ ...door(id, name, room), deviceType: 'camera', manufacturer: 'Nomi', model: 'IP Camera', state: {} });
const sc = (o = {}) => ({ doors: [door('d1', 'Входная дверь', 'living', { state: { open: true } }), door('d2', 'Дверь на террасу', 'living')], cams: [], perms: ['sensors.view', 'cameras.view', 'integrations.view'], ...o });
async function open(ctxOpts, s, path = '/security') {
  await new Promise((x) => setTimeout(x, 3500)); // stay under the API rate limit for test visitors
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], writes = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && writes.push(r.url()));
  await p.route('**/api/snapshot', async (route) => {
    let r = await route.fetch();
    for (let i = 0; i < 4 && !r.ok(); i++) { await new Promise((x) => setTimeout(x, 2000)); r = await route.fetch(); } // the API rate-limits bursts (429)
    const j = await r.json();
    j.appMode = 'live';
    j.devices = [...j.devices.filter((d) => !['door_sensor', 'camera'].includes(d.deviceType)), ...s.doors, ...s.cams];
    j.access.permissions = [...new Set([...j.access.permissions.filter((x) => !/^(sensors|cameras|integrations|security)\./.test(x)), ...s.perms])];
    route.fulfill({ json: j });
  });
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, writes };
}
const body = (p) => p.locator('.security').innerText();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll ${w}`);
const sum = (p) => p.locator('.sec-sum').innerText();

{ // one open + one closed, mobile light/dark, panel
  const { p, ctx, errors, writes } = await open({ ...M, colorScheme: 'light' }, sc());
  await p.waitForSelector('.sensor');
  const t = await body(p);
  check(/2 датчика на связи/.test(t) && /1 дверь открыта/.test(await sum(p)), `summary: ${t.replace(/\n/g, ' ').slice(0, 160)}`);
  check(/Видеопросмотр недоступен/.test(t) && /Камеры пока не подключены/.test(t), 'cameras unavailable card for permitted user');
  check(!/под охраной|защищён|Всё безопасно|Угроз нет/.test(t), 'no unconfirmed safety claims');
  check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  check(await p.locator('[role=switch]').count() === 0, 'no switches on the page');
  const first = await p.locator('button.sensor').first().innerText(); check(/Входная дверь/.test(first) && /Открыта/.test(first), 'open door first');
  await noScroll(p, 390); await shot(p, 'sec-mobile-light');
  await p.locator('button.sensor').first().click(); await p.waitForSelector('.sheet').catch((e) => { console.log('SHEET TIMEOUT near', new Error().stack.split('\n')[2]); throw e; });
  const st = await p.locator('.sheet').innerText();
  check(/Связь/.test(st) && !/Открыть дверь|Закрыть дверь|Замок/.test(st) && await p.locator('.sheet [role=switch], .sheet .btn').count() === 0, 'panel is read-only'); await shot(p, 'sec-sheet-mobile');
  check(writes.length === 0 && errors.length === 0, `writes/errors ${writes} ${errors}`); await ctx.close();
  const d = await open({ ...M, colorScheme: 'dark' }, sc()); await d.p.waitForSelector('.sensor'); await shot(d.p, 'sec-mobile-dark'); await d.ctx.close();
}
{ // summary variants
  let c = await open(M, sc({ doors: [door('d1', 'A', 'living'), door('d2', 'B', 'living')] })); await c.p.waitForSelector('.sensor'); check(/Все двери закрыты/.test(await sum(c.p)), 'all closed'); await shot(c.p, 'sec-closed'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { state: { open: true } }), door('d2', 'B', 'living', { state: { open: true } })] })); await c.p.waitForSelector('.sensor'); check(/2 двери открыты/.test(await sum(c.p)), 'two open'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living'), door('d2', 'B', 'living', { availability: 'offline' })] })); await c.p.waitForSelector('.sensor');
  let t = await body(c.p); check(!/Все двери закрыты/.test(t) && /Все доступные датчики: закрыто/.test(t) && /1 из 2/.test(t), `offline blocks «all closed»: ${t.replace(/\n/g, ' ').slice(0, 220)}`);
  check(/Нет связи · последнее состояние: закрыта/.test(t), 'last known state labelled'); check(/Нет связи/.test(await c.p.locator('button.sensor').first().innerText()), 'offline sensor first'); await shot(c.p, 'sec-offline'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { availability: 'offline' }), door('d2', 'B', 'living', { availability: 'offline' })] })); await c.p.waitForSelector('.sensor'); t = await body(c.p);
  check(/Нет связи/.test(t) && /Состояние дверей неизвестно/.test(t), 'all offline'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { stateAccuracy: 'unknown', state: {} })] })); await c.p.waitForSelector('.sensor'); t = await body(c.p);
  check(/Состояние неизвестно/.test(t) && !/Открыта|Закрыта/.test(await c.p.locator('button.sensor').innerText()) && /1 датчик на связи/.test(t), 'unknown is not offline, not open/closed'); await shot(c.p, 'sec-unknown'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { stale: true })] })); await c.p.waitForSelector('.sensor'); t = await body(c.p);
  check(/Данные устарели/.test(t) && !/Все двери закрыты/.test(t), 'stale'); await shot(c.p, 'sec-stale'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { state: { open: false, batteryPct: 12 } }), door('d2', 'B', 'living', { state: { open: false } })] })); await c.p.waitForSelector('.sensor');
  check(/Низкий заряд/.test(await c.p.locator('button.sensor').first().innerText()) && !/Низкий заряд/.test(await c.p.locator('button.sensor').nth(1).innerText()), 'low battery only when known'); await shot(c.p, 'sec-lowbattery');
  await c.p.locator('button.sensor').first().click(); await c.p.waitForSelector('.sheet').catch((e) => { console.log('SHEET TIMEOUT near', new Error().stack.split('\n')[2]); throw e; }); check(/12%/.test(await c.p.locator('.sheet').innerText()), 'battery in panel'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'A', 'living', { state: { open: false, error: 'E7' } })] })); await c.p.waitForSelector('.sensor'); check(/Ошибка: E7/.test(await body(c.p)), 'error text'); await c.ctx.close();
  c = await open(M, sc({ doors: [door('d1', 'Очень длинное название датчика двери на втором этаже рядом с верандой для проверки переноса', 'living')] })); await c.p.waitForSelector('.sensor');
  check(await c.p.locator('button.sensor').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'long name stays inside'); await c.ctx.close();
}
{ // empty, permissions, cameras
  let c = await open(M, sc({ doors: [] })); await c.p.waitForSelector('.sec-empty'); let t = await body(c.p);
  check(/Нет подключения/.test(t) && /Устройства не подключены/.test(t) && !/Камеры/.test(t), 'empty state'); check(await c.p.locator('a[href="/settings/integrations"]').count() === 1, 'integrations link'); await shot(c.p, 'sec-empty'); await c.ctx.close();
  c = await open(M, sc({ doors: [], perms: ['sensors.view'] })); await c.p.waitForSelector('.sec-empty'); check(await c.p.locator('a[href="/settings/integrations"]').count() === 0, 'no link without right'); await c.ctx.close();
  c = await open(M, sc({ perms: ['sensors.view'] })); await c.p.waitForSelector('.sensor'); check(!/Камеры|Видеопросмотр/.test(await body(c.p)), 'no camera data without cameras.view'); await shot(c.p, 'sec-nocamperm'); await c.ctx.close();
  c = await open(M, sc({ perms: ['cameras.view'], cams: [cam('c1', 'Камера в гостиной', 'living')] })); await c.p.waitForSelector('.sensor'); t = await body(c.p); check(!/Датчики дверей|Входная дверь/.test(t) && /Камеры/.test(t), 'partial access: cameras only'); await shot(c.p, 'sec-partial'); await c.ctx.close();
  c = await open(M, sc({ perms: [] })); await c.p.waitForTimeout(600); check(/нет доступа|Нет доступа|доступ/i.test(await c.p.locator('main').innerText()) && !/Входная дверь/.test(await c.p.locator('main').innerText()), 'no access'); await c.ctx.close();
  c = await open(M, sc({ cams: [cam('c1', 'Камера в гостиной', 'living')] })); await c.p.waitForSelector('.sensor');
  t = await body(c.p); check(/Камера в гостиной/.test(t) && /Видеопросмотр недоступен/.test(t) && await c.p.locator('img, video').count() === 0 && await c.p.locator('[role=switch]').count() === 0, 'connected camera: status only'); await shot(c.p, 'sec-camera'); await c.ctx.close();
  c = await open(M, sc(), '/security?device=d1'); await c.p.waitForSelector('.sheet').catch((e) => { console.log('SHEET TIMEOUT near', new Error().stack.split('\n')[2]); throw e; }); check(/Входная дверь/.test(await c.p.locator('.sheet').innerText()), 'deep link opens panel'); check(c.writes.length === 0, 'deep link sends nothing'); await c.ctx.close();
  c = await open(M, sc(), '/rooms'); await c.p.waitForSelector('.room-row'); await c.p.locator('.room-row').last().click(); await c.p.waitForSelector('.room-devs .device');
  const dev = c.p.locator('.room-devs .device', { hasText: 'Входная дверь' }); if (await dev.count()) { await dev.first().click(); await c.p.waitForSelector('.sheet').catch((e) => { console.log('SHEET TIMEOUT near', new Error().stack.split('\n')[2]); throw e; }); check(await c.p.locator('.sheet [role=switch]').count() === 0, 'Rooms opens the same read-only panel'); } else problems.push('door not in Rooms'); await c.ctx.close();
}
for (const w of [360, 430, 768, 1024, 1920]) { const c = await open({ viewport: { width: w, height: 900 } }, sc()); await c.p.waitForSelector('.sensor'); await noScroll(c.p, w); check(c.errors.length === 0, `console ${w}`); await c.ctx.close(); }
for (const scheme of ['light', 'dark']) {
  const c = await open({ ...D, colorScheme: scheme }, sc({ doors: [door('d1', 'Входная дверь', 'living', { state: { open: true } }), door('d2', 'Дверь на террасу с очень длинным названием для проверки высоты карточек', 'living')] })); await c.p.waitForSelector('.sensor');
  const hs = await c.p.locator('.sec-grid button.sensor').evaluateAll((els) => els.slice(0, 2).map((e) => e.getBoundingClientRect().height));
  check(Math.abs(hs[0] - hs[1]) < 2, `desktop equal heights ${hs}`);
  await c.p.locator('button.sensor').first().click(); await c.p.waitForSelector('.sheet').catch((e) => { console.log('SHEET TIMEOUT near', new Error().stack.split('\n')[2]); throw e; }); await shot(c.p, `sec-desktop-${scheme}`); await c.ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: security checks passed');
process.exit(problems.length ? 1 : 0);
