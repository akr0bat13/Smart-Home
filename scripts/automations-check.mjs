// Automations / Garden deep links on mock data (see mock-live.mjs). Writes go to a stub: no request reaches a device or the scheduler.
import { base, browser, check, D, iso, M, page, problems, rule, scenario, shot } from './mock-live.mjs';

const run = (id, name, result, ago, detail) => ({ schedule_id: id, schedule_name: name, planned_for: iso(-ago), executed_at: iso(-ago), result, detail: detail ?? null, minutes: 13, cycle_started: result === 'done' ? iso(-ago) : null, cycle_sec: result === 'done' ? 780 : null, cycle_liters: result === 'done' ? 24.5 : null });
const autos = (over = {}) => ({
  automations: [
    rule('a1', 'Вечерний полив', 125, 13, true, { last: run('a1', 'Вечерний полив', 'skipped_forecast', 1400, '0.0 mm, 80% (forecast)') }),
    rule('a2', 'Утренний полив', 1000, 13, true, { last: run('a2', 'Утренний полив', 'done', 300) }),
    rule('a3', 'Полив клумбы', 2000, 5, false, { enabled: false, next: null }),
  ].map((a) => ({ ...a, conditions: a.conditions.length ? [{ type: 'weather', past: { hours: 12, mm: 3 }, forecast: { hours: 3, mm: 1, probability: 60 } }] : [] })),
  history: [run('a1', 'Вечерний полив', 'skipped_forecast', 1400, '0.0 mm, 80% (forecast)'), run('a2', 'Утренний полив', 'done', 300), run('a2', 'Утренний полив', 'error', 1800, 'longer than the 60 min limit'), run('a1', 'Вечерний полив', 'skipped_owner_off', 2900)],
  categories: [{ id: 'garden', connected: true }], maxMinutes: 60, ...over,
});
const open = async (p, path, sel = '.rules') => { await p.goto(base + path, { waitUntil: 'networkidle' }); await p.waitForSelector(sel); };

for (const theme of ['light', 'dark']) {
  const { p, ctx, errors, writes } = await page({ ...M, colorScheme: theme }, scenario({ autos: autos() }));
  await open(p, '/automations', '.rule');
  check(await p.locator('.rule').count() === 3, `${theme}: expected 3 rule cards`);
  check(await p.locator('.rules-sum', { hasText: 'Включены' }).count(), `${theme}: summary missing`);
  check(await p.locator('.rule', { hasText: 'Последний запуск пропущен' }).count(), `${theme}: skipped marker missing`);
  check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}: horizontal scroll`);
  const card = await p.locator('.rule >> nth=0').innerText();
  const at = card.match(/· (\d\d:\d\d)/)?.[1], nx = card.match(/Следующий: [^\d]*(\d\d:\d\d)/)?.[1];
  check(at && at === nx, `${theme}: rule time ${at} and next run ${nx} differ`);
  await shot(p, `auto-390-${theme}`);
  if (theme === 'light') {
    await p.click('.chip:has-text("Выключенные")');
    check(await p.locator('.rule').count() === 1, 'filter "off" should leave one rule');
    await p.click('.chip:has-text("Включённые")');
    check(await p.locator('.rule').count() === 2, 'filter "on" should leave two rules');
    await p.click('.chip:has-text("Все")');
    await p.click('.rules-create'); await p.waitForSelector('.rf');
    check(writes.length === 0, 'opening the editor sent a write');
    await shot(p, 'auto-create-390');
    check(await p.locator('button:has-text("Сохранить выключенным")').count() && await p.locator('button:has-text("Сохранить и включить")').count(), 'create buttons missing');
    await p.fill('.rf input[maxlength="60"]', ''); check(await p.locator('button:has-text("Сохранить и включить"):disabled').count(), 'empty name must block saving');
    await p.goBack();
    await p.click('.rule >> nth=0 >> a.rule-title'); await p.waitForSelector('.rule-detail');
    check(await p.locator('.rule-detail', { hasText: 'Пропустить, если за последние 12 ч выпало 3 мм' }).count(), 'condition text missing');
    await shot(p, 'auto-detail-390');
    await p.click('text=Редактировать'); await p.waitForSelector('.rf'); await shot(p, 'auto-edit-390');
    await p.click('.rf-actions button:has-text("Сохранить")'); await p.waitForTimeout(500);
    const patch = writes.find((w) => w.method === 'PATCH');
    check(patch && !/enabled/.test(patch.body ?? ''), 'editing must not send "enabled"');
    await open(p, '/automations/a1'); await p.click('text=Редактировать'); await p.waitForSelector('.rf'); // in-app navigation keeps Back inside the SPA
    await p.fill('.rf input[maxlength="60"]', 'Новое имя'); await p.click('.tabbar a:has-text("Дом")'); await p.waitForSelector('.sheet');
    await shot(p, 'auto-unsaved-390');
    await p.click('button:has-text("Продолжить редактирование")'); check(/edit/.test(p.url()), 'keep editing should stay on the editor');
    await p.goBack(); await p.waitForSelector('.sheet'); check(/edit/.test(p.url()), 'Back from a dirty editor should ask first');
    await p.click('button:has-text("Выйти без сохранения")'); await p.waitForTimeout(400); check(!/edit/.test(p.url()), 'leaving without saving should navigate');
    await open(p, '/automations/a1/edit', '.rf'); await p.click('.tabbar a:has-text("Дом")'); await p.waitForTimeout(400);
    check(await p.locator('.sheet').count() === 0, 'untouched editor must not ask');
    await open(p, '/automations/a1'); await p.click('button:has-text("Удалить")'); await p.waitForSelector('.sheet');
    check(!writes.some((w) => w.method === 'DELETE'), 'delete sent before confirmation');
    await shot(p, 'auto-delete-390'); await p.keyboard.press('Escape');
    await open(p, '/automations/journal', '.list-row');
    await shot(p, 'auto-journal-390');
    await p.click('.chip:has-text("Пропущенные")'); check(await p.locator('.run-row').count() === 2, 'journal skipped filter');
    await p.click('.chip:has-text("Ошибки")'); check(await p.locator('.run-row').count() === 1, 'journal error filter');
    await open(p, '/automations/journal?rule=a2', '.list-row'); check(await p.locator('.run-row').count() === 2, 'journal rule filter'); await shot(p, 'auto-rulejournal-390');
    await open(p, '/automations/nope', '.empty'); 
    await open(p, '/', '.next'); await p.click('.next'); await p.waitForSelector('.rule-detail');
    check(/\/automations\/a1/.test(p.url()), 'Home next card should open the rule');
    await open(p, '/garden', '.g-next .next'); await p.click('.g-next .next >> nth=0'); await p.waitForSelector('.rule-detail');
    check(/\/automations\/a1/.test(p.url()), 'Garden next card should open the rule');
  }
  check(errors.length === 0, `${theme}: console errors ${errors.join('|')}`);
  await ctx.close();
}
{ // owner switch off: enabled rules must not look ready
  const { p, ctx } = await page({ ...M }, scenario({ autos: autos(), auto: false }));
  await open(p, '/automations', '.rule');
  check(await p.locator('.rule', { hasText: 'Автозапуск запрещён' }).count() >= 1 && await p.locator('.rules-sum', { hasText: 'Автозапуск запрещён' }).count(), 'blocked state missing');
  await shot(p, 'auto-blocked-390'); await ctx.close();
}
{ // view-only user
  const { p, ctx, errors } = await page({ ...M }, scenario({ autos: autos(), manage: false }));
  await open(p, '/automations', '.rule');
  check(!(await p.locator('.rules-create').count()) && !(await p.locator('.rule .toggle, .rule input[type=checkbox], .rule [role=switch]').count()), 'view-only user sees edit controls');
  await open(p, '/automations/a1'); check(!(await p.locator('text=Редактировать').count()), 'view-only user sees edit button');
  await shot(p, 'auto-viewonly-390');
  await open(p, '/automations/new', '.back'); check(await p.locator('.rf').count() === 0, 'view-only user can open the editor');
  check(errors.length === 0, `view-only console errors ${errors.join('|')}`); await ctx.close();
}
{ // no history / no rules
  const { p, ctx } = await page({ ...M }, scenario({ autos: { automations: [], history: [], categories: [{ id: 'garden', connected: true }], maxMinutes: 60 } }));
  await open(p, '/automations', '.empty'); await open(p, '/automations/journal', '.empty'); await ctx.close();
}
{ // desktop + tablet
  const { p, ctx, errors } = await page({ ...D, colorScheme: 'light' }, scenario({ autos: autos() }));
  await open(p, '/automations', '.rule');
  check(await p.locator('.rules-grid').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length === 2), 'desktop should use two columns');
  await shot(p, 'auto-desktop-1440'); check(errors.length === 0, `desktop console errors ${errors.join('|')}`); await ctx.close();
}
await browser.close();
console.log(problems.length ? `FAILED\n${problems.join('\n')}` : 'OK: automations checks passed');
process.exit(problems.length ? 1 : 0);
