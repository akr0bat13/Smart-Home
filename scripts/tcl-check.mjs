// Real-style TCL AC (read-only phase) on mock data: controls stay disabled, reported values shown, nothing is ever sent.
import { base, browser, check, D, M, problems, shot } from './mock-live.mjs';

const tcl = (o = {}) => ({
  id: 'homeassistant:climate.split_ac_climate', name: 'Split AC', manufacturer: 'TCL', model: '', deviceType: 'ac', roomId: 'living', integrationId: 'homeassistant', plannedIntegrationId: 'tcl',
  capabilities: ['room_temp'], isDemo: false, availability: 'online', stateAccuracy: 'confirmed', connectionType: 'cloud', lastSeen: new Date().toISOString(),
  state: { on: true, mode: 'cool', target: 26, roomTemp: 25.8, swing: false, schedule: { enabled: false, on: '18:00', off: '23:00' }, fan: '2', swingV: 'Auto', swingH: 'Left and right swing', tempMin: 16, tempMax: 36, fanModes: [], hvacModes: [] }, ...o,
});
async function open(ctxOpts, dev, path = '/climate', o = {}) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, locale: 'ru-RU', ...ctxOpts });
  const p = await ctx.newPage();
  const errors = [], posts = [];
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => r.method() !== 'GET' && !/\/api\/me\/settings/.test(r.url()) && posts.push({ url: r.url(), body: r.postData() }));
  await p.route('**/api/live/devices/*/commands', (r) => r.fulfill(o.fail ? { status: 504, json: { status: 'timeout' } } : { json: { status: 'confirmed' } }));
  await p.route('**/api/snapshot', async (route) => {
    const j = await (await route.fetch()).json();
    j.devices = [...j.devices.filter((d) => d.deviceType !== 'ac'), dev];
    j.appMode = 'live'; j.liveCommands = o.caps ?? [];
    route.fulfill({ json: j });
  });
  await p.goto(base + path, { waitUntil: 'networkidle' });
  return { p, ctx, errors, posts };
}
for (const scheme of ['light', 'dark']) {
  const { p, ctx, errors, posts } = await open({ ...M, colorScheme: scheme }, tcl());
  await p.waitForSelector('.clim');
  const card = p.locator('.clim').first();
  check(await card.getByRole('switch').isDisabled(), 'power switch disabled');
  check(/25,8°/.test(await card.innerText()), 'room temp shown');
  await card.getByRole('switch').click({ force: true }).catch(() => {});
  await card.locator('.appl-head').click(); await p.waitForSelector('.sheet');
  const s = await p.locator('.sheet').innerText();
  check(/Управление этим кондиционером пока отключено/.test(s), 'read-only note');
  check(/Left and right swing/.test(s), `reported values shown: ${s.slice(0, 200)}`);
  for (const b of await p.locator('.sheet button:has-text("+"), .sheet button:has-text("−")').all()) check(await b.isDisabled(), 'stepper disabled');
  check(await p.locator('.sheet').getByRole('switch').first().isDisabled(), 'sheet power disabled');
  await shot(p, `tcl-sheet-${scheme}`);
  check(posts.length === 0, `nothing sent: ${JSON.stringify(posts)}`); check(errors.length === 0, `console: ${errors}`);
  await ctx.close();
}
{ // offline: no invented state
  const { p, ctx } = await open(M, tcl({ availability: 'offline', stateAccuracy: 'unknown', state: {} }));
  await p.waitForSelector('.clim'); check(!/\d\d,\d°/.test(await p.locator('.clim').first().innerText()), 'offline shows no temperatures'); await ctx.close();
}
{ const { p, ctx, posts } = await open(D, tcl(), '/'); await p.waitForTimeout(300); await p.goto(base + '/rooms/living', { waitUntil: 'networkidle' }); check(posts.length === 0, 'home and room send nothing'); await ctx.close(); }
{ // owner switched both functions on: power and temperature work, one command each, mode/fan/vanes stay view-only
  const { p, ctx, errors, posts } = await open(M, tcl(), '/climate', { caps: ['climate.power', 'climate.temperature'] });
  await p.waitForSelector('.clim');
  const card = p.locator('.clim').first();
  check(!(await card.getByRole('switch').isDisabled()), 'power switch enabled when the owner allows it');
  await card.getByRole('switch').click(); await p.waitForTimeout(400);
  check(posts.length === 1 && /"type":"ac_power"/.test(posts[0].body) && /"on":false/.test(posts[0].body) && /commands/.test(posts[0].url), `one power command: ${JSON.stringify(posts)}`);
  posts.length = 0;
  await card.locator('.appl-head').click(); await p.waitForSelector('.sheet');
  const plus = p.locator('.sheet button[aria-label*="+"], .sheet button:has-text("+")').first();
  await plus.click(); await plus.click(); await p.waitForTimeout(900);
  check(posts.length === 1 && /"type":"ac_target"/.test(posts[0].body) && /"value":28/.test(posts[0].body), `one target command with the last value: ${JSON.stringify(posts)}`);
  check(/Режим, вентилятор и заслонки пока можно только смотреть/.test(await p.locator('.sheet').innerText()), 'partial note');
  check(errors.length === 0, `console: ${errors}`); await shot(p, 'tcl-control-on'); await ctx.close();
}
{ // only temperature allowed, device is off: nothing can be sent; failed command is reported
  const { p, ctx, posts } = await open(M, tcl({ state: { ...tcl().state, on: false } }), '/climate', { caps: ['climate.temperature'] });
  await p.waitForSelector('.clim'); await p.locator('.clim').first().locator('.appl-head').click(); await p.waitForSelector('.sheet');
  check(await p.locator('.sheet').getByRole('switch').first().isDisabled(), 'power stays disabled without its own switch');
  for (const b of await p.locator('.sheet button:has-text("+"), .sheet button:has-text("−")').all()) check(await b.isDisabled(), 'target disabled while the unit is off');
  check(posts.length === 0, 'nothing sent'); await ctx.close();
}
{ const { p, ctx } = await open(M, tcl(), '/climate', { caps: ['climate.power'], fail: true });
  await p.waitForSelector('.clim'); await p.locator('.clim').first().getByRole('switch').click(); await p.waitForTimeout(500);
  check(/не подтвердило/.test(await p.locator('body').innerText()), 'timeout is reported'); await ctx.close(); }
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: tcl read-only checks passed');
process.exit(problems.length ? 1 : 0);
