// Profiles & Permissions on mock data: session, snapshot and account endpoints are patched in the browser.
// Every non-GET request is recorded; only explicit save / revoke / create / end steps may produce one.
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const now = new Date().toISOString();
const mem = (id, name, role, o = {}) => ({ id, name, email: `${id}@example.com`, role, status: 'active', lastLoginAt: now, roomIds: null, grants: [], denies: [], deviceAllow: [], deviceDeny: [], accessExpiresAt: null, ...o });
const MEMBERS = [mem('me', 'Oleg', 'owner'), mem('viewer1', 'Наблюдатель', 'viewer'), mem('anna', 'Анна', 'family', { denies: ['lighting.view'] }), mem('adm', 'Администратор', 'admin'),
  mem('guest1', 'Гость с очень длинным именем для проверки переноса строк в карточке', 'guest', { roomIds: ['living'], grants: ['cameras.view'] })];
const ROLE_PERMS = { // what the server would send as effective permissions per role (subset is enough for visibility)
  owner: ['users.view', 'users.manage', 'integrations.view', 'integrations.manage', 'audit.view', 'lighting.view', 'lighting.control', 'climate.view', 'climate.control', 'cameras.view', 'security.view', 'energy.view', 'automations.view', 'automations.manage', 'settings.manage'],
  admin: ['users.view', 'lighting.view', 'lighting.control', 'climate.view', 'climate.control', 'integrations.view', 'integrations.manage', 'automations.view', 'settings.manage'],
  family: ['lighting.view', 'lighting.control', 'climate.view', 'climate.control', 'energy.view'],
  guest: ['lighting.view', 'lighting.control'], viewer: ['lighting.view', 'climate.view', 'energy.view'],
};
const SESSIONS = [{ id: '11111111-1111-4111-8111-111111111111', userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit Chrome/120 Mobile Safari/537', createdAt: now, lastSeenAt: now, current: true },
  { id: '22222222-2222-4222-8222-222222222222', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605', createdAt: now, lastSeenAt: now }, { id: '33333333-3333-4333-8333-333333333333', userAgent: null, createdAt: now, lastSeenAt: now }];
const INVS = [{ id: 'i1', email: 'new@example.com', name: 'Новый', role: 'family', expiresAt: new Date(Date.now() + 6 * 864e5).toISOString(), status: 'pending' }, { id: 'i2', email: 'old@example.com', name: 'Старый', role: 'guest', expiresAt: now, status: 'expired' }, { id: 'i3', email: 'ok@example.com', name: 'Принят', role: 'viewer', expiresAt: now, status: 'accepted' }];
const sc = (o = {}) => ({ role: 'owner', perms: null, patch: 200, ...o });

async function open(ctxOpts, s, path = '/settings/profile') {
  await new Promise((x) => setTimeout(x, 3500)); // stay under the API rate limit for test visitors
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], writes = [], bodies = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => { if (r.method() !== 'GET') { writes.push(`${r.method()} ${new URL(r.url()).pathname}`); bodies.push(r.postData()); } });
  const route = (url, fn) => p.route(url, (r) => fn(r.request(), r));
  await p.route('**/api/snapshot', async (rt) => {
    let r = await rt.fetch();
    for (let i = 0; i < 4 && !r.ok(); i++) { await new Promise((x) => setTimeout(x, 2000)); r = await rt.fetch(); }
    let j; try { j = await r.json(); } catch { return; } j.appMode = 'live'; j.access.permissions = s.perms ?? ROLE_PERMS[s.role]; rt.fulfill({ json: j });
  });
  await route('**/api/auth/session', (_, r) => r.fulfill({ json: { authenticated: true, user: { id: 'me', name: 'Oleg', email: 'oleg@example.com', role: s.role, homeId: 'h' } } }));
  await route('**/api/me/settings', (_, r) => r.fulfill({ status: 401, json: {} }));
  await route('**/api/members', (_, r) => (s.role === 'family' || s.role === 'viewer' || s.role === 'guest' ? r.fulfill({ status: 403, json: { error: 'forbidden' } }) : r.fulfill({ json: MEMBERS })));
  await route('**/api/members/*', (q, r) => (q.method() === 'PATCH' ? r.fulfill({ status: s.patch, json: { ok: true } }) : r.fulfill({ json: { ok: true } })));
  await route('**/api/members/*/reset-link', (_, r) => r.fulfill({ json: { token: 'RESETTOKEN', expiresInMinutes: 60 } }));
  await route('**/api/invitations', (q, r) => (q.method() === 'POST' ? r.fulfill({ json: { token: 'TESTTOKEN', expiresInDays: 7 } }) : r.fulfill({ json: INVS })));
  await route('**/api/invitations/*', (_, r) => r.fulfill({ json: { ok: true } }));
  await route('**/api/auth/sessions', (_, r) => r.fulfill({ json: SESSIONS }));
  await route('**/api/auth/sessions/*', (_, r) => r.fulfill({ json: { ok: true } }));
  await route('**/api/auth/logout', (_, r) => r.fulfill({ json: { ok: true } }));
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, writes, bodies };
}
const openAll = (p) => p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
const txt = (p) => p.locator('body').innerText();
const rows = (p) => p.locator('.srow strong').allInnerTexts();
const noScroll = async (p, w) => check(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal scroll ${w}`);
const gone = async (p, path, label) => { await p.goto(base + path, { waitUntil: 'networkidle' }); check(/Нет доступа|недоступ/i.test(await txt(p)) && await p.locator('.srow, .prow').count() === 0, `direct ${path} closed for ${label}`); };

{ // owner profile: structure, no writes, themes, desktop
  const { p, ctx, errors, writes } = await open({ ...M, colorScheme: 'light' }, sc());
  await p.waitForSelector('[data-testid=row-rights]'); const t = await txt(p);
  check(/Oleg/.test(t) && /Владелец/.test(t) && /oleg@example.com/.test(t), 'profile: name, role, real email');
  for (const k of ['Мои права', 'Активные сеансы', 'Участники и доступ']) check((await rows(p)).includes(k), `profile row ${k}`);
  check(await p.locator('button', { hasText: 'Выйти' }).count() === 1, 'sign out button'); check(await p.locator('.tabbar a.active').filter({ hasText: 'Ещё' }).count() > 0, 'tab «Ещё» active');
  await noScroll(p, 390); await shot(p, 'profile-mobile-light'); check(writes.length === 0 && errors.length === 0, `profile open: ${writes} ${errors}`); await ctx.close();
  const d = await open({ ...M, colorScheme: 'dark' }, sc()); await d.p.waitForSelector('[data-testid=row-rights]'); await shot(d.p, 'profile-mobile-dark'); await d.ctx.close();
  const k = await open({ ...D, colorScheme: 'light' }, sc()); await k.p.waitForSelector('[data-testid=row-rights]'); await shot(k.p, 'profile-desktop'); await k.ctx.close();
}
{ // sidebar and More lead to the same profile
  const { p, ctx } = await open(D, sc(), '/more'); await p.click('.profile-card'); check(/settings\/profile$/.test(p.url()), 'More → profile'); await p.goto(base + '/'); await p.click('.sidebar-user a'); check(/settings\/profile$/.test(p.url()), 'sidebar → profile'); await ctx.close();
}
{ // my rights for each role: effective permissions, no technical ids
  for (const [role, expect] of [['family', { Освещение: 'Просмотр и управление', Безопасность: 'Нет доступа' }], ['viewer', { Освещение: 'Только просмотр' }], ['guest', { Климат: 'Нет доступа' }], ['admin', { 'Управление системой': 'Просмотр и управление' }]]) {
    const { p, ctx } = await open(M, sc({ role }), '/settings/profile/rights'); await p.waitForSelector('.srow');
    const t = await txt(p);
    for (const [g, v] of Object.entries(expect)) check(new RegExp(`${g}\\s+${v}`).test(t), `${role}: ${g} = ${v}`);
    check(!/\w+\.(view|control|manage|arm|configure)\b/.test(t), `${role}: no technical ids`); await shot(p, `profile-${role}-rights`); await ctx.close();
  }
}
{ // members list
  const { p, ctx, writes, errors } = await open(M, sc(), '/settings/members'); await p.waitForSelector('[data-testid=member-me\\@example\\.com]');
  const names = await rows(p); const order = names.filter((n) => ['Oleg', 'Администратор', 'Анна', 'Наблюдатель'].includes(n) || /^Гость/.test(n));
  check(order.join('|').startsWith('Oleg|Администратор|Анна|Гость') && order.at(-1) === 'Наблюдатель', `order owner→viewer: ${order}`);
  const t = await txt(p); check(/Владелец · Вы/.test(t), '«Вы» label'); check(!/Online|В сети/.test(t), 'no fake online'); check(names.includes('Приглашения') && names.includes('Роли и права'), 'invitations and roles rows');
  check(await p.locator('[data-testid=invite]').count() === 1, 'invite button for users.manage'); await noScroll(p, 390); await shot(p, 'members-mobile');
  check(writes.length === 0 && errors.length === 0, `members open: ${writes} ${errors}`); await ctx.close();
  const a = await open(D, sc(), '/settings/members'); await a.p.waitForSelector('.srow'); await shot(a.p, 'members-desktop'); await a.ctx.close();
  const adm = await open(M, sc({ role: 'admin' }), '/settings/members'); await adm.p.waitForSelector('.srow');
  check(await adm.p.locator('[data-testid=invite]').count() === 0 && !(await rows(adm.p)).includes('Приглашения'), 'users.view only: no invite, no invitations row'); await adm.ctx.close();
}
{ // member access: read view, individual states, read-only for peers/owner
  let c = await open(M, sc(), '/settings/members/anna'); await c.p.waitForSelector('[data-testid=edit-access]');
  let t = await txt(c.p); check(/Анна/.test(t) && /Член семьи/.test(t) && /Комнаты и устройства/.test(t), 'access: header and groups'); check(/изменено индивидуально/.test(t), 'individual change marked');
  await c.p.click('[data-testid=pg-lighting]'); await c.p.waitForSelector('.sheet'); t = await c.p.locator('.sheet').innerText();
  check(/Запрещено индивидуально/.test(t) && /По роли · разрешено/.test(t) && !/lighting\./.test(t), 'tri-state wording, no ids'); await shot(c.p, 'access-individual');
  check(c.writes.length === 0, `view writes ${c.writes}`); await c.p.keyboard.press('Escape'); await shot(c.p, 'access-details'); await c.ctx.close();
  c = await open(M, sc({ role: 'admin' }), '/settings/members/anna'); await c.p.waitForSelector('.srow');
  check(await c.p.locator('[data-testid=edit-access]').count() === 0 && /только смотреть/.test(await txt(c.p)), 'no edit without users.manage'); await shot(c.p, 'access-readonly'); await c.ctx.close();
  c = await open(M, sc(), '/settings/members/adm'); await c.p.waitForSelector('.srow'); check(await c.p.locator('[data-testid=edit-access]').count() === 1, 'owner edits admin'); await c.ctx.close();
}
{ // editor: guard, summary, save, failure, restrictions
  let c = await open(M, sc(), '/settings/members/anna/edit'); await c.p.waitForSelector('.sub-title'); await openAll(c.p);
  check(c.writes.length === 0, 'editor opens without writes'); await shot(c.p, 'access-editor');
  check(await c.p.locator('.btn-primary', { hasText: 'Сохранить' }).isDisabled(), 'save disabled until something changes');
  await c.p.locator('.segmented button, [role=radio]', { hasText: 'Наблюдатель' }).first().click();
  await c.p.click('.back'); await c.p.waitForSelector('.sheet'); check(/несохранённые/.test(await c.p.locator('.sheet').innerText()), 'unsaved warning'); await shot(c.p, 'unsaved-dialog'); await c.p.click('.sheet >> text=Продолжить редактирование');
  await c.p.locator('.btn-primary', { hasText: 'Сохранить' }).click(); await c.p.waitForSelector('[data-testid=summary]'); const sum = await c.p.locator('[data-testid=summary]').innerText();
  check(/Член семьи → Наблюдатель/.test(sum) && /−/.test(sum), `summary lists role and removed rights: ${sum.slice(0, 120)}`); check(c.writes.length === 0, 'nothing sent before confirm'); await shot(c.p, 'access-summary');
  await c.p.locator('.sheet .btn-primary').click(); await c.p.waitForTimeout(700);
  check(c.writes.filter((w) => w === 'PATCH /api/members/anna').length === 1 && JSON.parse(c.bodies.at(-1)).role === 'viewer', `one PATCH with new role: ${c.writes}`); check(/settings\/members\/anna$/.test(c.p.url()), 'returns to access page'); await c.ctx.close();
  c = await open(M, sc({ patch: 403 }), '/settings/members/anna/edit'); await c.p.waitForSelector('.sub-title'); await openAll(c.p);
  await c.p.locator('.prow-select').first().selectOption('deny'); await c.p.locator('.btn-primary', { hasText: 'Сохранить' }).click(); await c.p.locator('.sheet .btn-primary').click(); await c.p.waitForSelector('[role=alert]');
  check(/settings\/members\/anna\/edit$/.test(c.p.url()) && await c.p.locator('.btn-primary', { hasText: 'Сохранить' }).isEnabled(), 'failed save keeps the draft, nothing shown as applied'); await shot(c.p, 'access-save-error'); await c.ctx.close();
  c = await open(M, sc({ role: 'admin', perms: [...ROLE_PERMS.admin, 'users.manage'] }), '/settings/members/anna/edit'); await c.p.waitForSelector('.sub-title'); await openAll(c.p);
  const cam = c.p.locator('.prow', { hasText: 'Камеры' }).first(); // a permission the admin does not hold cannot be granted from the UI
  const opt = c.p.locator('.pgroup .prow', { has: c.p.locator('select') }).filter({ hasText: /камер/i }).first().locator('option[value=allow]');
  check(await opt.count() > 0 && await opt.isDisabled(), 'cannot grant what the actor lacks'); void cam; await c.ctx.close();
  c = await open(M, sc({ role: 'admin', perms: [...ROLE_PERMS.admin, 'users.manage'] }), '/settings/members/me/edit'); await c.p.waitForTimeout(500); check(/settings\/profile/.test(c.p.url()) || !/edit$/.test(c.p.url()), 'cannot edit yourself or the owner'); await c.ctx.close();
  c = await open(M, sc(), '/settings/members/anna'); await c.p.waitForSelector('[data-testid=edit-access]'); await c.p.click('text=Отозвать доступ'); await c.p.waitForSelector('.sheet'); await c.p.click('.sheet >> text=Отмена'); check(c.writes.length === 0, 'cancel revoke: nothing sent'); await c.ctx.close();
}
{ // invitations
  let c = await open(M, sc(), '/settings/members/invite'); await c.p.waitForSelector('input'); check(c.writes.length === 0, 'invite form opens without writes');
  await c.p.locator('input').nth(0).fill('Тест'); await c.p.locator('input[type=email]').fill('t@example.com'); await shot(c.p, 'invite-create');
  await c.p.locator('.btn-primary', { hasText: 'Создать' }).click(); await c.p.waitForSelector('.onetime');
  check(c.writes.filter((w) => w === 'POST /api/invitations').length === 1 && /TESTTOKEN/.test(await txt(c.p)) && await c.p.locator('button', { hasText: 'Копировать' }).count() === 1, 'link shown once with copy'); await shot(c.p, 'invite-created'); await c.ctx.close();
  c = await open(M, sc(), '/settings/invitations'); await c.p.waitForSelector('.inv-card'); const t = await txt(c.p);
  check(/Активно/.test(t) && /Истекло/.test(t) && /Принято/.test(t), 'invitation statuses'); check(await c.p.locator('.inv-card button', { hasText: 'Отозвать' }).count() === 1, 'only pending can be revoked'); await shot(c.p, 'invitations-list');
  await c.p.click('.inv-card button'); await c.p.waitForSelector('.sheet'); check(c.writes.length === 0, 'revoke asks first'); await shot(c.p, 'invitation-revoke'); await c.p.locator('.sheet .btn-stop').click(); await c.p.waitForTimeout(500);
  check(c.writes.join() === 'DELETE /api/invitations/i1', `one revoke: ${c.writes}`); await c.ctx.close();
}
{ // sessions
  let c = await open(M, sc(), '/settings/sessions'); await c.p.waitForSelector('.session-card'); const t = await txt(c.p);
  check(/Chrome · Android/.test(t) && /Safari · macOS/.test(t) && /Неизвестное устройство/.test(t) && !/iPhone|Pixel|Samsung/.test(t), 'only detected browser and system'); check(!/1111|2222|3333/.test(t), 'no session ids shown');
  check(await c.p.locator('.session-card', { hasText: 'Этот сеанс' }).locator('button').count() === 0, 'current session has no end button'); await shot(c.p, 'sessions');
  await c.p.locator('.session-card').nth(1).locator('button').click(); await c.p.waitForSelector('.sheet'); await shot(c.p, 'sessions-confirm'); await c.p.click('.sheet >> text=Отмена'); check(c.writes.length === 0, 'cancel: nothing');
  await c.p.locator('.session-card').nth(1).locator('button').click(); await c.p.locator('.sheet .btn-stop').click(); await c.p.waitForTimeout(500); check(c.writes.join() === 'DELETE /api/auth/sessions/22222222-2222-4222-8222-222222222222', `ends one: ${c.writes}`);
  c.writes.length = 0; await c.p.click('text=Завершить остальные сеансы'); await c.p.locator('.sheet .btn-stop').click(); await c.p.waitForTimeout(700);
  check(c.writes.length === 2 && !c.writes.join().includes('1111'), `others only, never current: ${c.writes}`); await c.ctx.close();
  c = await open(M, sc(), '/settings/profile'); await c.p.waitForSelector('button.btn-stop'); await c.p.click('button.btn-stop'); await c.p.waitForTimeout(600); check(c.writes.join() === 'POST /api/auth/logout', `sign out only logs out: ${c.writes}`); await c.ctx.close();
}
{ // family / guest / viewer profiles and closed routes
  for (const role of ['family', 'guest', 'viewer']) {
    const { p, ctx } = await open(M, sc({ role }), '/settings/profile'); await p.waitForSelector('[data-testid=row-rights]'); check(!(await rows(p)).includes('Участники и доступ'), `${role}: no members row`); await shot(p, `profile-${role}`);
    for (const path of ['/settings/members', '/settings/members/invite', '/settings/members/anna', '/settings/members/anna/edit', '/settings/invitations', '/settings/roles']) await gone(p, path, role);
    await ctx.close();
  }
}
for (const w of [360, 390, 430, 768, 1024, 1440, 1920]) for (const scheme of ['light', 'dark']) {
  const { p, ctx } = await open({ viewport: { width: w, height: 900 }, colorScheme: scheme }, sc());
  for (const path of ['/settings/profile', '/settings/profile/rights', '/settings/members', '/settings/members/guest1', '/settings/members/guest1/edit', '/settings/invitations', '/settings/sessions', '/settings/roles']) { await p.goto(base + path, { waitUntil: 'networkidle' }); await noScroll(p, `${path} ${w} ${scheme}`); }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: profile, rights, members, access editor, invitations, sessions and closed routes pass on mock data');
process.exit(problems.length ? 1 : 0);
