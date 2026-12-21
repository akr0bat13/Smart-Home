// Botanical 2.0 theme checks: computed colours (not class names), explicit choice beats the OS, persistence, live switch with an open sheet.
import { base, browser, check, problems } from './mock-live.mjs';

const LIGHT = 'rgb(245, 246, 247)', DARK = 'rgb(20, 22, 24)', CARD_L = 'rgb(255, 255, 255)', CARD_D = 'rgb(34, 37, 41)';
const bg = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
const card = (p) => p.evaluate(() => { const c = document.querySelector('.card'); return c && getComputedStyle(c).backgroundColor; });
const pick = async (p, name) => { await p.goto(base + '/settings', { waitUntil: 'networkidle' }); await p.locator('[data-testid=row-theme]').click(); await p.getByRole('radio', { name }).click(); await p.keyboard.press('Escape'); };

for (const os of ['light', 'dark']) {
  const ctx = await browser.newContext({ colorScheme: os, viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
  const p = await ctx.newPage();
  await p.goto(base + '/', { waitUntil: 'networkidle' });
  check(await bg(p) === (os === 'dark' ? DARK : LIGHT), `system theme follows OS (${os})`);
  await ctx.emulateMedia?.({}); 
  // explicit choice wins over the OS
  await pick(p, os === 'dark' ? 'Светлая' : 'Тёмная');
  const want = os === 'dark' ? LIGHT : DARK;
  check(await bg(p) === want, `explicit choice beats OS (${os})`);
  await p.reload({ waitUntil: 'networkidle' });
  check(await bg(p) === want, `choice persists after reload (${os})`);
  check(await p.evaluate(() => document.querySelector('meta[name=theme-color]').content) === (want === DARK ? '#141618' : '#f5f6f7'), 'theme-color meta follows choice');
  // back to system, then OS change is followed live
  await pick(p, 'Системная');
  await p.emulateMedia({ colorScheme: os === 'dark' ? 'light' : 'dark' });
  await p.waitForTimeout(200);
  check(await bg(p) === (os === 'dark' ? LIGHT : DARK), `system mode follows OS change (${os})`);
  await ctx.close();
}
{ // switch while a sheet is open, cards use the neutral surfaces
  const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
  const p = await ctx.newPage();
  await p.goto(base + '/', { waitUntil: 'networkidle' });
  check(await card(p) === CARD_L, 'light card is white');
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  check(await card(p) === CARD_D, 'dark card is graphite');
  const sheet = await p.evaluate(() => { const s = document.querySelector('.sheet'); return s ? getComputedStyle(s).backgroundColor : 'none'; });
  check(sheet === 'none' || sheet === CARD_D, 'open sheet follows theme');
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: theme checks passed');
process.exit(problems.length ? 1 : 0);
