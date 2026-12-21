import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Droplets, Pencil, Plus, Trash2 } from 'lucide-react';
import { type AutomationsData, api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { Card, PageHeader, Pill, Toggle } from '../shared/ui';
import { AutoRunNotice, RuleForm, type Rule, refreshRules } from '../widgets/IrrigationSchedule';

type Auto = AutomationsData['automations'][number];
const CATS = ['garden', 'climate', 'lighting', 'appliances', 'security', 'energy'] as const;
const toRule = (a: Auto): Rule => ({ id: a.id, name: a.name, start_time: a.trigger.time, minutes: a.action.minutes, days: a.trigger.type === 'time' ? a.trigger.days : [], once_date: a.trigger.type === 'once' ? a.trigger.date : null, weather: a.conditions.length > 0, enabled: a.enabled, next: a.next, source: a.source });

/** Live: one place for every automatic rule. Irrigation schedules come from the same table the Garden page edits. */
export function LiveAutomations() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const { snapshot } = useHome();
  const perms = snapshot?.access.permissions ?? [];
  const canManage = perms.includes('irrigation.schedule.manage') && perms.includes('irrigation.start');
  const autoOn = (snapshot?.liveCommands ?? []).includes('irrigation.auto');
  const q = useQuery({ queryKey: ['automations'], queryFn: api.automations, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const [cat, setCat] = useState<string>('all');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const toggle = useMutation({ mutationFn: (a: Auto) => api.updateSchedule(a.id, { enabled: !a.enabled }), onSuccess: () => void refreshRules(qc) });
  const del = useMutation({ mutationFn: (id: string) => api.deleteSchedule(id), onSuccess: () => void refreshRules(qc) });
  const d = q.data;
  const stamp = (iso: string) => new Date(iso).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  const days = (a: Auto) => a.trigger.type === 'once' ? `${t('sched.mode.once')} ${a.trigger.date}` : a.trigger.days.length === 7 ? t('sched.mode.every') : a.trigger.days.map((x) => t(`sched.d${x}`)).join(', ');
  const cond = (a: Auto) => a.conditions.length === 0 ? t('auto.noConditions') : a.conditions.map((c) => [c.past ? `${t('auto.noRecentRain')} (${c.past.hours} ${t('unit.h')}, ${c.past.mm} ${t('unit.mm')})` : '', c.forecast ? `${t('auto.noRainExpected')} (${c.forecast.hours} ${t('unit.h')})` : ''].filter(Boolean).join('; ') || t('auto.weatherOnly')).join('; ');
  const list = (d?.automations ?? []).filter((a) => cat === 'all' || a.category === cat);
  const active = (d?.automations ?? []).filter((a) => a.enabled).length;
  const off = (d?.automations ?? []).length - active;
  const next = (d?.automations ?? []).filter((a) => a.enabled && a.next).sort((a, b) => Date.parse(a.next!) - Date.parse(b.next!))[0];
  const result = (r?: string) => (r ? t(`sched.res.${r}`) : t('auto.never'));
  return (
    <>
      <PageHeader title={t('nav.automations')} action={canManage && editing === null ? <button type="button" className="btn" onClick={() => setEditing('new')}><Plus size={16} />{t('auto.create')}</button> : undefined} />
      <AutoRunNotice on={autoOn} />
      <Card>
        <div className="auto-head">
          <div className="auto-stat"><strong>{active}</strong><span className="muted">{t('auto.active')}</span></div>
          <div className="auto-stat"><strong>{off}</strong><span className="muted">{t('auto.disabled')}</span></div>
          <div className="auto-stat"><strong>{next ? stamp(next.next!) : '—'}</strong><span className="muted">{t('sched.next')}{next ? ` · ${next.name}` : ''}</span></div>
        </div>
      </Card>
      <div className="chips" role="radiogroup" aria-label={t('auto.category')}>
        <button type="button" role="radio" aria-checked={cat === 'all'} className="chip" onClick={() => setCat('all')}>{t('auto.cat.all')}</button>
        {CATS.filter((c) => d?.categories.find((x) => x.id === c)?.connected).map((c) => <button key={c} type="button" role="radio" aria-checked={cat === c} className="chip" onClick={() => setCat(c)}>{t(`auto.cat.${c}`)}</button>)}
      </div>
      {d && <p className="field-hint">{t('auto.notConnected')}: {CATS.filter((c) => !d.categories.find((x) => x.id === c)?.connected).map((c) => t(`auto.cat.${c}`)).join(', ')}</p>}
      {editing === 'new' && d && <Card title={t('auto.create')}><p className="muted">{t('auto.when')} → {t('auto.if')} → {t('auto.do')}: {t('auto.createHint')}</p><RuleForm max={d.maxMinutes} onDone={() => setEditing(null)} /></Card>}
      {d && list.length === 0 && editing === null && <p className="muted">{t('auto.emptyLive')}</p>}
      <div className="grid grid-2">
        {list.map((a) => editing === a.id ? <Card key={a.id} title={a.name}><RuleForm initial={toRule(a)} max={d!.maxMinutes} onDone={() => setEditing(null)} /></Card> : (
          <Card key={a.id} className="auto-card">
            <div className="ac-head">
              <div className="ac-title"><h2><Droplets size={18} /> {a.name}</h2><p className="muted">{t('auto.cat.garden')} · {a.device}</p></div>
              <Pill tone={a.enabled ? 'good' : 'off'}>{a.enabled ? t('auto.on') : t('auto.off')}</Pill>
            </div>
            <dl className="kv">
              <dt>{t('auto.when')}</dt><dd>{days(a)} · {a.trigger.time}</dd>
              <dt>{t('auto.if')}</dt><dd>{cond(a)}</dd>
              <dt>{t('auto.do')}</dt><dd>{t('auto.irrigate')} {a.action.minutes} {t('unit.min')}</dd>
              <dt>{t('sched.next')}</dt><dd>{a.enabled && a.next ? stamp(a.next) : '—'}</dd>
              <dt>{t('auto.last')}</dt><dd>{a.last ? `${stamp(a.last.planned_for)} · ${result(a.last.result)}` : t('auto.never')}</dd>
            </dl>
            <div className="auto-actions">
              <Toggle label={`${t('sched.enabled')}: ${a.name}`} checked={a.enabled} disabled={!canManage || toggle.isPending} onChange={() => toggle.mutate(a)} />
              {canManage && <button type="button" className="btn btn-ghost" aria-label={t('sched.edit')} onClick={() => setEditing(a.id)}><Pencil size={16} /></button>}
              {canManage && <button type="button" className="btn btn-ghost" aria-label={t('sched.delete')} onClick={() => { if (window.confirm(t('sched.confirmDelete'))) del.mutate(a.id); }}><Trash2 size={16} /></button>}
              <button type="button" className="btn btn-ghost" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>{t('auto.history')}</button>
            </div>
            {open === a.id && <HistoryList runs={(d?.history ?? []).filter((r) => r.schedule_id === a.id)} stamp={stamp} />}
          </Card>
        ))}
      </div>
      {d && d.history.length > 0 && <Card title={t('auto.journal')}><HistoryList runs={d.history.slice(0, 20)} stamp={stamp} named /></Card>}
    </>
  );
}

function HistoryList({ runs, stamp, named }: { runs: AutomationsData['history']; stamp: (iso: string) => string; named?: boolean }) {
  const { t } = useT();
  if (runs.length === 0) return <p className="muted">{t('auto.never')}</p>;
  return (
    <ul className="list">{runs.map((r) => (
      <li key={`${r.schedule_id}${r.planned_for}`} className="list-row"><div>
        <strong>{named ? `${r.schedule_name} · ` : ''}{stamp(r.planned_for)}</strong>
        <p className="muted">{t('auto.planned')}: {stamp(r.planned_for)} · {t('auto.executed')}: {stamp(r.executed_at)} · Sprinkler Controller · {t('auto.src.schedule')}</p>
        <p className="muted">{t(`sched.res.${r.result}`)}{r.detail ? ` — ${r.detail}` : ''}{r.cycle_started ? ` · ${t('auto.cycle')}: ${r.cycle_sec != null ? Math.round(r.cycle_sec / 60) : '?'} ${t('unit.min')}${r.cycle_liters != null ? `, ${r.cycle_liters.toFixed(1)} ${t('unit.l')}` : ''}` : ''}</p>
      </div></li>))}</ul>
  );
}
