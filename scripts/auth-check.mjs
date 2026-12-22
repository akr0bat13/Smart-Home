// Auth guard in real Chrome against the test server (BOOTSTRAP_TOKEN=test-bootstrap-token). No device is touched.
import { chromium } from 'playwright-core';
import { signIn } from './auth.mjs';
const base = process.env.BASE_URL ?? 'http://localhost:3111';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
const check = (c, m) => c || problems.push(m);
const open = async (opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', ...opts }); const p = await ctx.newPage(); const reqs = []; p.on('request', (r) => r.url().includes('/api/') && reqs.push(new URL(r.url()).pathname)); return { ctx, p, reqs }; };
const hasShell = (p) => p.locator('.tabbar, .sidebar, .home, [data-testid=bell]').count();

// 1. First launch without a session: only the login screen, no private request, no flash of the shell.
{
  const { ctx, p, reqs } = await open();
  const seen = []; await p.exposeFunction('seen', (n) => seen.push(n));
  await p.addInitScript(() => new MutationObserver(() => { if (document.querySelector('.tabbar')) window.seen(1); }).observe(document, { childList: true, subtree: true }));
  await p.goto(`${base}/`, { waitUntil: 'networkidle' });
  check(p.url().endsWith('/login'), `anonymous / redirects to /login, got ${p.url()}`);
  check(await p.locator('input[type=password]').count() === 1, 'login form is shown');
  check(await hasShell(p) === 0 && seen.length === 0, 'no app shell for anonymous (not even for a frame)');
  check(!reqs.some((r) => /snapshot|stream|members|live/.test(r)), `no private API request before sign-in: ${[...new Set(reqs)]}`);
  await p.goto(`${base}/settings/members`, { waitUntil: 'networkidle' }); check(p.url().endsWith('/login'), 'deep link goes to login');
  await ctx.close();
}
// 2. Stale cache of another user is never shown; sign-in then logout clears everything.
{
  const { ctx, p } = await open();
  await p.addInitScript(() => localStorage.setItem('sh.snapshot', JSON.stringify({ snapshot: { access: { permissions: [] }, devices: [{ id: 'secret' }] }, savedAt: Date.now(), userId: 'someone-else' })));
  await p.goto(`${base}/`, { waitUntil: 'networkidle' });
  check(await hasShell(p) === 0, 'cached snapshot of another user is not rendered');
  await signIn(ctx, base);
  await p.goto(`${base}/`, { waitUntil: 'networkidle' }); await p.waitForSelector('h1:visible');
  check(!(await p.evaluate(() => localStorage.getItem('sh.snapshot') ?? '')).includes('secret'), 'foreign cache is replaced after sign-in');
  await p.goto(`${base}/settings/profile`, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Выйти' }).click(); await p.waitForURL('**/login');
  check(await p.evaluate(() => localStorage.getItem('sh.snapshot')) === null, 'logout clears the offline copy');
  check(await hasShell(p) === 0, 'logout shows only login');
  await p.goBack().catch(() => {}); await p.waitForTimeout(500); check(await hasShell(p) === 0, 'Back after logout does not reopen the app');
  await ctx.close();
}
// 3. Expired session mid-use: a 401 from any private route returns to login and drops data.
{
  const { ctx, p } = await open(); await signIn(ctx, base);
  await p.goto(`${base}/`, { waitUntil: 'networkidle' }); await p.waitForSelector('h1:visible');
  await p.route('**/api/snapshot', (r) => r.fulfill({ status: 401, json: { error: 'unauthenticated' } }));
  await p.evaluate(() => dispatchEvent(new Event('focus'))); await p.reload({ waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForURL('**/login', { timeout: 8000 }).catch(() => {});
  check(p.url().endsWith('/login') && await hasShell(p) === 0, `expired session returns to login (${p.url()})`);
  await ctx.close();
}
// 4. Server unreachable on first launch: no demo, a retry screen.
{
  const { ctx, p } = await open();
  await p.route('**/api/**', (r) => r.abort());
  await p.goto(`${base}/`, { waitUntil: 'networkidle' });
  check(await hasShell(p) === 0 && await p.getByRole('button', { name: 'Повторить' }).count() === 1, 'unreachable server: retry screen, no data');
  await ctx.close();
}
// 5. Direct API calls without a cookie.
{
  const { ctx } = await open();
  for (const u of ['snapshot', 'members', 'live/weather', 'audit', 'integrations', 'invitations', 'stream']) {
    const r = await ctx.request.get(`${base}/api/${u}`); check(r.status() === 401, `GET /api/${u} anonymous -> ${r.status()}`);
  }
  await ctx.close();
}
await browser.close();
if (problems.length) { console.error(`FAILED:\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log('OK: auth guard, cache isolation, logout, expiry, offline, anonymous API');
