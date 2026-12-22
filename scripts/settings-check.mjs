// Settings on mock data: snapshot, session and admin endpoints are patched in the browser; nothing reaches a device or a vendor.
// Every non-GET request is recorded; only the explicit save/disconnect steps may produce one.
import { mockSettings, base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const now = new Date().toISOString();
const dev = (id, name, planned, type, room, o = {}) => ({ id, name, manufacturer: 'X', model: 'Y', deviceType: type, roomId: room, integrationId: 'homeassistant', plannedIntegrationId: planned, connectionType: 'cloud', capabilities: [], isDemo: false, availability: 'online', stateAccuracy: 'confirmed', lastSeen: now, syncedAt: now, stale: false, state: {}, ...o });
const conn = (id, status, o = {}) => ({ id, account: 'main', status, deviceCount: 0, lastSyncAt: null, error: null, hasCredentials: false, ...o });
const OWNER = ['integrations.view', 'integrations.manage', 'users.view', 'users.manage', 'audit.view', 'irrigation.weather.view', 'irrigation.weather.manage', 'energy.view', 'sensors.view', 'cameras.view'];
const sc = (o = {}) => ({ role: 'owner', perms: OWNER, gw: 'connected', conns: [conn('lifesmart', 'pending_approval'), conn('tcl', 'not_connected'), conn('solarcloud', 'not_connected'), conn('xiaomi', 'not_connected'), conn('tuya', 'not_connected')], locked: false, putStatus: 200, ...o });

async function open(ctxOpts, s, path = '/settings') {
  await new Promise((x) => setTimeout(x, 1500)); // stay under the API rate limit for test visitors
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], writes = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && !/\/api\/me\/settings/.test(r.url()) && writes.push(`${r.method()} ${new URL(r.url()).pathname}`));
  const json = (url, body, status = 200) => p.route(url, (r) => (r.request().method() === 'GET' ? r.fulfill({ status, json: body }) : r.fulfill({ status: 200, json: body })));
  await p.route('**/api/snapshot', async (route) => {
    let r = await route.fetch();
    for (let i = 0; i < 4 && !r.ok(); i++) { await new Promise((x) => setTimeout(x, 2000)); r = await route.fetch(); }
    const j = await r.json();
    j.appMode = 'live';
    j.devices = [dev('fr', 'Холодильник', 'xiaomi', 'fridge', 'kitchen'), dev('sp', 'Контроллер полива', 'tuya', 'irrigation', 'garden')];
    j.integrations = [{ id: 'homeassistant', name: 'Home Assistant', status: s.gw, connectionType: 'cloud', lastSyncAt: now }];
    j.access.permissions = s.perms;
    route.fulfill({ json: j });
  });
  await json('**/api/auth/session', { authenticated: true, user: { id: 'u', name: 'Олег', email: 'o@x', role: s.role, homeId: 'h' } });
  await mockSettings(p);
  await json('**/api/integrations', { encryptionReady: true, items: s.conns });
  await json('**/api/live/home-location', { location: { name: 'Дом', latitude: 7.9, longitude: 98.3, timezone: 'Asia/Bangkok', source: 'manual' } });
  await p.route('**/api/live/home-location', (r) => r.request().method() === 'PUT' ? r.fulfill({ status: s.putStatus, json: s.putStatus === 200 ? { location: {} } : { error: 'x' } }) : r.fulfill({ json: { location: { name: 'Дом', latitude: 7.9, longitude: 98.3, timezone: 'Asia/Bangkok', source: 'manual' } } }));
  await json('**/api/admin/backup/last', { at: null });
  await json('**/api/live/capabilities', { locked: s.locked, all: ['fridge.temperature', 'irrigation.start'], enabled: ['fridge.temperature'] });
  await p.route('**/api/audit?**', (r) => r.fulfill({ json: [{ id: 1, at: now, user_name: 'Олег', action: 'backup.export', target: null, result: 'ok', mode: 'live', meta: {} }] }));
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, writes };
}
const rows = (p) => p.locator('.srow strong').allInnerTexts();
const txt = (p) => p.locator('main, .main, body').first().innerText();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll ${w}`);

{ // owner menu, mobile light/dark, theme sheet
  const { p, ctx, errors, writes } = await open({ ...M, colorScheme: 'light' }, sc());
  await p.waitForSelector('[data-testid=row-theme]');
  const t = await txt(p);
  check(/Приложение/.test(t) && /Дом/.test(t) && /Администрирование/.test(t), 'three groups for owner');
  const r = await rows(p);
  for (const k of ['Тема', 'Интеграции', 'Расположение дома', 'Участники и доступ', 'Резервная копия базы', 'Журнал действий', 'Управление командами']) check(r.includes(k), `owner row «${k}» in ${r}`);
  check(!r.includes('Уведомления'), 'no notifications row (no backend support)');
  check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  check(await p.locator('[role=switch]').count() === 0, 'no switches on the menu'); await noScroll(p, 390); await shot(p, 'settings-mobile-light');
  await p.click('[data-testid=row-theme]'); await p.waitForSelector('.sheet [role=radio]'); await shot(p, 'settings-theme-sheet');
  await p.locator('.sheet [role=radio]').filter({ hasText: 'Тёмная' }).click();
  check(await p.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark applies at once, sheet still open');
  check(await p.evaluate(() => document.querySelector('meta[name=theme-color]').getAttribute('content')) === '#141618', 'theme-color follows');
  await p.keyboard.press('Escape'); await shot(p, 'settings-mobile-dark');
  check(/Тёмная/.test(await p.locator('[data-testid=row-theme]').innerText()), 'row shows current value');
  await p.waitForTimeout(1200); // settings are pushed to the server after an 800 ms debounce, then a reload reads them back
  await p.reload({ waitUntil: 'networkidle' }); check(await p.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark persists after reload');
  await p.click('[data-testid=row-theme]'); await p.locator('.sheet [role=radio]').filter({ hasText: 'Системная' }).click();
  check(await p.evaluate(() => localStorage.getItem('sh.theme')) === 'system', 'system stored'); await p.keyboard.press('Escape');
  check(writes.length === 0 && errors.length === 0, `opening Settings writes/errors: ${writes} ${errors}`);
  await ctx.close();
}
{ // desktop owner
  const { p, ctx } = await open({ ...D, colorScheme: 'light' }, sc()); await p.waitForSelector('[data-testid=row-theme]'); await noScroll(p, 1440);
  check(await p.locator('.sidebar a.active').filter({ hasText: 'Настройки' }).count() > 0, 'sidebar «Настройки» active'); await shot(p, 'settings-desktop-light'); await ctx.close();
  const d = await open({ ...D, colorScheme: 'dark' }, sc()); await d.p.waitForSelector('[data-testid=row-theme]'); await shot(d.p, 'settings-desktop-dark'); await d.ctx.close();
}
{ // integrations: statuses, details, links from Energy and Security
  const s = sc({ conns: [conn('lifesmart', 'pending_approval'), conn('tcl', 'not_connected'), conn('solarcloud', 'not_connected'), conn('xiaomi', 'connected', { hasCredentials: true, deviceCount: 1 }), conn('tuya', 'connected', { deviceCount: 1 })] });
  const { p, ctx, errors, writes } = await open(M, s, '/settings/integrations');
  await p.waitForSelector('[data-testid=intg-xiaomi]');
  const st = async (id) => p.locator(`[data-testid=intg-${id}]`).innerText();
  check(/Данные доступны/.test(await st('xiaomi')) && /Данные доступны/.test(await st('tuya')), 'xiaomi/tuya: data available through the gateway');
  check(/На связи/.test(await st('homeassistant')) && !/Устройств/.test(await st('homeassistant')), 'gateway: connected, no device count');
  check(/Локальный доступ проверен/.test(await st('lifesmart')) && /Не подключено/.test(await st('tcl')) && /Не подключено/.test(await st('solarcloud')), 'pending / not connected');
  await noScroll(p, 390); await shot(p, 'integrations-overview');
  await p.click('[data-testid=intg-xiaomi]'); await p.waitForSelector('.kv');
  let t = await txt(p);
  check(/Холодильник/.test(t) && /Настроено/.test(t) && /Через Home Assistant/.test(t), 'details: device, secrets state, source'); check(!/token|secret|пароль/i.test(t), 'no secrets in details'); await shot(p, 'integration-details');
  await p.click('text=Отключить'); await p.waitForSelector('.sheet'); await p.click('.sheet >> text=Отмена'); check(writes.length === 0, `cancel disconnect sends nothing: ${writes}`);
  await p.goBack(); await p.click('[data-testid=intg-homeassistant]'); await p.waitForSelector('text=служит шлюзом'); check(/шлюзом/.test(await txt(p)), 'gateway note');
  check(writes.length === 0 && errors.length === 0, `read-only browsing: ${writes} ${errors}`);
  await p.goto(base + '/energy'); await p.waitForSelector('.en-link').catch(() => 0); if (await p.locator('.en-link').count()) { await p.locator('.en-link').first().click(); check(/\/settings\/integrations$/.test(p.url()), 'Energy link → integrations'); }
  await p.goto(base + '/security'); if (await p.locator('.en-link').count()) { await p.locator('.en-link').first().click(); check(/\/settings\/integrations$/.test(p.url()), 'Security link → integrations'); }
  await ctx.close();
  // not-connected detail and read-only user
  const r = await open(M, sc({ perms: ['integrations.view'], role: 'viewer', conns: s.conns }), '/settings/integrations/xiaomi'); await r.p.waitForSelector('.kv');
  check(await r.p.locator('text=Отключить').count() === 0, 'no disconnect without integrations.manage'); await shot(r.p, 'integration-readonly'); await r.ctx.close();
  const n = await open(M, sc(), '/settings/integrations/tcl'); await n.p.waitForSelector('.kv'); check(/Не подключено/.test(await txt(n.p)) && await n.p.locator('text=Отключить').count() === 0, 'not connected: no disconnect'); await shot(n.p, 'integration-not-connected'); await n.ctx.close();
}
{ // errors: gateway down, auth error
  let c = await open(M, sc({ gw: 'error', conns: [conn('xiaomi', 'connected', { deviceCount: 1 }), conn('tuya', 'connected', { deviceCount: 1 })] }), '/settings/integrations'); await c.p.waitForSelector('[data-testid=intg-xiaomi]');
  check(/Нет связи/.test(await c.p.locator('[data-testid=intg-xiaomi]').innerText()) && /Нет связи/.test(await c.p.locator('[data-testid=intg-homeassistant]').innerText()), 'gateway error → no connection, not "data available"');
  await c.p.click('[data-testid=intg-xiaomi]'); check(/последние известные данные/i.test(await txt(c.p)), 'last-known caveat'); await shot(c.p, 'integration-error'); await c.ctx.close();
  c = await open(M, sc({ conns: [conn('xiaomi', 'auth_required', { error: 'x'.repeat(300) })] }), '/settings/integrations/xiaomi'); await c.p.waitForSelector('.kv');
  check(/Нужна повторная авторизация/.test(await txt(c.p)), 'auth error text'); await noScroll(c.p, 'long error 390'); await c.ctx.close();
}
{ // family: admin rows hidden, direct routes closed
  const fam = sc({ role: 'family', perms: ['irrigation.weather.view', 'energy.view'] });
  const { p, ctx, errors } = await open(M, fam); await p.waitForSelector('[data-testid=row-theme]');
  const r = await rows(p), t = await txt(p);
  check(!/Администрирование/.test(t) && !r.includes('Резервная копия базы') && !r.includes('Журнал действий') && !r.includes('Управление командами') && !r.includes('Интеграции'), `family sees no admin rows: ${r}`);
  await shot(p, 'settings-family');
  for (const path of ['/settings/backup', '/settings/activity', '/settings/commands', '/settings/integrations', '/settings/integrations/xiaomi', '/settings/access']) {
    await p.goto(base + path, { waitUntil: 'networkidle' }); check(/Нет доступа|недоступ/i.test(await txt(p)) && await p.locator('.kv, .srow').count() === 0, `direct ${path} closed`);
  }
  check(errors.length === 0, `errors ${errors}`); await ctx.close();
  const v = await open(M, sc({ role: 'viewer', perms: ['energy.view'] })); await v.p.waitForSelector('[data-testid=row-theme]');
  check(!/Дом/.test((await rows(v.p)).join()) || (await v.p.locator('.sgroup-title').allInnerTexts()).join() === 'Приложение', 'viewer: only the app group'); await shot(v.p, 'settings-viewer'); await v.ctx.close();
}
{ // home location: unsaved guard, confirm, failure keeps values
  let { p, ctx, writes } = await open(M, sc(), '/settings/home'); await p.waitForSelector('input');
  check(writes.length === 0, 'open home page: no writes'); await shot(p, 'home-location');
  await p.locator('input').first().fill('Другой дом');
  await p.click('.back'); await p.waitForSelector('.sheet'); check(/несохранённые/.test(await p.locator('.sheet').innerText()), 'unsaved warning'); await p.click('.sheet >> text=Продолжить редактирование');
  check(/settings\/home/.test(p.url()), 'stayed'); await p.locator('.btn-ghost', { hasText: 'Отмена' }).click(); check(await p.locator('input').first().inputValue() === 'Дом', 'cancel restores');
  await p.locator('input').first().fill('Дом 2'); await p.locator('.btn', { hasText: 'Сохранить' }).last().click(); await p.waitForSelector('.sheet');
  check(/прогноз погоды и расписания/.test(await p.locator('.sheet').innerText()) && writes.length === 0, 'confirm warns, nothing sent yet'); await shot(p, 'home-location-confirm');
  await p.click('.sheet .btn-primary'); await p.waitForTimeout(600); check(writes.filter((w) => /home-location/.test(w)).length === 1, `one PUT: ${writes}`); await ctx.close();
  ({ p, ctx } = await open(M, sc({ putStatus: 400 }), '/settings/home')); await p.waitForSelector('input'); await p.locator('input').first().fill('Дом 3');
  await p.locator('.btn', { hasText: 'Сохранить' }).last().click(); await p.click('.sheet .btn-primary'); await p.waitForSelector('[role=status]');
  check(await p.locator('input').first().inputValue() === 'Дом 3', 'failed save keeps the draft'); await ctx.close();
}
{ // backup, activity, commands, access
  let c = await open(M, sc(), '/settings/backup'); await c.p.waitForSelector('input[type=password]');
  check(c.writes.length === 0 && await c.p.locator('.btn:disabled').count() > 0, 'backup: nothing on open, export disabled without passphrase'); await shot(c.p, 'settings-backup'); await c.ctx.close();
  c = await open(M, sc(), '/settings/activity'); await c.p.waitForSelector('.log-row'); await shot(c.p, 'settings-audit'); await c.ctx.close();
  c = await open(M, sc(), '/settings/commands'); await c.p.waitForSelector('[role=switch]'); check(c.writes.length === 0, 'commands: no writes on open'); await shot(c.p, 'settings-commands'); await c.ctx.close();
  c = await open(M, sc({ locked: true }), '/settings/commands'); await c.p.waitForSelector('[role=switch]'); check(await c.p.locator('[role=switch][disabled], [role=switch][aria-disabled=true]').count() === 2, 'emergency lock disables every switch'); await c.ctx.close();
  c = await open(M, sc(), '/settings/access'); await c.p.waitForTimeout(500); check(/settings\/members$/.test(c.p.url()), 'old access URL redirects to members'); await c.ctx.close();
}
for (const w of [360, 390, 430, 768, 1024, 1440, 1920]) for (const scheme of ['light', 'dark']) { // every screen, no horizontal scroll
  const { p, ctx } = await open({ viewport: { width: w, height: 900 }, colorScheme: scheme }, sc({ conns: [conn('xiaomi', 'auth_required', { error: 'Очень длинное сообщение об ошибке '.repeat(8) })] }), '/settings');
  for (const path of ['/settings', '/settings/integrations', '/settings/integrations/xiaomi', '/settings/home', '/settings/backup', '/settings/commands']) {
    await p.goto(base + path, { waitUntil: 'networkidle' }); await noScroll(p, `${path} ${w} ${scheme}`);
  }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: settings menu, integrations, access, home location, backup, audit and commands pass on mock data');
process.exit(problems.length ? 1 : 0);
