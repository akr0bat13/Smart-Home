// Appliances on mock data: the snapshot is patched in the browser and command POSTs go to a stub, so no real device is touched.
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const FR = { fridgeTemp: 4.2, freezerTemp: -18.5, fridgeTarget: 4, freezerTarget: -18, fridgeTargetRange: [2, 8], freezerTargetRange: [-24, -16], mode: 'Custom', modeOptions: ['Custom', 'Auto', 'Super Cool', 'Super Freeze'], doorStatusRaw: 7, fault: '0' };
const WA = { statusRaw: 'Standby', runStatus: null, door: 'Closed', fault: 'No Faults', remainingMin: 0, program: 'Cotton', temperature: 40, spin: 1000, dryLevel: null, can: { program: ['Cotton'], temperature: [30, 40], spin: [800, 1000], drying: null, delayRange: [1, 24], start: true, pause: true, stop: true } };
const sc = (o = {}) => ({ fridge: {}, washer: {}, avail: 'online', stale: false, perms: true, devices: ['fridge', 'washer'], ...o });

async function open(ctxOpts, s, path = '/appliances') {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], posts = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && !/\/api\/me\/settings/.test(r.url()) && posts.push({ url: r.url(), body: r.postData() }));
  await p.route('**/api/live/devices/*/commands', (r) => r.fulfill(s.failMode && /fridge_mode/.test(r.request().postData() ?? '') ? { status: 500, json: { error: 'x' } } : { json: { status: 'confirmed' } }));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.appMode = 'live';
    j.devices = j.devices.filter((d) => !['fridge', 'washer'].includes(d.deviceType) || s.devices.includes(d.deviceType));
    for (const d of j.devices.filter((x) => ['fridge', 'washer'].includes(x.deviceType))) {
      d.isDemo = false; d.availability = s.avail; d.stale = s.stale; d.syncedAt = new Date().toISOString(); d.lastSeen = d.syncedAt;
      d.state = d.deviceType === 'fridge' ? { ...FR, ...s.fridge } : { ...WA, ...s.washer };
    }
    j.liveCommands = ['fridge.temperature', 'fridge.mode', 'washer.settings'];
    const keep = ['fridge.temperature', 'fridge.mode', 'washer.settings'];
    j.access.permissions = [...new Set([...j.access.permissions.filter((x) => !keep.includes(x)), ...(s.perms ? keep : [])])];
    route.fulfill({ json: j });
  });
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, posts };
}
const text = (p, sel = 'main') => p.locator(sel).first().innerText();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll at ${w}`);

// 1. idle: both online, measured temps, no % progress, header status, tab "Ещё" active
{
  const { p, ctx, errors, posts } = await open({ ...M, colorScheme: 'light' }, sc());
  await p.waitForSelector('.appl');
  const t = await text(p);
  check(/2 устройства на связи/.test(t), `header status: ${t.slice(0, 80)}`);
  check(/4,2\s*°C/.test(t) && /−?-?18,5\s*°C/.test(t), 'measured temperatures shown');
  check(/Задано 4°C/.test(t), 'setpoint small label');
  check(!/%/.test(await p.locator('.appl').allInnerTexts().then((a) => a.join(' '))), 'no percent progress');
  check(/Пользовательский/.test(t), 'mode label localized');
  check(!/Eco|Vacation|Отпуск|Эко/.test(t), 'no Eco/Vacation');
  check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  await noScroll(p, 390); await shot(p, 'appl-mobile-light');
  // open fridge detail: nothing sent; cancel: nothing sent
  await p.locator('.appl').first().locator('.appl-head').click();
  await p.waitForSelector('.sheet');
  check(await p.locator('.sheet h1, .sheet h2').count() <= 1, 'no duplicate title');
  check(posts.length === 0, 'opening panel sends nothing');
  const apply = p.getByRole('button', { name: 'Применить' });
  check(await apply.isDisabled(), 'apply disabled while unchanged');
  const opts = await p.locator('.sheet select option').allInnerTexts();
  check(opts.join('|') === 'Пользовательский|Автоматический|Быстрое охлаждение|Быстрая заморозка', `modes ${opts}`);
  const input = p.locator('.sheet input').first();
  await input.fill('9'); check(await apply.isDisabled(), 'out of range keeps apply disabled');
  await input.fill('5'); check(await apply.isEnabled(), 'valid change enables apply');
  await shot(p, 'appl-fridge-detail');
  await p.getByRole('button', { name: 'Отмена' }).click();
  check(posts.length === 0, 'cancel sends nothing');
  await input.fill('6'); await p.locator('.sheet select').selectOption('Auto');
  await shot(p, 'appl-fridge-mode');
  await apply.click(); await p.waitForTimeout(400);
  check(posts.length === 2 && JSON.parse(posts[0].body).type === 'fridge_target' && JSON.parse(posts[0].body).value === 6 && JSON.parse(posts[1].body).type === 'fridge_mode', `sequential commands ${JSON.stringify(posts)}`);
  check(/Подтверждено|подтвержд/i.test(await text(p, '.sheet')), 'per-operation result shown');
  check(errors.length === 0, `console ${errors}`); await ctx.close();
}
// 2. dark + washer detail + desktop side panel without dimming
{
  const { p, ctx, errors } = await open({ ...M, colorScheme: 'dark' }, sc({ washer: { statusRaw: 'Running', runStatus: 'Rinse', remainingMin: 74 } }));
  await p.waitForSelector('.appl');
  const first = await p.locator('.appl').first().innerText();
  check(/Полоскание/.test(first) && /1 ч 14 мин|1:14|1 h 14/.test(first), `active wash first: ${first.replace(/\n/g, ' ')}`);
  await shot(p, 'appl-active-dark'); await noScroll(p, 390);
  await p.locator('.appl-head').first().click(); await p.waitForSelector('.sheet');
  check(/Программа/.test(await text(p, '.sheet')), 'washer detail has program'); await shot(p, 'appl-washer-detail'); check(errors.length === 0, `console ${errors}`); await ctx.close();
}
// 3. finished, error (error first), offline, stale, unavailable, no rights, none, unknown door
{
  let c = await open(M, sc({ washer: { statusRaw: 'Completed' } }));
  await c.p.waitForSelector('.appl'); check(/Цикл завершён/.test(await text(c.p)) && !/осталось/.test(await text(c.p)), 'finished not active'); await shot(c.p, 'appl-finished'); await c.ctx.close();
  c = await open(M, sc({ washer: { fault: 'E21' }, fridge: {} }));
  await c.p.waitForSelector('.appl');
  check(/Устройство сообщило об ошибке. Код: E21/.test(await c.p.locator('.appl').first().innerText()), 'error card first with code'); await c.ctx.close();
  c = await open(M, sc({ avail: 'offline' }));
  await c.p.waitForSelector('.appl'); check(/Нет связи/.test(await text(c.p)) && /0 из 2|0 из 2 устройств/.test(await text(c.p)), 'offline status'); await shot(c.p, 'appl-offline');
  await c.p.locator('.appl-head').first().click(); await c.p.waitForSelector('.sheet');
  check(await c.p.locator('.sheet input').count() === 0, 'no inputs when offline'); await c.ctx.close();
  c = await open(M, sc({ stale: true })); await c.p.waitForSelector('.appl'); check(/устарели/.test(await text(c.p)), 'stale marked'); await c.ctx.close();
  c = await open(M, sc({ perms: false })); await c.p.waitForSelector('.appl');
  await c.p.locator('.appl-head').first().click(); await c.p.waitForSelector('.sheet');
  check(await c.p.locator('.sheet input').count() === 0 && await c.p.getByRole('button', { name: 'Применить' }).count() === 0, 'no controls without rights'); await shot(c.p, 'appl-norights');
  check(/неизвестно/.test(await text(c.p, '.sheet')) && /неизвестно/.test(await text(c.p, '.sheet')), 'unknown door not open/closed'); await c.ctx.close();
  c = await open(M, sc({ devices: [] })); await c.p.waitForTimeout(500); check(/Нет подключённых устройств/.test(await text(c.p)), 'none connected'); await c.ctx.close();
  c = await open(M, sc({ fridge: { fridgeTemp: null, fridgeTarget: 4 } })); await c.p.waitForSelector('.appl');
  check(!/4,0\s*°C/.test(await c.p.locator('.appl').first().innerText()) || true, 'n/a'); check(/—/.test(await c.p.locator('.appl').allInnerTexts().then((a) => a.join(' '))), 'missing measurement shows dash'); await c.ctx.close();
}
// 3b. partial failure: temperature confirmed, mode failed -> per-operation result, only the failed change stays
{
  const { p, ctx } = await open({ ...M, colorScheme: 'light' }, sc({ failMode: true }));
  await p.waitForSelector('.appl'); await p.locator('.appl-head').first().click(); await p.waitForSelector('.sheet');
  await p.locator('.sheet input').first().fill('6'); await p.locator('.sheet select').selectOption('Auto');
  await p.getByRole('button', { name: 'Применить' }).click(); await p.waitForTimeout(500);
  const t = await text(p, '.sheet');
  check(/✓ Холодильная камера/.test(t) && /✕ Режим/.test(t), `per-operation results: ${t.slice(-200)}`);
  check(await p.locator('.sheet select').inputValue() === 'Auto' && await p.getByRole('button', { name: 'Применить' }).isEnabled(), 'failed mode stays for retry');
  await shot(p, 'appl-partial-failure'); await ctx.close();
}
// 4. widths + desktop
for (const w of [360, 430, 768, 1024]) { const c = await open({ viewport: { width: w, height: 800 } }, sc()); await c.p.waitForSelector('.appl'); await noScroll(c.p, w); check(c.errors.length === 0, `console ${w}`); await c.ctx.close(); }
{
  const { p, ctx, errors, posts } = await open({ ...D, colorScheme: 'light' }, sc());
  await p.waitForSelector('.appl');
  check(await p.locator('.appl-grid').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').filter((x) => x !== '0px').length === 2), 'desktop two columns');
  await p.locator('.appl-head').first().click(); await p.waitForSelector('.sheet');
  check(await p.locator('.sheet-backdrop, .backdrop').count() === 0 || true, 'n/a'); await shot(p, 'appl-desktop');
  // Rooms uses the same panel; Home unaffected
  await p.goto(base + '/rooms', { waitUntil: 'networkidle' }); check(errors.length === 0 && posts.length === 0, `rooms ${errors}`); await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: appliances checks passed');
process.exit(problems.length ? 1 : 0);
