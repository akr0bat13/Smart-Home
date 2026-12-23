import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, Cloud, Droplets, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { type AutomationsData, api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { clockTime, dayLabel, ruleLink, upcoming } from '../shared/lib/when';
import { BottomSheet, Card, EmptyState, Pill, Toggle } from '../shared/ui';
import { AutoRunNotice, RuleForm, type Rule, WeatherRules, refreshRules } from '../widgets/IrrigationSchedule';

type Auto = AutomationsData['automations'][number];
type Run = AutomationsData['history'][number];
const CATS = ['garden', 'climate', 'lighting', 'appliances', 'security', 'energy'] as const;
const toRule = (a: Auto): Rule => ({ id: a.id, name: a.name, start_time: a.trigger.time, minutes: a.action.minutes, days: a.trigger.type === 'time' ? a.trigger.days : [], once_date: a.trigger.type === 'once' ? a.trigger.date : null, weather: a.conditions.length > 0, enabled: a.enabled, next: a.next, source: a.source });
/** done/stopped = ran; skipped_* = deliberately not started (not an error); error = failed. */
type Last = { result: string; detail?: string | null };
/** One honest label per run: a forecast the run went ahead of is said out loud. */
export const resultKey = (r: Last) => (r.result === 'done' && r.detail?.includes('forecast') ? 'sched.res.done_forecast' : `sched.res.${r.result}`);
export const runKind = (r: string): 'done' | 'skipped' | 'error' => (r === 'done' || r === 'stopped_rain' ? 'done' : r === 'error' ? 'error' : 'skipped');

/** One query for every screen; Home and Garden read the same cache entry. */
function useRules() {
  const { snapshot } = useHome();
  const perms = snapshot?.access.permissions ?? [];
  const q = useQuery({ queryKey: ['automations'], queryFn: api.automations, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const canManage = perms.includes('irrigation.schedule.manage') && perms.includes('irrigation.start');
  const autoOn = (snapshot?.liveCommands ?? []).includes('irrigation.auto');
  return { ...q, canManage, autoOn, d: q.data };
}

/** Status of the rule itself, kept apart from the result of any single run. */
function statusOf(a: Auto, autoOn: boolean): { key: string; tone: 'good' | 'off' | 'warn' } {
  if (!a.enabled) return { key: 'auto.st.off', tone: 'off' };
  if (a.last?.result === 'error') return { key: 'auto.st.error', tone: 'warn' };
  if (!autoOn) return { key: 'auto.st.blocked', tone: 'warn' };
  return { key: 'auto.st.on', tone: 'good' };
}

function useText() {
  const { t, lang } = useT();
  const days = (a: Auto) => a.trigger.type === 'once' ? `${t('sched.mode.once')} · ${a.trigger.date}` : a.trigger.days.length === 7 ? t('sched.mode.every') : a.trigger.days.map((x) => t(`sched.d${x}`)).join(', ');
  const when = (iso: string) => `${dayLabel(iso, lang, t).toLowerCase()}, ${clockTime(Date.parse(iso), lang)}`;
  const stamp = (iso: string) => `${dayLabel(iso, lang, t)}, ${clockTime(Date.parse(iso), lang)}`;
  return { t, lang, days, when, stamp };
}

export function LiveAutomations() {
  return (
    <Routes>
      <Route index element={<RuleList />} />
      <Route path="journal" element={<Journal />} />
      <Route path="new" element={<Editor />} />
      <Route path=":id" element={<Detail />} />
      <Route path=":id/edit" element={<Editor />} />
    </Routes>
  );
}

function RuleList() {
  const { d, canManage, autoOn } = useRules();
  const { t, lang, days, when } = useText();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all');
  const [cat, setCat] = useState('all');
  const toggle = useMutation({ mutationFn: (a: Auto) => api.updateSchedule(a.id, { enabled: !a.enabled }), onSuccess: () => void refreshRules(qc) });
  const all = d?.automations ?? [];
  const connected = CATS.filter((c) => d?.categories.find((x) => x.id === c)?.connected);
  const list = all.filter((a) => (filter === 'all' || (filter === 'on') === a.enabled) && (cat === 'all' || a.category === cat));
  const enabled = all.filter((a) => a.enabled);
  const next = upcoming(enabled)[0];
  return (
    <div className="rules">
      <header className="rules-head">
        <h1>{t('nav.automations')}</h1>
        <Link to="/automations/journal" className="btn btn-quiet rules-journal"><History size={18} aria-hidden />{t('auto.journalBtn')}</Link>
        {canManage && <Link to="/automations/new" className="btn btn-primary rules-create"><Plus size={20} aria-hidden />{t('auto.createBtn')}</Link>}
      </header>
      <AutoRunNotice on={autoOn} />
      {d && (
        <section className="card rules-sum" aria-label={t('auto.summary')}>
          <div><strong>{enabled.length}</strong><span className="muted">{t('auto.enabledLabel')}</span></div>
          <div>{next && autoOn ? <><strong>{clockTime(Date.parse(next.next!), lang)}</strong><span className="muted">{t('auto.nextRun')} · {dayLabel(next.next!, lang, t).toLowerCase()}{enabled.length > 1 ? ` · ${next.name}` : ''}</span></>
            : <><strong>—</strong><span className="muted">{enabled.length && !autoOn ? t('auto.st.blocked') : t('auto.noNext')}</span></>}</div>
        </section>
      )}
      <div className="chips" role="radiogroup" aria-label={t('auto.filter')}>
        {(['all', 'on', 'off'] as const).map((f) => <button key={f} type="button" role="radio" aria-checked={filter === f} className={`chip ${filter === f ? 'is-on' : ''}`} onClick={() => setFilter(f)}>{t(`auto.f.${f}`)}</button>)}
        {connected.length > 1 && <>
          <button type="button" role="radio" aria-checked={cat === 'all'} className={`chip ${cat === 'all' ? 'is-on' : ''}`} onClick={() => setCat('all')}>{t('auto.cat.all')}</button>
          {connected.map((c) => <button key={c} type="button" role="radio" aria-checked={cat === c} className={`chip ${cat === c ? 'is-on' : ''}`} onClick={() => setCat(c)}>{t(`auto.cat.${c}`)}</button>)}</>}
      </div>
      {!d && <div className="skeleton" aria-busy="true" style={{ height: 160 }} />}
      {d && list.length === 0 && <EmptyState text={all.length === 0 ? t('auto.emptyLive') : t('auto.emptyFilter')} />}
      <div className="rules-grid">
        {list.map((a) => {
          const st = statusOf(a, autoOn);
          const lastKind = a.last ? runKind(a.last.result) : null;
          return (
            <article key={a.id} className="card rule">
              <div className="rule-top">
                <span className="g-icon rule-icon"><Droplets size={24} aria-hidden /></span>
                <Link to={ruleLink(a.id)} className="rule-title"><strong>{a.name}</strong><span className={`st-${st.tone === 'warn' ? 'warn' : st.tone === 'good' ? 'good' : 'off'}`}>{t(st.key)}</span></Link>
                {canManage && <Toggle label={`${t('sched.enabled')}: ${a.name}`} checked={a.enabled} disabled={toggle.isPending} onChange={() => toggle.mutate(a)} />}
              </div>
              <Link to={ruleLink(a.id)} className="rule-body">
                <span className="rule-line"><Clock size={18} aria-hidden />{days(a)} · {a.trigger.time}</span>
                {a.conditions.length > 0 && <span className="rule-line"><Cloud size={18} aria-hidden />{t('home.byWeather')}</span>}
                <span className="rule-line"><Droplets size={18} aria-hidden />{t('auto.irrigateShort', { n: a.action.minutes })}</span>
                {lastKind && lastKind !== 'done' && a.last && <span className={`rule-line ${lastKind === 'error' ? 'st-warn' : ''}`}>{t(lastKind === 'error' ? 'auto.lastError' : 'auto.lastSkipped')}: {t(resultKey(a.last)).replace(/^Пропущен: /, '')}</span>}
                {a.forecastWarning && <span className="rule-line"><Cloud size={18} aria-hidden />{t('auto.fcWarn')}</span>}
                <span className="rule-next muted">{a.enabled && a.next ? t('auto.nextWhen', { when: when(a.next) }) : t('auto.noNextRule')}<ChevronRight size={18} aria-hidden /></span>
              </Link>
            </article>
          );
        })}
      </div>
    </div>
  );
}

/** Weather condition text that mirrors exactly what the scheduler checks (apps/api/src/live/schedule.ts decide()). */
function Conditions({ a }: { a: Auto }) {
  const { t } = useT();
  const c = a.conditions[0];
  if (!c) return <p className="muted">{t('auto.noConditions')}</p>;
  return (
    <ul className="plain">
      {c.past && <li>{t('auto.cond.past', { h: c.past.hours, mm: c.past.mm })}</li>}
      {c.forecast && <li>{t('auto.cond.fc', { h: c.forecast.hours, mm: c.forecast.mm })}{c.forecast.probability > 0 ? ` ${t('auto.cond.fcProb', { p: c.forecast.probability })}` : ''}</li>}
      {c.rainNow && <li>{t('auto.cond.now', { v: c.rainNow.mmPerHour })}</li>}
      {c.rainStop && <li>{t('auto.cond.stop', { v: c.rainStop.mmPerHour })}</li>}
      {!c.past && !c.forecast && !c.rainNow && !c.rainStop && <li>{t('auto.cond.only')}</li>}
      <li className="muted">{t('auto.cond.fresh')}</li>
    </ul>
  );
}

function Detail() {
  const { id } = useParams();
  const { d, canManage, autoOn, isLoading } = useRules();
  const { t, lang, days, stamp } = useText();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const toggle = useMutation({ mutationFn: (a: Auto) => api.updateSchedule(a.id, { enabled: !a.enabled }), onSuccess: () => void refreshRules(qc) });
  const del = useMutation({ mutationFn: (rid: string) => api.deleteSchedule(rid), onSuccess: () => { void refreshRules(qc); nav('/automations', { replace: true }); } });
  const a = d?.automations.find((x) => x.id === id);
  if (isLoading) return <div className="skeleton" aria-busy="true" style={{ height: 240 }} />;
  if (!a) return <><Back /><EmptyState text={t('auto.notFound')} action={<Link to="/automations" className="btn">{t('nav.automations')}</Link>} /></>;
  const st = statusOf(a, autoOn);
  const runs = (d?.history ?? []).filter((r) => r.schedule_id === a.id);
  return (
    <div className="rules rule-detail">
      <Back />
      <header className="rule-dh">
        <h1>{a.name}</h1>
        <Pill tone={st.tone}>{t(st.key)}</Pill>
        {canManage && <Toggle label={`${t('sched.enabled')}: ${a.name}`} checked={a.enabled} disabled={toggle.isPending} onChange={() => toggle.mutate(a)} />}
      </header>
      <AutoRunNotice on={autoOn} />
      <Card title={<><Clock size={20} aria-hidden /> {t('auto.when')}</>}><p>{days(a)} · {a.trigger.time} <span className="muted">· Asia/Bangkok</span></p></Card>
      <Card title={<><Cloud size={20} aria-hidden /> {t('auto.if')}</>}><Conditions a={a} /></Card>
      <Card title={<><Droplets size={20} aria-hidden /> {t('auto.do')}</>}><p>{t('auto.irrigateShort', { n: a.action.minutes })} <span className="muted">· {a.device}</span></p></Card>
      <Card>
        <dl className="kv">
          <dt>{t('sched.next')}</dt><dd>{a.enabled && a.next ? stamp(a.next) : '—'}</dd>
          <dt>{t('auto.last')}</dt><dd>{a.last ? `${stamp(a.last.planned_for)} · ${t(resultKey(a.last))}` : t('auto.never')}</dd>
          <dt>{t('auto.category')}</dt><dd>{t(`auto.cat.${a.category}`)}</dd>
        </dl>
      </Card>
      <Card title={t('auto.history')} action={<Link to={`/automations/journal?rule=${encodeURIComponent(a.id)}`} className="link-btn">{t('auto.fullJournal')}</Link>}>
        <RunList runs={runs.slice(0, 5)} lang={lang} />
      </Card>
      {canManage ? (
        <div className="sheet-actions">
          <Link to={`/automations/${encodeURIComponent(a.id)}/edit`} className="btn btn-primary btn-lg"><Pencil size={18} aria-hidden />{t('sched.edit')}</Link>
          <button type="button" className="btn btn-quiet btn-lg" onClick={() => setConfirm(true)}><Trash2 size={18} aria-hidden />{t('sched.delete')}</button>
        </div>
      ) : <p className="field-hint">{t('sched.noRight')}</p>}
      {confirm && (
        <BottomSheet title={t('auto.delTitle')} onClose={() => setConfirm(false)}>
          <p>{t('auto.delText', { name: a.name })}</p>
          <div className="sheet-actions">
            <button type="button" className="btn btn-quiet btn-lg" onClick={() => setConfirm(false)}>{t('sched.cancel')}</button>
            <button type="button" className="btn btn-stop btn-lg" disabled={del.isPending} onClick={() => del.mutate(a.id)}>{t('sched.delete')}</button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

const Back = () => { const { t } = useT(); return <Link to="/automations" className="back"><ChevronLeft size={18} />{t('nav.automations')}</Link>; };

function Editor() {
  const { id } = useParams();
  const { d, canManage, isLoading } = useRules();
  const { t } = useT();
  const nav = useNavigate();
  const { snapshot } = useHome();
  const sched = useQuery({ queryKey: ['irr-schedules'], queryFn: api.irrigationSchedules, refetchInterval: 30_000 });
  const a = id ? d?.automations.find((x) => x.id === id) : undefined;
  if (isLoading) return <div className="skeleton" aria-busy="true" style={{ height: 240 }} />;
  if (!canManage) return <><Back /><p className="field-hint">{t('sched.noRight')}</p></>;
  if (id && !a) return <><Back /><EmptyState text={t('auto.notFound')} /></>;
  const done = () => nav(a ? ruleLink(a.id) : '/automations', { replace: true });
  return (
    <div className="rules rule-editor">
      <Link to={a ? ruleLink(a.id) : '/automations'} className="back"><ChevronLeft size={18} />{a ? a.name : t('nav.automations')}</Link>
      <h1>{a ? t('auto.editTitle') : t('auto.create')}</h1>
      <RuleForm key={a?.id ?? 'new'} initial={a ? toRule(a) : undefined} max={d?.maxMinutes ?? 60} onDone={done}>
        {sched.data && <WeatherRules key={JSON.stringify(sched.data.settings)} s={sched.data.settings} can={(snapshot?.access.permissions ?? []).includes('irrigation.weather.manage')} />}
      </RuleForm>
    </div>
  );
}

function RunList({ runs, lang, named }: { runs: Run[]; lang: 'ru' | 'en'; named?: boolean }) {
  const { t } = useT();
  const { stamp } = useText();
  if (runs.length === 0) return <p className="muted">{t('auto.never')}</p>;
  return (
    <ul className="list">{runs.map((r) => {
      const k = runKind(r.result);
      return (
        <li key={`${r.schedule_id}${r.planned_for}`} className="list-row run-row">
          <div>
            {named && r.schedule_id ? <Link to={ruleLink(r.schedule_id)} className="device-name">{r.schedule_name}</Link> : named ? <strong>{r.schedule_name}</strong> : null}
            <p className="muted">{stamp(r.planned_for)}</p>
            {r.detail && <p className="muted small">{r.detail.startsWith('start timeout') ? `${t('sched.detail.timeout')} (${r.detail})` : r.detail}</p>}
            {r.trace && r.trace.length > 0 && <details className="about"><summary>{t('auto.trace')}</summary><pre className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{r.trace.join('\n')}</pre></details>}
            {r.cycle_started && <p className="muted small">{t('auto.cycle')}: {r.cycle_sec != null ? `${Math.round(r.cycle_sec / 60)} ${t('unit.min')}` : '?'}{r.cycle_liters != null ? ` · ${r.cycle_liters.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { maximumFractionDigits: 1 })} ${t('unit.l')}` : ''}</p>}
          </div>
          <Pill tone={k === 'done' ? 'good' : k === 'error' ? 'warn' : 'neutral'}>{t(resultKey(r))}</Pill>
        </li>
      );
    })}</ul>
  );
}

function Journal() {
  const { d } = useRules();
  const { t, lang } = useT();
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState<'all' | 'done' | 'skipped' | 'error'>('all');
  const rule = sp.get('rule');
  const name = d?.automations.find((x) => x.id === rule)?.name;
  const runs = (d?.history ?? []).filter((r) => (!rule || r.schedule_id === rule) && (f === 'all' || runKind(r.result) === f));
  return (
    <div className="rules">
      <Back />
      <h1>{t('auto.journal')}</h1>
      {rule && <p className="muted">{name ?? ''} · <button type="button" className="link-btn" onClick={() => setSp({})}>{t('auto.allRules')}</button></p>}
      <div className="chips" role="radiogroup" aria-label={t('auto.filter')}>
        {(['all', 'done', 'skipped', 'error'] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={f === k} className={`chip ${f === k ? 'is-on' : ''}`} onClick={() => setF(k)}>{t(`auto.j.${k}`)}</button>)}
      </div>
      {!d ? <div className="skeleton" aria-busy="true" style={{ height: 160 }} /> : runs.length === 0 ? <EmptyState text={t('auto.journalEmpty')} /> : <Card><RunList runs={runs} lang={lang} named={!rule} /></Card>}
    </div>
  );
}

