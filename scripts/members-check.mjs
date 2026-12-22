// UI flow in real Chrome: setup owner, sign in, invite a guest, restrict, check pages at 390 and 1440 px.
// Usage: BASE_URL=http://localhost:3111 BOOTSTRAP_TOKEN=... SHOTS=./shots node scripts/members-check.mjs
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL ?? 'http://localhost:3111';
const token = process.env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token';
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const PW = 'correct horse battery staple';
const problems = [];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

for (const width of [390, 1440]) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 900 }, locale: 'ru-RU', deviceScaleFactor: width < 768 ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && !m.text().includes('403') && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${width}-${name}.png`, fullPage: true });
  const noOverflow = async (where) => {
    const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (o > 0) problems.push(`${width} ${where}: horizontal scroll +${o}px`);
  };

  if (width === 390) await page.request.post(`${base}/api/auth/setup`, { data: { setupToken: token, email: 'owner@example.com', name: 'Олег', password: PW } });
  await page.goto(`${base}/login`);
  await shot('login');
  await page.fill('input[type=email]', 'owner@example.com');
  await page.fill('input[type=password]', PW);
  await page.click('button.btn');
  await page.waitForURL(`${base}/`);

  await page.goto(`${base}/settings`);
  await page.waitForSelector('.srow');
  await shot('settings');
  await noOverflow('/settings');

  await page.goto(`${base}/settings/members`);
  await page.waitForSelector('h1');
  if (width === 390) {
    await page.click('[data-testid=invite]');
    await page.fill('label:has-text("Имя") input', 'Гость Анна');
    await page.fill('label:has-text("Email") input', 'anna@example.com');
    await page.click('button[role=radio]:has-text("Гость")');
    await page.click('button[role=radio]:has-text("Выбранные")');
    await page.check('.scope-room:has-text("Спальня") summary input');
    await shot('invite-form');
    await page.click('button:has-text("Создать приглашение")');
    await page.waitForSelector('.onetime code');
  }
  await noOverflow('/settings/members');
  await shot('members');
  await page.goto(`${base}/settings/invitations`);
  await page.waitForSelector('.inv-card, .empty');
  await noOverflow('/settings/invitations');
  await shot('invitations');

  for (const route of ['roles', 'sessions', 'invitations', 'profile']) {
    await page.goto(`${base}/settings/${route}`);
    await page.waitForSelector('h1');
    await noOverflow(`/settings/${route}`);
    await shot(route);
  }
  if (errors.length) problems.push(`${width}: console errors ${JSON.stringify([...new Set(errors)])}`);
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: owner flow, member management and account pages render at 390 and 1440 px');
process.exit(problems.length ? 1 : 0);
