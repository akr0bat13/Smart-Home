// Garden behaviour on mock data (see mock-live.mjs): no request ever reaches a device.
import { base, browser, check, D, M, page, problems, scenario, shot } from './mock-live.mjs';


for (const theme of ['light', 'dark']) {
  const { p, ctx, errors, posts } = await page({ ...M, colorScheme: theme }, scenario());
  await p.goto(base + '/garden', { waitUntil: 'networkidle' });
  await p.waitForSelector('.g-control');
  check(await p.locator('.g-state', { hasText: 'Выключен' }).count(), `${theme}: idle state missing`);
  check(await p.locator('.g-battery', { hasText: '86%' }).count(), `${theme}: battery missing`);
  check(await p.locator('.g-weather', { hasText: 'Дождь не ожидается' }).count(), `${theme}: no-rain line missing`);
  check(await p.locator('.g-next .next').count() === 2 && await p.locator('.g-next .next:visible').count() === 1, `${theme}: next-run list wrong on mobile`);
  check(await p.locator('.g-water', { hasText: '24,5' }).count(), `${theme}: water use missing`);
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
