// PWA smoke: manifest + icons, service worker active, offline reload shows the stale banner with last data.
import { chromium } from 'playwright-core';
import { signIn } from './auth.mjs';

const base = process.env.BASE_URL ?? 'http://localhost:3111';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await signIn(await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' }));
const page = await ctx.newPage();
const out = [];
await page.goto(base, { waitUntil: 'networkidle' });
const m = await (await page.request.get(`${base}/manifest.webmanifest`)).json();
for (const i of m.icons) out.push(`${i.src}: ${(await page.request.get(base + i.src)).status()}`);
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload({ waitUntil: 'networkidle' }); // SW now controls the page
out.push(`sw controlled: ${await page.evaluate(() => !!navigator.serviceWorker.controller)}`);
// Already open session loses the network: last data stays with the stale banner and controls are disabled.
await page.waitForSelector('h1:visible');
await ctx.setOffline(true);
await page.evaluate(() => dispatchEvent(new Event('offline')));
await page.waitForSelector('.banner-stale', { timeout: 15000 });
out.push(`offline banner: ${await page.textContent('.banner-stale')}`);
out.push(`offline h1: ${await page.textContent('h1')}`);
// A cold start without the server never shows private data: the session cannot be confirmed (decision RC2: no cached home before sign-in is confirmed).
await page.reload({ waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Повторить' }).waitFor({ timeout: 15000 });
out.push(`cold offline start: retry screen, home visible = ${await page.locator('.tabbar').count() > 0}`);
console.log(out.join('\n'));
await browser.close();
