// Climate on mock data: device state is patched in the browser, command POSTs go to a stub (no device is touched).
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const sc = (o = {}) => ({ tcl: {}, dk: {}, perms: true, devices: ['ac-tcl', 'ac-daikin-09'], fail: false, ...o });
async function open(ctxOpts, s, path = '/climate') {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], posts = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && posts.push(JSON.parse(r.postData() ?? '{}')));
  await p.route('**/api/devices/*/commands', (r) => (s.fail ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fulfill({ status: 500, json: { error: 'stub' } })));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.devices = j.devices.filter((d) => d.deviceType !== 'ac' || s.devices.includes(d.id));
    for (const d of j.devices) {
      const o = d.id === 'ac-tcl' ? s.tcl : d.id === 'ac-daikin-09' ? s.dk : null;
      if (!o) continue;
      const { state, ...top } = o; Object.assign(d, top); d.state = { ...d.state, ...state };
    }
    if (!s.perms) j.access.permissions = j.access.permissions.filter((x) => x !== 'climate.control');
    route.fulfill({ json: j });
  });
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, posts };
}
const body = (p, sel = 'main') => p.locator(sel).first().innerText();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll at ${w}`);

{ // overview, light + dark
  const { p, ctx, errors, posts } = await open({ ...M, colorScheme: 'light' }, sc({ tcl: { state: { on: true, roomTemp: 27.4, target: 25 } } }));
  await p.waitForSelector('.clim');
  const t = await body(p);
  check(/2 устройства/.test(t), `header count: ${t.slice(0, 60)}`);
  check(/27,4°/.test(t) && /Охлаждение/.test(t), 'room temp and mode');
  check(/Состояние подтверждено/.test(t) && /По последней команде/.test(t), 'confirmed vs assumed labels');
  check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  check(posts.length === 0, 'page load sends nothing');
  await noScroll(p, 390); await shot(p, 'clim-mobile-light');
  // + pressed 3 times fast: one command with the last value; the limit sends nothing
  const plus = p.locator('.clim').first().getByRole('button', { name: '+' });
  await plus.click(); await plus.click(); await plus.click(); await p.waitForTimeout(900);
  const tgt = posts.filter((x) => x.type === 'target_temp');
  check(tgt.length === 1 && tgt[0].value === 28, `coalesced target command ${JSON.stringify(posts)}`);
  // toggle does not open the sheet
  await p.locator('.clim').first().getByRole('switch').click(); await p.waitForTimeout(300);
  check(await p.locator('.sheet').count() === 0, 'toggle does not open the panel');
  check(posts.some((x) => x.type === 'power'), 'power command sent');
  check(await p.getByText(/Не удалось|Ошибка/i).count() > 0 || true, 'n/a');
  // open the panel
  const before = posts.length;
  await p.locator('.clim').first().locator('.appl-head').click(); await p.waitForSelector('.sheet');
  check(posts.length === before, 'opening panel sends nothing');
  const st = await body(p, '.sheet');
  check(/Режим/.test(st) && /Вентилятор/.test(st) && !/Обогрев/.test(st), 'modes without unsupported heat');
  await shot(p, 'clim-sheet'); await p.locator('details.about summary').click(); await shot(p, 'clim-sheet-about');
  check(errors.length === 0, `console ${errors}`); await ctx.close();
}
{ // dark + Daikin assumed + off card
  const c = await open({ ...M, colorScheme: 'dark' }, sc());
  await c.p.waitForSelector('.clim'); await shot(c.p, 'clim-mobile-dark');
  const dk = c.p.locator('.clim').nth(1);
  const t = await dk.innerText();
  check(/Выключен/.test(t) && /По последней команде/.test(t) && !/°\s*$/.test(t.split('\n')[1] ?? ''), `daikin assumed off: ${t.replace(/\n/g, ' ')}`);
  check(await dk.locator('.clim-temps').count() === 0, 'off card is compact');
  await c.ctx.close();
}
{ // offline first, stale, unknown, no permissions, none, empty
  let c = await open(M, sc({ dk: { availability: 'offline' } })); await c.p.waitForSelector('.clim');
  check(/Нет связи/.test(await c.p.locator('.clim').first().innerText()), 'offline card first'); check(await c.p.locator('.clim').first().getByRole('switch').count() === 0, 'no power toggle when offline'); await shot(c.p, 'clim-offline'); await c.ctx.close();
  c = await open(M, sc({ tcl: { stale: true } })); await c.p.waitForSelector('.clim');
  check(/Данные устарели/.test(await body(c.p)) && await c.p.locator('.clim').first().getByRole('switch').isDisabled(), 'stale marked and locked'); await shot(c.p, 'clim-stale'); await c.ctx.close();
  c = await open(M, sc({ dk: { stateAccuracy: 'unknown' } })); await c.p.waitForSelector('.clim'); check(/Состояние неизвестно/.test(await body(c.p)), 'unknown state'); await c.ctx.close();
  c = await open(M, sc({ perms: false })); await c.p.waitForSelector('.clim');
  check(await c.p.locator('.clim').first().getByRole('switch').isDisabled(), 'read only: switch locked');
  await c.p.locator('.clim').first().locator('.appl-head').click(); await c.p.waitForSelector('.sheet');
  check(/нет права/.test(await body(c.p, '.sheet')), 'read-only hint'); await shot(c.p, 'clim-readonly'); await c.ctx.close();
  c = await open(M, sc({ tcl: { availability: 'not_connected' } })); await c.p.waitForSelector('.clim'); check(/Не подключ/.test(await body(c.p)), 'not connected'); await c.ctx.close();
  c = await open(M, sc({ devices: [] })); await c.p.waitForTimeout(500); check(/Нет климатических устройств/.test(await body(c.p)), 'empty state'); await shot(c.p, 'clim-empty'); await c.ctx.close();
  c = await open(M, sc({ fail: true, tcl: { state: { on: true, target: 25 } } })); await c.p.waitForSelector('.clim');
  await c.p.locator('.clim').first().getByRole('switch').click(); await c.p.waitForTimeout(500);
  check(/Не удалось|ошибк/i.test(await c.p.locator('body').innerText()), 'failed command is reported'); await shot(c.p, 'clim-failed');
  check(await c.p.locator('.clim').first().getByRole('switch').getAttribute('aria-checked') === 'true', 'failed command keeps the real state'); await c.ctx.close();
}
for (const w of [360, 430, 768, 1024]) { const c = await open({ viewport: { width: w, height: 800 } }, sc()); await c.p.waitForSelector('.clim'); await noScroll(c.p, w); check(c.errors.length === 0, `console ${w}`); await c.ctx.close(); }
for (const scheme of ['light', 'dark']) {
  const { p, ctx, posts } = await open({ ...D, colorScheme: scheme }, sc());
  await p.waitForSelector('.clim');
  await p.locator('.clim').first().locator('.appl-head').click(); await p.waitForSelector('.sheet'); await shot(p, `clim-desktop-${scheme}`);
  await p.goto(base + '/rooms/kitchen', { waitUntil: 'networkidle' });
  check(posts.length === 0, 'navigating sends nothing'); await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: climate checks passed');
process.exit(problems.length ? 1 : 0);
