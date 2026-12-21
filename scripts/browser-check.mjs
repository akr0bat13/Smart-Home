// Smoke test in real Chrome: every route at 5 widths x 2 themes. Fails on console errors or horizontal scroll.
// Usage: BASE_URL=http://localhost:3111 SHOTS=/path node scripts/browser-check.mjs
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL ?? 'http://localhost:3111';
const shots = process.env.SHOTS;
const widths = [360, 390, 430, 768, 1024, 1440];
const routes = ['/', '/rooms', '/rooms/living', '/climate', '/energy', '/garden', '/appliances', '/security', '/automations', '/settings', '/more'];
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
for (const theme of ['light', 'dark']) {
  for (const width of widths) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 900 }, colorScheme: theme, deviceScaleFactor: width < 768 ? 2 : 1, locale: 'ru-RU' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      await page.waitForSelector('h1');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 0) problems.push(`${theme} ${width} ${route}: horizontal scroll +${overflow}px`);
      if (shots && (theme === 'light' || width === 390 || width === 1440)) {
        await page.screenshot({ path: `${shots}/${theme}-${width}-${route === '/' ? 'home' : route.slice(1).replace('/', '-')}.png`, fullPage: true });
      }
    }
    if (errors.length) problems.push(`${theme} ${width}: console errors ${JSON.stringify([...new Set(errors)])}`);
    await ctx.close();
  }
}
// Behaviour: the water sheet opens without sending a command; "More" stays active inside its sub-sections; no Demo/Live UI.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const posts = [];
  page.on('request', (r) => r.method() === 'POST' && posts.push(r.url()));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  if (await page.locator('.quick-action').count()) {
    await page.click('.quick-action'); await page.waitForSelector('.sheet');
    if (posts.some((u) => u.includes('/commands'))) problems.push('water sheet sent a command on open');
    await page.keyboard.press('Escape');
  }
  await page.goto(base + '/climate', { waitUntil: 'networkidle' });
  if (!(await page.locator('.tabbar a.active', { hasText: 'Ещё' }).count())) problems.push('More tab not active on /climate');
  if (await page.locator('text=/Demo|Демо/i').count()) problems.push('Demo text visible in the UI');
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : `OK: ${routes.length} routes x ${widths.length} widths x 2 themes, no console errors, no horizontal scroll`);
process.exit(problems.length ? 1 : 0);
