import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Device } from '@smart-home/shared';
import { CloudRain, Sun, Cloud, CloudSun, CloudLightning, Play, Square } from 'lucide-react';
import { type IrrigationState, ofType, stateOf } from '../entities/device/model';
import { api, ApiError } from '../shared/api/client';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp, fmtWeekday, mmss } from '../shared/lib/format';
import { IrrigationSchedule } from '../widgets/IrrigationSchedule';
import { Card, NumberField, PageHeader, Pill, Segmented, Toggle } from '../shared/ui';

const wx = { sunny: Sun, partly: CloudSun, cloudy: Cloud, rain: CloudRain, storm: CloudLightning } as const;
const DURATIONS = ['5', '10', '15', '20'] as const;

/** Real controller: valve state and battery exactly as the gateway reports them. No schedule, no water use. Start stays locked (see the note). */
const dur = (sec: number | null, unit: string, secUnit: string) => (sec == null ? '—' : sec < 120 ? `${sec} ${secUnit}` : `${Math.round(sec / 60)} ${unit}`);

const WX = ['clear-night', 'cloudy', 'fog', 'hail', 'lightning', 'lightning-rainy', 'partlycloudy', 'pouring', 'rainy', 'snowy', 'snowy-rainy', 'sunny', 'windy', 'windy-variant', 'exceptional'];

function WeatherCard() {
  const { t, lang } = useT();
  const q = useQuery({ queryKey: ['live-weather'], queryFn: api.liveWeather, refetchInterval: 600_000, staleTime: 300_000, retry: false });
  const w = q.data;
  const cond = (c?: string) => (c && WX.includes(c) ? t(`wxl.${c}`) : c ?? '—');
  const hm = (iso: string) => new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', timeZone: 'Asia/Bangkok' });
  return (
    <Card title={t('garden.weatherBlock')}>
      {!w?.available || !w.current ? <p className="muted">{q.isLoading ? '…' : t('garden.weatherNone')}</p> : (
        <>
          <p><strong style={{ fontSize: '1.6rem' }}>{w.current.temperature != null ? `${Math.round(w.current.temperature)}${w.current.unit}` : '—'}</strong> {cond(w.current.condition)}</p>
          <dl className="kv">
            {w.current.humidity != null && <><dt>{t('garden.humidity')}</dt><dd>{w.current.humidity}%</dd></>}
            {w.current.windSpeed != null && <><dt>{t('garden.wind')}</dt><dd>{Math.round(w.current.windSpeed)} {w.current.windUnit}</dd></>}
            {w.daily[0]?.precipitation_probability != null && <><dt>{t('garden.rainToday')}</dt><dd>{w.daily[0].precipitation_probability}%{w.daily[0].precipitation != null ? ` · ${w.daily[0].precipitation} ${t('unit.mm')}` : ''}</dd></>}
          </dl>
          {w.hourly.length > 0 && <>
            <p className="muted">{t('garden.hourly')}</p>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto' }}>{w.hourly.slice(0, 12).map((h) => (
              <div key={h.datetime} style={{ textAlign: 'center', minWidth: 48 }}><div className="muted">{hm(h.datetime)}</div><div>{h.temperature != null ? `${Math.round(h.temperature)}°` : '—'}</div><div className="muted">{h.precipitation_probability != null ? `${h.precipitation_probability}%` : ''}</div></div>))}</div></>}
          {w.daily.length > 0 && <ul className="list">{w.daily.map((d) => (
            <li key={d.datetime} className="list-row"><strong>{day(d.datetime)}</strong><span>{cond(d.condition)} · {d.templow != null ? `${Math.round(d.templow)}–` : ''}{d.temperature != null ? `${Math.round(d.temperature)}°` : '—'}{d.precipitation_probability != null ? ` · ${d.precipitation_probability}%` : ''}</span></li>))}</ul>}
          <p className="muted">{t('live.updated')}: {w.forecastAt ? hm(w.forecastAt) : '—'}</p>
        </>
      )}
    </Card>
  );
}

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
  const confirmedSec = full.reduce((a, r) => a + (r.duration_sec ?? 0), 0);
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
          </dl>
          <ul className="list">
            {runs.slice(0, 10).map((r) => (
              <li key={r.ended_at} className="list-row"><div><strong>{new Date(r.ended_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}</strong>
                <p className="muted">{dur(r.duration_sec, t('unit.min'), t('unit.sec'))} · {r.liters == null ? t('garden.waterUnknown') : `${Number(r.liters).toFixed(1)} ${t('unit.l')}`} · {t(r.source === 'smart_home' ? 'garden.srcApp' : r.source === 'schedule' ? 'garden.srcSchedule' : 'garden.srcUnknown')}{r.observation === 'partial' && ` · ${t('garden.partialObs')}`}</p></div></li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

type Cons = Awaited<ReturnType<typeof api.irrigationConsumption>>;
/** Water use from stored cumulative-counter readings (not from cycles). Unknown stays unknown, never 0. */
function WaterUseCard({ data }: { data: Cons }) {
  const { t, lang } = useT();
  const [period, setPeriod] = useState<'1' | '2' | '7' | '30' | 'all'>('7');
  const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  const shift = (n: number) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const lo = period === '1' ? today : period === '2' ? shift(1) : period === '7' ? shift(6) : period === '30' ? shift(29) : '';
  const hi = period === '2' ? shift(1) : today;
  const days = data.days.filter((d) => d.day >= lo && d.day <= hi);
  const total = days.reduce((a, d) => a + d.liters, 0);
  const incomplete = days.some((d) => !d.complete);
  const from = days.find((d) => !d.complete)?.coveredFrom ?? null;
  const hm = from ? new Date(from).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : null;
  const max = Math.max(1, ...days.map((d) => d.liters));
  return (
    <Card title={t('garden.waterUse')} className="span-all">
      <div className="ctl-row"><span className="ctl-label">{t('garden.period')}</span>
        <Segmented label={t('garden.period')} value={period} onChange={setPeriod} options={[{ value: '1', label: t('garden.today') }, { value: '2', label: t('garden.yesterday') }, { value: '7', label: t('garden.week') }, { value: '30', label: t('garden.month') }, { value: 'all', label: t('garden.allTime') }]} /></div>
      {days.length === 0 ? <p className="muted">{t('garden.useNone')}</p> : (
        <>
          <p><strong style={{ fontSize: '1.6rem' }}>{total.toFixed(1)} {t('unit.l')}</strong>{total === 0 && !incomplete ? ` · ${t('garden.useZero')}` : ''}</p>
          {incomplete && hm && <p className="muted">{t('garden.dataFrom')} {hm}</p>}
          {days.length >= 2 && (
            <div role="img" aria-label={t('garden.byDay')} style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 80 }}>
              {days.map((d) => <div key={d.day} title={`${d.day}: ${d.liters.toFixed(1)} ${t('unit.l')}${d.complete ? '' : ` · ${t('garden.partialDay')}`}`} style={{ flex: 1, height: `${Math.max(4, (d.liters / max) * 100)}%`, background: 'var(--accent)', opacity: d.complete ? 1 : 0.45, borderRadius: 3 }} />)}
            </div>
          )}
        </>
      )}
      {data.unattributed.length > 0 && <p className="muted">{t('garden.unattributed')}: {data.unattributed.reduce((a, u) => a + u.liters, 0).toFixed(1)} {t('unit.l')}</p>}
      {data.resets > 0 && <p className="muted">{t('garden.resets')}: {data.resets}</p>}
      {data.latest != null && <dl className="kv"><dt>{t('garden.counter')}</dt><dd>{data.latest.total.toFixed(1)} {t('unit.l')}</dd></dl>}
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
  const canWeather = perms.includes('irrigation.weather') && (snapshot?.liveCommands ?? []).includes('irrigation.weather');
  const canSmart = perms.includes('irrigation.schedule') && (snapshot?.liveCommands ?? []).includes('irrigation.smart');
  const canStart = perms.includes('irrigation.start') && (snapshot?.liveCommands ?? []).includes('irrigation.start');
  const hist = useQuery({ queryKey: ['irr-history'], queryFn: api.irrigationHistory, enabled: perms.includes('irrigation.analytics'), refetchInterval: open ? 20_000 : 120_000 });
  const cons = useQuery({ queryKey: ['irr-consumption'], queryFn: api.irrigationConsumption, enabled: perms.includes('irrigation.analytics'), refetchInterval: open ? 20_000 : 120_000 });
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
                  <button key={m} type="button" role="radio" aria-checked={choice === m} className="chip" disabled={dead}
                    onClick={() => { setChoice(m); if (!canStart && m !== 'other') void send({ type: 'irrigation_duration', minutes: Number(m) }); }}>{m === 'other' ? t('garden.other') : `${m} ${t('unit.min')}`}</button>
                ))}
              </div>
              {choice === 'other' && <div className="stack"><NumberField label={t('garden.customMin')} value={custom} min={1} max={maxMin} unit={t('unit.min')} onChange={setCustom} />
                <span className="field-hint" data-invalid={custom !== '' && !validMin}>{t('garden.customRange')} 1–{maxMin} {t('unit.min')}</span></div>}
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
            <div className="ctl-row"><span className="ctl-label">{t('garden.tuyaWeather')}</span>
              {canWeather ? <Toggle label={t('garden.tuyaWeather')} checked={!!s.weatherSwitch} disabled={dead} onChange={(enabled) => void send({ type: 'irrigation_weather_mode', enabled })} />
                : <span>{s.weatherSwitch ? t('garden.on') : t('garden.off')}</span>}</div>
            <p className="muted">{t('garden.tuyaWeatherHelp')}</p>
            <div className="ctl-row"><span className="ctl-label">{t('garden.smartIrrigation')}</span>
              {canSmart ? <Toggle label={t('garden.smartIrrigation')} checked={!!s.scheduleEnabled} disabled={dead} onChange={(enabled) => void send({ type: 'irrigation_smart', enabled })} />
                : <span>{s.scheduleEnabled ? t('garden.on') : t('garden.off')}</span>}</div>
            <p className="muted">{t('garden.smartHelp')}</p>
            <p className="ctl-label">{t('garden.delay')}: {s.weatherDelay ?? '—'}</p>
            {canWeather && <div className="chips">{['24h', '48h', '72h', 'cancel'].map((v) => <button key={v} type="button" className="chip" disabled={dead} onClick={() => void send({ type: 'irrigation_weather_delay', value: v })}>{v === 'cancel' ? t('garden.delayCancel') : `${v.replace('h', '')} ${t('unit.h')}`}</button>)}</div>}
            <p className="muted">{t('garden.delayHelp')}</p>
          </Card>
        )}
        <WeatherCard />
        <IrrigationSchedule />
        {cons.data && <WaterUseCard data={cons.data} />}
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
