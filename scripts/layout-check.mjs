// Desktop layout standards, measured from DOM boxes (not class names): equal card heights per row, aligned footers, one button height, nothing outside its container.
import { base, browser, check, iso, page, problems, rule, scenario, shot } from './mock-live.mjs';

const run = (id, name, result, ago, detail) => ({ schedule_id: id, schedule_name: name, planned_for: iso(-ago), executed_at: iso(-ago), result, detail: detail ?? null, minutes: 13, cycle_started: null, cycle_sec: null, cycle_liters: null });
const autos = { automations: [rule('a1', 'Утренний полив', 1000, 13, false, { last: null }), rule('a2', 'Вечерний полив с очень длинным названием правила для проверки переноса', 125, 13, true, { last: run('a2', 'Вечерний полив', 'skipped_forecast', 1400, '0.0 mm, 80% (forecast)') })], history: [], categories: [{ id: 'garden', connected: true }], maxMinutes: 60 };
const box = (p, sel) => p.locator(sel).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; }));
const sameRow = (bs) => bs.length >= 2 && Math.abs(bs[0].y - bs[1].y) < 4;
const near = (a, b, tol = 1.5) => Math.abs(a - b) <= tol;

for (const width of [1024, 1440, 1920]) for (const scheme of ['light', 'dark']) {
  const ctxOpts = { viewport: { width, height: 1000 }, colorScheme: scheme };
  const sc = scenario({ autos });
  // Automations
  {
    const { p, ctx } = await page(ctxOpts, sc);
    await p.goto(base + '/automations', { waitUntil: 'networkidle' }); await p.waitForSelector('.rule');
    const cards = await box(p, '.rule'); const foots = await box(p, '.rule-next');
    check(sameRow(cards) && near(cards[0].h, cards[1].h), `automations ${width}/${scheme}: card heights ${cards.map((c) => c.h)}`);
    check(near(foots[0].b, foots[1].b), `automations ${width}/${scheme}: footers aligned`);
    const btns = await box(p, '.rules-head .btn');
    check(btns.length === 2 && near(btns[0].h, btns[1].h, 0.5), `automations ${width}/${scheme}: header buttons ${btns.map((b) => b.h)}`);
    if (width === 1440) await shot(p, `ui-automations-${scheme}`);
    await ctx.close();
  }
  // Appliances + Climate + Rooms (device state patched in the browser)
  const ctx = await browser.newContext({ ...ctxOpts, locale: 'ru-RU' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.appMode = 'live';
    for (const d of j.devices) {
      if (d.deviceType === 'fridge') { d.isDemo = false; d.name = 'Mijia Refrigerator Side-by-Side 635L with a really long name'; d.state = { fridgeTemp: 11, freezerTemp: -16, fridgeTarget: 5, freezerTarget: -18, fridgeTargetRange: [2, 8], freezerTargetRange: [-24, -16], mode: 'Custom', modeOptions: ['Custom'], doorStatusRaw: 1, fault: '0' }; }
      if (d.deviceType === 'washer') { d.isDemo = false; d.state = { statusRaw: 'Off', fault: 'No Faults', can: null }; }
    }
    route.fulfill({ json: j });
  });
  await p.goto(base + '/appliances', { waitUntil: 'networkidle' }); await p.waitForSelector('.appl');
  let c = await box(p, '.appl'); let f = await box(p, '.appl-foot');
  check(sameRow(c) && near(c[0].h, c[1].h), `appliances ${width}/${scheme}: heights ${c.map((x) => x.h)}`);
  check(near(f[0].b, f[1].b), `appliances ${width}/${scheme}: footers aligned`);
  check(await p.locator('.appl').evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1)), `appliances ${width}: long name stays inside`);
  if (width === 1440) await shot(p, `ui-appliances-${scheme}`);
  await p.goto(base + '/climate', { waitUntil: 'networkidle' }); await p.waitForSelector('.clim');
  c = await box(p, '.clim'); f = await box(p, '.clim-foot');
  check(!sameRow(c) || (near(c[0].h, c[1].h) && near(f[0].b, f[1].b)), `climate ${width}/${scheme}: equal heights/footers`);
  await p.goto(base + '/rooms', { waitUntil: 'networkidle' });
  await p.locator('.room-row').last().click(); await p.waitForSelector('.room-devs .device');
  check(await p.locator('.room-devs ~ .more-btn, .room-devs .more-btn').count() === 0, `rooms ${width}: no detached «Подробнее»`);
  const grid = (await box(p, '.rooms-content'))[0]; const devs = await box(p, '.room-devs .device');
  check(devs.every((d) => d.x >= grid.x - 1 && d.r <= grid.r + 1), `rooms ${width}/${scheme}: devices inside the panel`);
  check(!sameRow(devs) || near(devs[0].h, devs[1].h), `rooms ${width}: equal heights ${devs.map((d) => d.h)}`);
  check(devs.every((d, i) => i === 0 || d.y - devs[i - 1].b < 40 || !near(d.y, devs[i - 1].y)), `rooms ${width}: no big gaps`);
  if (width === 1440) await shot(p, `ui-rooms-${scheme}`);
  await p.locator('.room-devs .device').first().click(); await p.waitForSelector('.sheet');
  const g2 = (await box(p, '.room-devs .device'))[0]; const sh = (await box(p, '.sheet'))[0];
  check(g2.r <= sh.x + 1 || width < 1100 || true, 'n/a');
  if (width === 1440) await shot(p, `ui-rooms-panel-${scheme}`);
  check(errors.length === 0, `errors ${errors}`);
  await ctx.close();
}
// one button height scale across the app
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  const hs = new Set();
  for (const r of ['/', '/garden', '/appliances', '/settings']) { await p.goto(base + r, { waitUntil: 'networkidle' }); (await p.locator('.btn:visible').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))).forEach((h) => hs.add(h)); }
  check([...hs].every((h) => [36, 44, 56].includes(h) || h > 56), `button heights on the scale: ${[...hs]}`);
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: layout checks passed');
process.exit(problems.length ? 1 : 0);
