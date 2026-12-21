// Android shell behaviour in real Chrome, no phone: window insets (what Capacitor injects), the single Back handler, Bottom Sheet standard.
// NOT a substitute for a device test: native WebView insets and the hardware Back gesture are checked by hand on the phone.
import { base, browser, check, M, page, problems, scenario, shot } from './mock-live.mjs';

const back = (p) => p.evaluate(() => { const e = new CustomEvent('sh:back', { detail: {} }); dispatchEvent(e); return e.detail.result; });
const settle = (p) => p.waitForTimeout(350);
const TOP = 40, BOTTOM = 24; // typical phone: status bar 40 css px, gesture bar 24

async function insets(p, on) {
  await p.evaluate(([on, t, b]) => { const s = document.documentElement.style; if (on) { s.setProperty('--safe-area-inset-top', `${t}px`); s.setProperty('--safe-area-inset-bottom', `${b}px`); } else { s.removeProperty('--safe-area-inset-top'); s.removeProperty('--safe-area-inset-bottom'); } }, [on, TOP, BOTTOM]);
}

// 1. Safe area on every shell screen, both themes: nothing under the status bar, nothing padded twice, tab bar clear of the gesture bar.
for (const scheme of ['light', 'dark']) {
  const { p, ctx } = await page({ ...M, colorScheme: scheme }, scenario());
  for (const path of ['/', '/rooms', '/garden', '/appliances', '/automations', '/settings', '/settings/profile', '/settings/members', '/settings/members/invite', '/settings/integrations', '/more']) {
    await p.goto(base + path, { waitUntil: 'networkidle' });
    await p.waitForSelector('h1:visible');
    await insets(p, true);
    const m = await p.evaluate(() => {
      const els = [...document.querySelectorAll('main h1, main button, main a, .banners button, main [role=button]')].filter((e) => e.getBoundingClientRect().height > 0);
      const top = Math.min(...els.map((e) => e.getBoundingClientRect().top));
      const tab = document.querySelector('.tabbar'); const tr = tab?.getBoundingClientRect();
      const lastTab = tab && [...tab.querySelectorAll('a')].map((a) => a.getBoundingClientRect().bottom);
      return { top, tabH: tr?.height, tabBottomGap: tr && lastTab ? Math.round(tr.bottom - Math.max(...lastTab)) : null, banners: document.querySelector('.banners')?.getBoundingClientRect().height };
    });
    check(m.top >= TOP, `${scheme} ${path}: content starts at ${Math.round(m.top)}px, under the ${TOP}px status bar`);
    check(m.top <= TOP + 48, `${scheme} ${path}: content starts at ${Math.round(m.top)}px, looks double padded`);
    check(m.banners >= TOP - 1 && m.banners <= TOP + 40, `${scheme} ${path}: top strip ${m.banners}px`);
    if (m.tabBottomGap !== null) check(m.tabBottomGap >= BOTTOM - 1, `${scheme} ${path}: tab icons only ${m.tabBottomGap}px above the gesture bar`);
    if (path === '/' || path === '/settings') await shot(p, `safearea-${scheme}-${path === '/' ? 'home' : 'settings'}`);
    await insets(p, false);
    const plain = await p.evaluate(() => document.querySelector('.banners').getBoundingClientRect().height);
    check(plain === 0, `${scheme} ${path}: without insets the top strip must collapse (${plain}px)`);
  }
  await ctx.close();
}
// 1b. Login screen (anonymous) respects insets too.
{
  const ctx = await browser.newContext({ ...M }); // signed in by the helper: drop the cookies for the login screen
  await ctx.clearCookies(); const p = await ctx.newPage();
  await p.goto(`${base}/login`, { waitUntil: 'networkidle' }); await insets(p, true);
  const top = await p.evaluate(() => document.querySelector('.auth-card').getBoundingClientRect().top);
  check(top >= TOP, `login card under the status bar (${top}px)`);
  await shot(p, 'safearea-login'); await ctx.close();
}

// 2. Bottom sheet standard: sticky header, 48px close target, long title, drag only from the header, scrolling never closes.
{
  const { p, ctx } = await page({ viewport: { width: 390, height: 520 } }, scenario());
  await p.goto(`${base}/garden`, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /Включить полив|полив/i }).first().click().catch(() => {});
  await p.waitForSelector('.sheet', { timeout: 5000 }).catch(() => problems.push('garden sheet did not open'));
  if (await p.locator('.sheet').count()) {
    const c = await p.locator('.sheet-close').boundingBox();
    check(c.width >= 48 && c.height >= 48, `close target ${c.width}x${c.height} < 48`);
    const icon = await p.locator('.sheet-close svg').boundingBox();
    check(icon.width >= 20 && icon.width <= 24, `close icon ${icon.width}px not in 20-24`);
    check(await p.locator('.sheet-close').getAttribute('aria-label') === 'Закрыть', 'close has an accessible name');
    const before = (await p.locator('.sheet-head').boundingBox()).y;
    await p.locator('.sheet-body').evaluate((e) => { e.scrollTop = 9999; });
    const after = (await p.locator('.sheet-head').boundingBox()).y;
    check(Math.abs(before - after) < 1, 'header stays while the body scrolls');
    check((await p.locator('.sheet-body').evaluate((e) => e.scrollHeight > e.clientHeight)), 'test sheet really scrolls');
    await shot(p, 'sheet-water-scrolled');
    // swipe inside the body does not close
    const bb = await p.locator('.sheet-body').boundingBox();
    await p.mouse.move(bb.x + 100, bb.y + 20); await p.mouse.down(); await p.mouse.move(bb.x + 100, bb.y + 220, { steps: 6 }); await p.mouse.up();
    check(await p.locator('.sheet').count() === 1, 'dragging inside the body must not close the sheet');
    // short drag on the header springs back, long drag closes
    const hb = await p.locator('.sheet-head h2').boundingBox();
    await p.mouse.move(hb.x + 20, hb.y + 5); await p.mouse.down(); await p.mouse.move(hb.x + 20, hb.y + 40, { steps: 4 }); await p.mouse.up(); await settle(p);
    check(await p.locator('.sheet').count() === 1, 'short header drag springs back');
    await p.mouse.move(hb.x + 20, hb.y + 5); await p.mouse.down(); await p.mouse.move(hb.x + 20, hb.y + 160, { steps: 6 }); await p.mouse.up(); await settle(p);
    check(await p.locator('.sheet').count() === 0, 'long header drag closes');
  }
  await ctx.close();
}
// 2b. Long title never covers the close button.
{
  const { p, ctx } = await page({ viewport: { width: 320, height: 640 } }, scenario());
  await p.goto(`${base}/settings`, { waitUntil: 'networkidle' });
  await p.getByTestId('row-theme').click();
  await p.locator('.sheet-head h2').evaluate((h) => { h.textContent = 'Очень длинное название устройства которое не помещается в одну строку на узком экране телефона'; });
  const h = await p.locator('.sheet-head h2').boundingBox(), c = await p.locator('.sheet-close').boundingBox();
  check(h.x + h.width <= c.x + 1, 'long title overlaps the close button');
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll with long title');
  await ctx.close();
}

// 3. One Back handler: layer -> history -> parent -> exit, no loops.
{
  const { p, ctx } = await page(M, scenario());
  await p.goto(`${base}/`, { waitUntil: 'networkidle' }); await p.waitForSelector('h1:visible');
  // sheet closes first, the screen stays
  await p.goto(`${base}/settings`, { waitUntil: 'networkidle' });
  await p.getByTestId('row-theme').click(); await p.waitForSelector('.sheet');
  check(await back(p) === 'layer' && await p.locator('.sheet').count() === 0 && p.url().endsWith('/settings'), 'Back closes the theme sheet, stays on Settings');
  // history: Settings -> Profile -> Sessions, Back twice returns
  await p.goto(`${base}/settings/profile`, { waitUntil: 'networkidle' });
  await p.getByRole('link', { name: /Активные сеансы/ }).first().click(); await p.waitForURL('**/settings/sessions');
  check(await back(p) === 'history', 'Back from sessions uses history'); await p.waitForURL('**/settings/profile');
  // direct link without history walks up the tree and ends in exit (no loop)
  await p.goto(`${base}/settings/members/x/edit`, { waitUntil: 'commit' }); await p.waitForTimeout(800);
  const seen = []; for (let i = 0; i < 6; i++) { const r = await back(p); await p.waitForTimeout(250); seen.push(`${r}:${new URL(p.url()).pathname}`); if (r === 'exit') break; }
  check(seen.at(-1)?.startsWith('exit:/'), `direct deep link ends at the root: ${seen}`);
  check(seen.length <= 5, `no loop: ${seen}`);
  // unsaved form: Back asks, second Back keeps editing, nothing is lost
  await p.goto(`${base}/settings/members/invite`, { waitUntil: 'networkidle' });
  await p.waitForSelector('input[type=email]'); await p.fill('input[type=email]', 'new@example.com');
  const r1 = await back(p); await settle(p);
  check(r1 === 'parent' && await p.locator('.sheet').count() === 1, `unsaved: Back opens the confirmation (${r1})`);
  check(await back(p) === 'layer' && await p.locator('.sheet').count() === 0, 'second Back closes the confirmation and keeps the form');
  check(await p.inputValue('input[type=email]') === 'new@example.com' && p.url().endsWith('/members/invite'), 'form kept');
  await ctx.close();
}
// 3b. Login: nothing to go back to -> exit; browser Back button is untouched on desktop (no handler without Capacitor).
{
  const ctx = await browser.newContext({ ...M }); await ctx.clearCookies(); const p = await ctx.newPage();
  await p.goto(`${base}/login`, { waitUntil: 'networkidle' });
  check(await back(p) === 'exit', 'Back on the login screen leaves the app');
  await ctx.close();
}

await browser.close();
if (problems.length) { console.error(`FAILED:\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log('OK: safe-area insets, bottom sheet standard, single Back handler');
