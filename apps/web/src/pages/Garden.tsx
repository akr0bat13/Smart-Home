import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Device } from '@smart-home/shared';
import { CloudRain, Sun, Cloud, CloudSun, CloudLightning, Play, Square } from 'lucide-react';
import { type IrrigationState, ofType, stateOf } from '../entities/device/model';
import { api, ApiError } from '../shared/api/client';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp, fmtWeekday, mmss } from '../shared/lib/format';
import { Card, PageHeader, Pill, Segmented, Toggle } from '../shared/ui';

const wx = { sunny: Sun, partly: CloudSun, cloudy: Cloud, rain: CloudRain, storm: CloudLightning } as const;
const DURATIONS = ['5', '10', '15', '20'] as const;

/** Real controller: valve state and battery exactly as the gateway reports them. No schedule, no water use. Start stays locked (see the note). */
const dur = (sec: number | null, unit: string, secUnit: string) => (sec == null ? '—' : sec < 120 ? `${sec} ${secUnit}` : `${Math.round(sec / 60)} ${unit}`);

const PRESETS = ['2', '5', '10', '15', '30', '60'];
type Hist = Awaited<ReturnType<typeof api.irrigationHistory>>;
function HistoryCard({ data }: { data: Hist }) {
  const { t, lang } = useT();
  const [period, setPeriod] = useState<'1' | '7' | '30' | 'all'>('7');
  // Asia/Bangkok has no DST: local day starts at UTC+7 midnight
  const bangkokMidnight = (() => { const n = Date.now() + 7 * 36e5; return n - (n % 864e5) - 7 * 36e5; })();
  const from = period === 'all' ? 0 : period === '1' ? bangkokMidnight : Date.now() - Number(period) * 864e5;
  const runs = data.runs.filter((r) => Date.parse(r.ended_at) >= from);
  const full = runs.filter((r) => r.observation !== 'partial');
  const fullWater = full.filter((r) => r.liters != null);
  const confirmedSec = full.reduce((a, r) => a + (r.duration_sec ?? 0), 0);
  const liters = fullWater.reduce((a, r) => a + Number(r.liters), 0);
  const days = data.days.filter((d) => d.measured > 0 && Date.parse(d.day) >= from - 864e5);
  const max = Math.max(1, ...days.map((d) => d.liters));
  const since = data.since ? new Date(data.since).toLocaleString(lang, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : null;
  return (
    <Card title={t('garden.runHistory')} className="span-all">
      <div className="ctl-row"><span className="ctl-label">{t('garden.period')}</span>
        <Segmented label={t('garden.period')} value={period} onChange={setPeriod} options={[{ value: '1', label: t('garden.today') }, { value: '7', label: t('garden.week') }, { value: '30', label: t('garden.month') }, { value: 'all', label: t('garden.allTime') }]} /></div>
      {since && <p className="muted">{t('garden.since')} {since}. {t('garden.noEarlier')}</p>}
      {runs.length === 0 ? <p className="muted">{t('garden.runHistoryEmpty')}</p> : (
        <>
          <dl className="kv">
            <dt>{t('garden.cycles')}</dt><dd>{runs.length}</dd>
            <dt>{t('garden.fullCycles')}</dt><dd>{full.length}</dd>
            <dt>{t('garden.totalTime')}</dt><dd>{full.length ? dur(confirmedSec, t('unit.min'), t('unit.sec')) : '—'}</dd>
            <dt>{t('garden.water')}</dt><dd>{fullWater.length ? `${liters.toFixed(1)} ${t('unit.l')}` : '—'}</dd>
            <dt>{t('garden.avgCycle')}</dt><dd>{fullWater.length ? `${(liters / fullWater.length).toFixed(1)} ${t('unit.l')}` : '—'}</dd>
          </dl>
          {days.length >= 2 && (
            <div role="img" aria-label={t('garden.byDay')} style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 80 }}>
              {days.map((d) => <div key={d.day} title={`${d.day}: ${d.liters.toFixed(1)} ${t('unit.l')}`} style={{ flex: 1, height: `${Math.max(4, (d.liters / max) * 100)}%`, background: 'var(--accent, #5cc8a0)', borderRadius: 3 }} />)}
            </div>
          )}
          <ul className="list">
            {runs.slice(0, 10).map((r) => (
              <li key={r.ended_at} className="list-row"><div><strong>{new Date(r.ended_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}</strong>
                <p className="muted">{dur(r.duration_sec, t('unit.min'), t('unit.sec'))} · {r.liters == null ? t('garden.waterUnknown') : `${Number(r.liters).toFixed(1)} ${t('unit.l')}`} · {t(r.source === 'smart_home' ? 'garden.srcApp' : 'garden.srcUnknown')}{r.observation === 'partial' && ` · ${t('garden.partialObs')}`}</p></div></li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function LiveGarden({ device }: { device: Device }) {
  const { t, lang } = useT();
  const s = device.state as { zones: { open: boolean | null }[]; batteryPct: number | null; countdownMin?: number | null; leftMin?: number | null; weatherDelay?: string | null; weatherSwitch?: boolean | null; scheduleEnabled?: boolean | null; lastRunSec?: number | null; lastRunLiters?: number | null; totalLiters?: number | null; flowLpm?: number | null; conflict?: boolean; run?: { startedAt: number | null; totalMin: number | null } | null };
  const l = (v?: number | null) => (v == null ? '—' : `${v.toFixed(1)} ${t('unit.l')}`);
  const dead = !!device.stale || device.availability !== 'online';
  const at = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—');
  const open = s.zones[0]?.open;
  const { snapshot } = useHome();
  const perms = snapshot?.access.permissions ?? [];
  const canStop = perms.includes('irrigation.stop');
  const canDuration = perms.includes('irrigation.duration') && (snapshot?.liveCommands ?? []).includes('irrigation.duration');
  const canStart = perms.includes('irrigation.start') && (snapshot?.liveCommands ?? []).includes('irrigation.start');
  const hist = useQuery({ queryKey: ['irr-history'], queryFn: api.irrigationHistory, enabled: perms.includes('irrigation.analytics'), refetchInterval: open ? 20_000 : 120_000 });
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState('2');
  const [custom, setCustom] = useState('');
  const maxMin = snapshot?.irrigationMaxMin ?? 60;
  const mins = choice === 'other' ? custom : choice;
  const validMin = Number.isInteger(Number(mins)) && Number(mins) >= 1 && Number(mins) <= maxMin && mins !== '';
  const send = async (cmd: object) => {
    setNote(t('live.pending'));
    try { await api.liveCommand(device.id, cmd); setNote(t('live.confirmed')); }
    catch (e) { setNote(t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : 'live.failed')); }
  };
  return (
    <>
      <PageHeader title={t('nav.garden')} action={<Pill tone={dead ? 'off' : open ? 'good' : 'neutral'}>{dead ? t('st.offline') : open ? t('garden.running') : t('state.idle')}</Pill>} />
      <div className="grid garden-grid">
        <Card title={device.name}>
          {device.stale && <p className="note">{t('live.stale')}: {at(device.syncedAt)}</p>}
          <dl className="kv">
            <dt>{t('garden.valve')}</dt><dd>{open == null ? t('st.unknown') : open ? t('garden.valveOpen') : t('garden.valveClosed')}</dd>
            <dt>{t('garden.battery')}</dt><dd>{s.batteryPct != null ? `${s.batteryPct}%` : '—'}</dd>
            {s.countdownMin != null && <><dt>{t('garden.manualDuration')}</dt><dd>{s.countdownMin} {t('unit.min')}</dd></>}
            {open && s.leftMin != null && <><dt>{t('garden.remaining')}</dt><dd>{s.leftMin} {t('unit.min')}</dd></>}
            {open && s.run?.totalMin && s.leftMin != null && <><dt>{t('garden.running')}</dt><dd><progress max={s.run.totalMin} value={Math.max(0, s.run.totalMin - s.leftMin)} aria-label={t('garden.running')} /></dd></>}
            {s.conflict && <><dt>{t('garden.valve')}</dt><dd>{t('garden.conflict')}</dd></>}
            {open && s.flowLpm != null && <><dt>{t('garden.flow')}</dt><dd>{s.flowLpm.toFixed(1)} {t('unit.lpm')}</dd></>}
            <dt>{t('live.updated')}</dt><dd>{at(device.lastSeen)}</dd>
          </dl>
          {canStop && open !== false && <button type="button" className="btn" disabled={dead} onClick={() => void send({ type: 'irrigation_stop' })}><Square size={16} />{t('garden.stop')}</button>}
          {(canDuration || canStart) && (
            <div className="stack">
              <span className="ctl-label">{t('garden.duration')}</span>
              <div className="chips" role="radiogroup" aria-label={t('garden.duration')}>
                {[...PRESETS.filter((m) => Number(m) <= maxMin), 'other'].map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={choice === m} className={choice === m ? 'chip chip-on' : 'chip'} disabled={dead}
                    onClick={() => { setChoice(m); if (!canStart && m !== 'other') void send({ type: 'irrigation_duration', minutes: Number(m) }); }}>{m === 'other' ? t('garden.other') : `${m} ${t('unit.min')}`}</button>
                ))}
              </div>
              {choice === 'other' && <label className="field"><span className="muted">{t('garden.customMin')} (1–{maxMin})</span>
                <input type="number" inputMode="numeric" min={1} max={maxMin} value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={!validMin} /></label>}
            </div>
          )}
          {canStart && open === false && <button type="button" className="btn btn-lg" disabled={dead || !validMin} onClick={() => void send({ type: 'irrigation_start', minutes: Number(mins) })}><Play size={16} />{t('garden.run')}{validMin ? ` · ${mins} ${t('unit.min')}` : ''}</button>}
          {note && <p className="muted">{note}</p>}
          {!canStart && open !== true && <p className="note">{t(perms.includes('irrigation.start') ? 'garden.startOff' : 'garden.startNoRight')}</p>}
          {open === true && <p className="note">{t('garden.alreadyRunning')}</p>}
        </Card>
        {s.totalLiters != null && (
          <Card title={t('garden.water')}>
            <dl className="kv">
              <dt>{t('garden.lastRun')}</dt><dd>{s.lastRunSec != null ? `${s.lastRunSec >= 120 ? `${Math.round(s.lastRunSec / 60)} ${t('unit.min')}` : `${s.lastRunSec} ${t('unit.sec')}`} · ${l(s.lastRunLiters)}` : '—'}</dd>
              <dt>{t('garden.total')}</dt><dd>{l(s.totalLiters)}</dd>
            </dl>
          </Card>
        )}
        {s.weatherSwitch != null && (
          <Card title={t('garden.weatherCtl')}>
            <dl className="kv">
              <dt>{t('garden.tuyaWeather')}</dt><dd>{s.weatherSwitch ? t('garden.on') : t('garden.off')}</dd>
              <dt>{t('garden.smartIrrigation')}</dt><dd>{s.scheduleEnabled ? t('garden.on') : t('garden.off')}</dd>
            </dl>
          </Card>
        )}
        {hist.data && <HistoryCard data={hist.data} />}
      </div>
    </>
  );
}

export function Garden() {
  const { snapshot, stale } = useHome();
  const { t, lang } = useT();
  const [minutes, setMinutes] = useState<(typeof DURATIONS)[number]>('10');
  const device = snapshot && ofType(snapshot, 'irrigation')[0];
  const send = useDeviceCommand(device ?? ({} as never));
  if (!snapshot) return null;
  if (!device) return <><PageHeader title={t('nav.garden')} /><p className="muted">{t('state.notConnected')}</p></>;
  if (snapshot.appMode === 'live') return <LiveGarden device={device} />;
  const ir = stateOf<IrrigationState>(device);
  const running = ir.zones.filter((z) => z.remainingSec > 0);
  const weather = snapshot.weather;
  const rainSoon = !!weather && weather.forecast.slice(0, 2).some((d) => d.rainPct >= 60);
  const history = snapshot.events.filter((e) => e.kind === 'irrigation').slice(0, 8);
  const Now = wx[(weather?.current.condition ?? 'sunny') as keyof typeof wx] ?? Sun;

  return (
    <>
      <PageHeader title={t('nav.garden')} sub={t('garden.testConfig')} action={<Pill tone={running.length ? 'good' : 'neutral'}>{running.length ? t('garden.running') : t('state.idle')}</Pill>} />
      <div className="grid grid-2">
        <Card title={t('garden.zones')}>
          <div className="ctl-row">
            <span className="ctl-label">{t('garden.duration')}</span>
            <Segmented label={t('garden.duration')} value={minutes} onChange={setMinutes}
              options={DURATIONS.map((m) => ({ value: m, label: `${m} ${t('unit.min')}` }))} />
          </div>
          <ul className="list">
            {ir.zones.map((z) => (
              <li key={z.id} className="list-row">
                <div><strong>{t(z.name)}</strong>
                  <p className="muted">{z.remainingSec > 0 ? `${t('garden.remaining')} ${mmss(z.remainingSec)}` : t('state.idle')}</p></div>
                {z.remainingSec > 0
                  ? <button type="button" className="btn btn-quiet" disabled={stale} onClick={() => send({ type: 'zone_stop', zoneId: z.id })}><Square size={16} />{t('garden.stop')}</button>
                  : <button type="button" className="btn" disabled={stale} onClick={() => send({ type: 'zone_run', zoneId: z.id, minutes: Number(minutes) })}><Play size={16} />{t('garden.run')}</button>}
              </li>
            ))}
          </ul>
        </Card>

        <Card title={t('garden.schedule')} action={
          <Toggle label={t('garden.schedule')} checked={ir.schedule.enabled} disabled={stale}
            onChange={(enabled) => send({ type: 'irrigation_schedule', enabled, time: ir.schedule.time, minutes: ir.schedule.minutes })} />}>
          <div className="ctl-row">
            <span className="ctl-label">{t('garden.startAt')}</span>
            <input type="time" value={ir.schedule.time} disabled={stale} aria-label={t('garden.startAt')}
              onChange={(e) => e.target.value && send({ type: 'irrigation_schedule', enabled: ir.schedule.enabled, time: e.target.value, minutes: ir.schedule.minutes })} />
          </div>
          <div className="ctl-row">
            <span className="ctl-label">{t('garden.perZone')}</span>
            <Segmented label={t('garden.perZone')} value={String(ir.schedule.minutes) as (typeof DURATIONS)[number]} disabled={stale}
              options={DURATIONS.map((m) => ({ value: m, label: `${m} ${t('unit.min')}` }))}
              onChange={(m) => send({ type: 'irrigation_schedule', enabled: ir.schedule.enabled, time: ir.schedule.time, minutes: Number(m) })} />
          </div>
          <p className="muted">{ir.schedule.enabled ? t('garden.next', { time: ir.schedule.time }) : t('garden.scheduleOff')}</p>
          {rainSoon && <p className="note">{t('garden.rainHint')}</p>}
        </Card>

        {weather && <Card title={t('garden.weather')}>
          <div className="wx-now"><Now size={36} strokeWidth={1.5} /><strong className="big">{weather.current.tempC}°</strong><span className="muted">{t(`wx.${weather.current.condition}`)}</span></div>
          <div className="wx-days">
            {weather.forecast.map((d) => {
              const Icon = wx[d.condition as keyof typeof wx] ?? Sun;
              return (
                <div key={d.date} className="wx-day">
                  <span className="muted">{fmtWeekday(d.date, lang)}</span>
                  <Icon size={22} strokeWidth={1.5} />
                  <strong>{d.tempMaxC}°</strong>
                  <small className="muted">{d.rainPct}%</small>
                </div>
              );
            })}
          </div>
        </Card>}

        <Card title={t('garden.history')}>
          {history.length === 0 ? <p className="muted">{t('events.empty')}</p> : (
            <ul className="list">
              {history.map((e) => (
                <li key={e.id} className="list-row"><span>{t(e.key, e.params)}</span><span className="muted">{fmtStamp(e.at, lang, snapshot.serverTime)}</span></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
