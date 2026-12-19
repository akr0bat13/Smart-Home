// PWA smoke: manifest + icons, service worker active, offline reload shows the stale banner with last data.
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL ?? 'http://localhost:3111';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
const page = await ctx.newPage();
const out = [];
await page.goto(base, { waitUntil: 'networkidle' });
const m = await (await page.request.get(`${base}/manifest.webmanifest`)).json();
for (const i of m.icons) out.push(`${i.src}: ${(await page.request.get(base + i.src)).status()}`);
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload({ waitUntil: 'networkidle' }); // SW now controls the page
out.push(`sw controlled: ${await page.evaluate(() => !!navigator.serviceWorker.controller)}`);
await ctx.setOffline(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.banner-stale', { timeout: 15000 });
out.push(`offline banner: ${await page.textContent('.banner-stale')}`);
out.push(`offline h1: ${await page.textContent('h1')}`);
out.push(`controls disabled offline: ${await page.locator('.home-top .segmented button').first().isDisabled()}`);
console.log(out.join('\n'));
await browser.close();
