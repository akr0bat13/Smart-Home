// UI / forms check: every real field on the main forms must share one look (height, radius, border, background, text colour) in both themes,
// segmented selected states must be accent-filled, and a fixture of every control state is screenshotted. Mock data only.
import { mockSettings, base, browser, check, M, problems, shot } from './mock-live.mjs';

const now = new Date().toISOString();
const dev = (id, room) => ({ id, name: id, manufacturer: 'X', model: 'Y', deviceType: 'light', roomId: room, integrationId: 'homeassistant', plannedIntegrationId: 'xiaomi', connectionType: 'cloud', capabilities: [], isDemo: false, availability: 'online', stateAccuracy: 'confirmed', lastSeen: now, syncedAt: now, stale: false, state: {} });
const PERMS = ['users.view', 'users.manage', 'irrigation.weather.view', 'irrigation.weather.manage', 'lighting.view', 'lighting.control', 'climate.view', 'integrations.view', 'integrations.manage'];
async function open(ctxOpts, path, signedIn = true) {
  await new Promise((x) => setTimeout(x, 3500));
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  if (!signedIn) await ctx.clearCookies(); // the login screen is only shown to an anonymous caller
  const p = await ctx.newPage();
  const errors = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  if (signedIn) {
    await p.route('**/api/snapshot', async (rt) => {
      let r = await rt.fetch(); for (let i = 0; i < 4 && !r.ok(); i++) { await new Promise((x) => setTimeout(x, 2000)); r = await rt.fetch(); }
      let j; try { j = await r.json(); } catch { return; } j.appMode = 'live'; j.access.permissions = PERMS; j.devices = [dev('lamp', j.rooms[0]?.id ?? 'living')]; rt.fulfill({ json: j });
    });
    await p.route('**/api/auth/session', (r) => r.fulfill({ json: { authenticated: true, user: { id: 'me', name: 'Oleg', email: 'o@example.com', role: 'owner', homeId: 'h' } } }));
    await mockSettings(p);
    await p.route('**/api/live/home-location', (r) => r.fulfill({ json: { location: { name: 'Дом', latitude: 7.9, longitude: 98.3, timezone: 'Asia/Bangkok', source: 'manual' } } }));
  }
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors };
}

/** Computed look of every visible text-like field, select and textarea that is not a bespoke control (number stepper, search box). */
const looks = (p) => p.evaluate(() => {
  const root = getComputedStyle(document.documentElement), tok = (n) => root.getPropertyValue(n).trim();
  const probe = document.createElement('div'); document.body.append(probe);
  const rgb = (c) => { probe.style.color = c; return getComputedStyle(probe).color; }; const surface = rgb(tok('--surface')), ink = rgb(tok('--ink'));
  probe.remove();
  return [...document.querySelectorAll('input, select, textarea')].filter((e) => e.offsetParent && !['checkbox', 'radio', 'range', 'hidden', 'file'].includes(e.type) && !e.closest('.numfield, .search')).map((e) => {
    const c = getComputedStyle(e);
    return { name: `${e.tagName.toLowerCase()}[${e.type}]`, h: parseFloat(c.minHeight), r: c.borderTopLeftRadius, b: parseFloat(c.borderTopWidth), bg: c.backgroundColor === surface || c.backgroundColor === 'rgba(0, 0, 0, 0)' || c.backgroundColor === rgb(tok('--surface-2')), fg: c.color === ink };
  });
});

for (const [path, signedIn] of [['/login', false], ['/settings/members/invite', true], ['/settings/home', true], ['/settings/profile/password', true]]) {
  for (const scheme of ['light', 'dark']) {
    const { p, ctx, errors } = await open({ ...M, colorScheme: scheme }, path, signedIn);
    await p.waitForSelector('input, select', { timeout: 15000 }).catch(() => 0);
    const l = await looks(p);
    check(l.length > 0, `${path}: no fields found`);
    for (const f of l) { check(f.h >= 44, `${path} ${scheme}: ${f.name} height ${f.h}`); check(f.r === '12px', `${path} ${scheme}: ${f.name} radius ${f.r}`); check(f.b >= 1, `${path} ${scheme}: ${f.name} border`); check(f.bg && f.fg, `${path} ${scheme}: ${f.name} not themed`); }
    const seg = p.locator('.segmented button[aria-checked=true]').first();
    if (await seg.count()) { const [bg, accent] = await seg.evaluate((e) => [getComputedStyle(e).backgroundColor, (() => { const d = document.createElement('i'); d.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent'); document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()]); check(bg === accent, `${path} ${scheme}: selected segment is accent-filled (${bg} vs ${accent})`); }
    const inp = p.locator('input:not([type=checkbox]):not([type=radio]):not([type=range])').first();
    if (await inp.count() && !(await inp.isDisabled())) { await inp.focus(); check(/rgb/.test(await inp.evaluate((e) => getComputedStyle(e).boxShadow)) && (await inp.evaluate((e) => getComputedStyle(e).boxShadow)) !== 'none', `${path} ${scheme}: focus ring`); }
    check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} ${scheme}: horizontal scroll`);
    if (path === '/settings/members/invite') { await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; })); await shot(p, `forms-invite-${scheme}`); }
    check(errors.length === 0, `${path} console: ${errors}`);
    await ctx.close();
  }
}

// Fixture: every control in every state, screenshotted for review (before/after comparison uses the same page on the old build).
for (const scheme of ['light', 'dark']) {
  const { p, ctx } = await open({ ...M, colorScheme: scheme }, '/settings/profile/password');
  await p.evaluate(() => {
    const seg = (name, items, i) => `<div class="segmented" role="radiogroup" aria-label="${name}">${items.map((x, k) => `<button type="button" role="radio" aria-checked="${k === i}">${x}</button>`).join('')}</div>`;
    const f = (label, html) => `<label class="field"><span>${label}</span>${html}</label>`;
    document.querySelector('.settings-wrap').insertAdjacentHTML('beforeend', `<div class="card stack" id="gallery">
      ${f('Text', '<input value="Текст" />')}${f('Email', '<input type="email" value="anna@example.com" />')}${f('Password', '<input type="password" value="secret-secret" />')}
      ${f('Number', '<input type="number" value="42" />')}${f('Search', '<input type="search" placeholder="Поиск" />')}${f('Date', '<input type="date" value="2026-12-28" />')}
      ${f('Time', '<input type="time" value="07:30" />')}${f('DateTime', '<input type="datetime-local" value="2026-12-28T12:30" />')}
      ${f('Select', '<select><option>Член семьи</option><option>Гость</option></select>')}${f('Textarea', '<textarea>Заметка</textarea>')}
      ${f('Disabled', '<input disabled value="Недоступно" />')}${f('Read only', '<input readonly value="Только чтение" />')}${f('Invalid', '<input aria-invalid="true" value="Ошибка" />')}
      ${seg('role', ['Администратор', 'Член семьи', 'Гость', 'Наблюдатель'], 1)}${seg('scope', ['Все комнаты', 'Выбранные'], 0)}
      <label class="check"><input type="checkbox" checked /> Checkbox</label><label class="check"><input type="radio" checked /> Radio</label><input type="range" value="40" />
      <div class="actions"><button class="btn btn-sm">Small</button><button class="btn">Default</button><button class="btn btn-quiet">Quiet</button><button class="btn" disabled>Disabled</button></div></div>`);
    document.querySelector('#gallery input').focus();
  });
  await p.locator('#gallery').screenshot({ path: process.env.SHOTS_DIR ? `${process.env.SHOTS_DIR}/forms-gallery-${scheme}.png` : '/tmp/forms-gallery.png' });
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: all form fields share one themed look; segmented selection, focus ring and states verified');
process.exit(problems.length ? 1 : 0);
