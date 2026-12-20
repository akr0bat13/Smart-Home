import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, type AutoSettings, type ScheduleBody, type SchedulesData } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { Card, NumberField, Toggle } from '../shared/ui';

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const bangkokDate = (offset: number) => new Date(Date.now() + 7 * 36e5 + offset * 864e5).toISOString().slice(0, 10);
type Rule = SchedulesData['schedules'][number];
type Mode = 'every' | 'weekdays' | 'weekend' | 'custom' | 'once';
const PRESET: Record<'every' | 'weekdays' | 'weekend', number[]> = { every: [1, 2, 3, 4, 5, 6, 7], weekdays: [1, 2, 3, 4, 5], weekend: [6, 7] };
const pad = (v: string) => v.padStart(2, '0');

function RuleForm({ initial, max, onDone }: { initial?: Rule; max: number; onDone: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [name, setName] = useState(initial?.name ?? '');
  const [hh, setHh] = useState(initial ? String(Number(initial.start_time.slice(0, 2))) : '7');
  const [mm, setMm] = useState(initial ? String(Number(initial.start_time.slice(3))) : '0');
  const [minutes, setMinutes] = useState(String(initial?.minutes ?? 15));
  const initMode: Mode = initial?.once_date ? 'once' : !initial ? 'every' : (['every', 'weekdays', 'weekend'] as const).find((m) => PRESET[m].join() === initial.days.join()) ?? 'custom';
  const [mode, setMode] = useState<Mode>(initMode);
  const [days, setDays] = useState<number[]>(initial?.days.length ? initial.days : PRESET.every);
  const [offset, setOffset] = useState(0);
  const [weather, setWeather] = useState(initial?.weather ?? true);
  const [err, setErr] = useState('');
  const valid = name.trim() !== '' && Number(hh) <= 23 && Number(mm) <= 59 && hh !== '' && mm !== '' && Number(minutes) >= 1 && Number(minutes) <= max && minutes !== '' && (mode === 'once' || (mode === 'custom' ? days.length > 0 : true));
  const save = useMutation({
    mutationFn: () => {
      const body: ScheduleBody = { name: name.trim(), startTime: `${pad(hh)}:${pad(mm)}`, minutes: Number(minutes), weather,
        days: mode === 'once' ? [] : mode === 'custom' ? days : PRESET[mode], onceDate: mode === 'once' ? bangkokDate(offset) : null };
      return (initial ? api.updateSchedule(initial.id, body) : api.createSchedule(body)) as Promise<unknown>;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['irr-schedules'] }); onDone(); },
    onError: () => setErr(t('sched.saveFailed')),
  });
  return (
    <div className="stack">
      <label className="field"><span>{t('sched.name')}</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={t('sched.namePh')} /></label>
      <div className="field"><span>{t('sched.startTime')}</span>
        <div className="time-row"><NumberField label={t('sched.hours')} value={hh} min={0} max={23} unit={t('unit.h')} onChange={setHh} /><NumberField label={t('sched.minutesOfHour')} value={mm} min={0} max={59} step={5} unit={t('unit.min')} onChange={setMm} /></div></div>
      <div className="field"><span>{t('sched.duration')}</span>
        <div className="chips" role="radiogroup" aria-label={t('sched.duration')}>{['5', '10', '15', '30', '60'].filter((m) => Number(m) <= max).map((m) => <button key={m} type="button" role="radio" aria-checked={minutes === m} className="chip" onClick={() => setMinutes(m)}>{m}</button>)}</div>
        <NumberField label={t('sched.duration')} value={minutes} min={1} max={max} unit={t('unit.min')} onChange={setMinutes} /></div>
      <div className="field"><span>{t('sched.repeat')}</span>
        <div className="chips" role="radiogroup" aria-label={t('sched.repeat')}>{(['every', 'weekdays', 'weekend', 'custom', 'once'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} className="chip" onClick={() => { setMode(m); if (m === 'custom' && days.length === 7) setDays([]); }}>{t(`sched.mode.${m}`)}</button>)}</div>
        {mode === 'custom' && <div className="chips" role="group" aria-label={t('sched.days')}>{DAYS.map((d) => <button key={d} type="button" aria-pressed={days.includes(d)} aria-checked={days.includes(d)} className="chip chip-day" onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{t(`sched.d${d}`)}</button>)}</div>}
        {mode === 'once' && <div className="chips" role="radiogroup" aria-label={t('sched.once')}>{[0, 1, 2].map((o) => <button key={o} type="button" role="radio" aria-checked={offset === o} className="chip" onClick={() => setOffset(o)}>{t(`sched.day${o}`)} · {bangkokDate(o).slice(5)}</button>)}</div>}</div>
      <Toggle label={t('sched.useWeather')} checked={weather} onChange={setWeather} />
      {!initial && <p className="field-hint">{t('sched.startsOff')}</p>}
      {err && <p className="field-hint" data-invalid="true">{err}</p>}
      <div className="chips"><button type="button" className="btn" disabled={!valid || save.isPending} onClick={() => save.mutate()}>{t('sched.save')}</button><button type="button" className="btn btn-ghost" onClick={onDone}>{t('sched.cancel')}</button></div>
    </div>
  );
}

function WeatherRules({ s, can }: { s: AutoSettings; can: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState<Record<keyof AutoSettings, string | boolean>>(() => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === 'boolean' ? v : String(v)])) as never);
  const save = useMutation({ mutationFn: () => api.saveAutomationSettings(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'boolean' ? v : Number(v)])) as unknown as AutoSettings), onSuccess: () => void qc.invalidateQueries({ queryKey: ['irr-schedules'] }) });
  const num = (k: keyof AutoSettings, label: string, unit: string, min: number, max: number) => <label className="field"><span>{label}</span><NumberField label={label} value={String(f[k])} min={min} max={max} unit={unit} disabled={!can} onChange={(v) => setF({ ...f, [k]: v })} /></label>;
  const tog = (k: keyof AutoSettings, label: string) => <Toggle label={label} checked={f[k] === true} disabled={!can} onChange={(v) => setF({ ...f, [k]: v })} />;
  return (
    <details className="sched-rules">
      <summary>{t('sched.weatherRules')}</summary>
      <p className="field-hint">{t('sched.modelNote')}</p>
      <div className="stack">
        {tog('past_enabled', t('sched.ruleA'))}
        {f.past_enabled === true && <>{num('past_hours', t('sched.pastHours'), t('unit.h'), 1, 72)}{num('past_mm', t('sched.pastMm'), t('unit.mm'), 0, 200)}</>}
        {tog('forecast_enabled', t('sched.ruleB'))}
        {f.forecast_enabled === true && <>{num('forecast_hours', t('sched.fcHours'), t('unit.h'), 1, 48)}{num('forecast_mm', t('sched.fcMm'), t('unit.mm'), 0, 200)}{num('forecast_prob', t('sched.fcProb'), '%', 0, 100)}</>}
        {tog('rain_stop_enabled', t('sched.ruleC'))}
        {num('weather_max_age_min', t('sched.maxAge'), t('unit.min'), 10, 720)}
        {can ? <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>{t('sched.save')}</button> : <p className="field-hint">{t('sched.noRight')}</p>}
      </div>
    </details>
  );
}

export function IrrigationSchedule() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const { snapshot } = useHome();
  const perms = snapshot?.access.permissions ?? [];
  const canView = perms.includes('irrigation.schedule.view');
  const canManage = perms.includes('irrigation.schedule.manage');
  const autoOn = (snapshot?.liveCommands ?? []).includes('irrigation.auto');
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const q = useQuery({ queryKey: ['irr-schedules'], queryFn: api.irrigationSchedules, enabled: canView, refetchInterval: 60_000 });
  const toggle = useMutation({ mutationFn: (r: Rule) => api.updateSchedule(r.id, { enabled: !r.enabled }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['irr-schedules'] }) });
  const del = useMutation({ mutationFn: (id: string) => api.deleteSchedule(id), onSuccess: () => void qc.invalidateQueries({ queryKey: ['irr-schedules'] }) });
  if (!canView) return null;
  const d = q.data;
  const stamp = (iso: string) => new Date(iso).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  const repeat = (r: Rule) => r.once_date ? `${t('sched.mode.once')} · ${r.once_date}` : r.days.length === 7 ? t('sched.mode.every') : r.days.map((x) => t(`sched.d${x}`)).join(', ');
  const next = d?.schedules.filter((r) => r.next).sort((a, b) => Date.parse(a.next!) - Date.parse(b.next!))[0];
  return (
    <Card title={t('sched.title')} className="span-all">
      {!autoOn && <p className="note">{t('sched.autoOff')}</p>}
      <dl className="kv">
        <dt>{t('sched.next')}</dt><dd>{next ? `${stamp(next.next!)} · ${next.minutes} ${t('unit.min')} · ${next.name}` : t('sched.noNext')}</dd>
        <dt>{t('sched.tz')}</dt><dd>Asia/Bangkok</dd>
      </dl>
      {d?.schedules.length === 0 && editing === null && <p className="muted">{t('sched.empty')}</p>}
      <ul className="list">
        {d?.schedules.map((r) => editing && editing !== 'new' && editing.id === r.id ? <li key={r.id} className="list-row"><div style={{ width: '100%' }}><RuleForm initial={r} max={d.maxMinutes} onDone={() => setEditing(null)} /></div></li> : (
          <li key={r.id} className="list-row" style={{ alignItems: 'flex-start' }}>
            <div>
              <strong>{r.name}</strong> <span className="muted">· {t('sched.src.smart_home')}</span>
              <p className="muted">{r.start_time} · {r.minutes} {t('unit.min')} · {repeat(r)}</p>
              <p className="muted">{r.weather ? t('sched.weatherOn') : t('sched.weatherOff')}{r.enabled && r.next ? ` · ${t('sched.next')}: ${stamp(r.next)}` : ` · ${t('sched.off')}`}</p>
            </div>
            <div className="chips">
              <Toggle label={t('sched.enabled')} checked={r.enabled} disabled={!canManage || toggle.isPending} onChange={() => toggle.mutate(r)} />
              {canManage && <button type="button" className="btn btn-ghost" aria-label={t('sched.edit')} onClick={() => setEditing(r)}><Pencil size={16} /></button>}
              {canManage && <button type="button" className="btn btn-ghost" aria-label={t('sched.delete')} onClick={() => { if (window.confirm(t('sched.confirmDelete'))) del.mutate(r.id); }}><Trash2 size={16} /></button>}
            </div>
          </li>
        ))}
      </ul>
      {editing === 'new' && d && <RuleForm max={d.maxMinutes} onDone={() => setEditing(null)} />}
      {canManage && editing === null && <button type="button" className="btn" onClick={() => setEditing('new')}><Plus size={16} />{t('sched.add')}</button>}
      {!canManage && <p className="field-hint">{t('sched.noRight')}</p>}
      {d && <WeatherRules key={JSON.stringify(d.settings)} s={d.settings} can={perms.includes('irrigation.weather.manage')} />}
      {d && d.runs.length > 0 && <>
        <h3>{t('sched.history')}</h3>
        <ul className="list">{d.runs.slice(0, 10).map((r) => (
          <li key={`${r.schedule_id}${r.planned_for}`} className="list-row"><div><strong>{stamp(r.planned_for)}</strong> · {r.schedule_name}
            <p className="muted">{t(`sched.res.${r.result}`)}{r.detail ? ` — ${r.detail}` : ''}</p></div></li>))}</ul>
      </>}
      <p className="field-hint">{t('sched.deps')}</p>
    </Card>
  );
}
