import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Device } from '@smart-home/shared';
import { BatteryMedium, ChevronRight, Clock, Droplet, Droplets, Square } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type IrrigationState, ofType, stateOf } from '../entities/device/model';
import { api, ApiError } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { cycleLiters, elapsed } from '../shared/lib/cycle';
import { clockTime, dayLabel, ruleLink, upcoming } from '../shared/lib/when';
import { IrrigationSchedule } from '../widgets/IrrigationSchedule';
import { WaterSheet } from '../widgets/WaterSheet';
import { BottomSheet, Card, PageHeader, Segmented, ToggleRow } from '../shared/ui';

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
      {!w?.available || !w.current ? <p className="muted">{q.isLoading ? '…' : w?.reason === 'no_location' ? t('garden.weatherNoLocation') : t('garden.weatherNone')}</p> : (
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
          <p className="muted">{t('live.updated')}: {w.forecastAt ? hm(w.forecastAt) : '—'} · {t('garden.weatherModel')}</p>
          <p className="field-hint">{t('garden.sourceLong')}</p>
        </>
      )}
    </Card>
  );
}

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

type Sheet = 'water' | 'use' | 'hist' | null;

/** One place for the valve, whatever the gateway: live controller or the test sandbox. null = unknown, never guessed. */
function valveOf(device: Device) {
  const z = stateOf<IrrigationState>(device).zones;
  if (device.isDemo) { const left = Math.max(0, ...z.map((x) => x.remainingSec)); return { open: left > 0, leftMin: left ? Math.ceil(left / 60) : null }; }
  const s = device.state as { leftMin?: number | null };
  const open = z.length === 0 || z.some((x) => x.open == null) ? null : z.some((x) => x.open === true);
  return { open, leftMin: s.leftMin ?? null };
}

/** Main weather card: what the model says now (temperature, state, recent precipitation), then the next hours. Always labelled as a model, never as a sensor at the house. */
function RainNow() {
  const { t, lang } = useT();
  const q = useQuery({ queryKey: ['live-weather'], queryFn: api.liveWeather, refetchInterval: 600_000, staleTime: 300_000, retry: false });
  const w = q.data;
  const win = (w?.hourly ?? []).slice(0, 3);
  const age = w?.forecastAt ? Date.now() - Date.parse(w.forecastAt) : Infinity;
  const old = age > 60 * 60_000; // the server refreshes every 15 min: an hour without news is a failure, show it
  const rain = win.some((h) => (h.precipitation_probability ?? 0) >= 50 || (h.precipitation ?? 0) > 0);
  const maxP = Math.max(0, ...win.map((h) => h.precipitation_probability ?? 0));
  const c = w?.available ? w.current : undefined;
  const hm = (iso: string) => new Date(iso).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  const none = !w?.available || (!c && win.length === 0);
  const prec = c?.precipitation;
  return (
    <section className="card g-weather" aria-label={t('garden.weatherHome')}>
      <h2>{t('garden.weatherHome')}</h2>
      {q.isLoading ? <p className="g-line">…</p> : none ? <p className="g-line">{t(w?.reason === 'no_location' ? 'garden.weatherNoLocation' : 'garden.weatherNone')}</p> : (
        <>
          {c && <p className="g-now"><strong>{c.temperature != null ? `${Math.round(c.temperature)}${c.unit}` : '—'}</strong> · {WX.includes(c.condition) ? t(`wxl.${c.condition}`) : '—'}</p>}
          {prec != null && <p className="muted">{t('garden.precipNow')}: {prec.toLocaleString(lang, { maximumFractionDigits: 1 })} {t('unit.mm')}{c?.intervalSec ? ` ${t('garden.perInterval', { n: Math.round(c.intervalSec / 60) })}` : ''}</p>}
          {win.length > 0 && !old && <p className="g-line">{t('garden.next3')}: {rain ? t('garden.rainProb', { p: maxP }) : t('garden.noRain')}</p>}
          {old && <p className="note" role="status">{t('garden.forecastOld')}</p>}
        </>
      )}
      <p className="muted small">Open-Meteo · {t('garden.modelShort')}{w?.forecastAt ? ` · ${t('garden.updatedAt')} ${hm(w.forecastAt)}` : ''}</p>
    </section>
  );
}

export function Garden() {
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [note, setNote] = useState('');
  const device = snapshot && ofType(snapshot, 'irrigation')[0];
  const perms = snapshot?.access.permissions ?? [];
  const live = snapshot?.appMode === 'live';
  const open0 = device ? valveOf(device).open : null;
  const hist = useQuery({ queryKey: ['irr-history'], queryFn: api.irrigationHistory, enabled: live && perms.includes('irrigation.analytics'), refetchInterval: open0 ? 20_000 : 120_000 });
  const cons = useQuery({ queryKey: ['irr-consumption'], queryFn: api.irrigationConsumption, enabled: live && perms.includes('irrigation.analytics'), refetchInterval: open0 ? 20_000 : 120_000 });
  const autos = useQuery({ queryKey: ['automations'], queryFn: api.automations, enabled: live && perms.includes('automations.view'), retry: false, refetchInterval: 60_000 });
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!open0) return; const i = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(i); }, [open0]); // display clock only, no requests
  if (!snapshot) return null;
  if (!device) return <><PageHeader title={t('nav.garden')} /><p className="muted">{t('garden.noController')}</p></>;

  const s = device.state as { batteryPct?: number | null; countdownMin?: number | null; weatherDelay?: string | null; weatherSwitch?: boolean | null; scheduleEnabled?: boolean | null; flowLpm?: number | null; totalLiters?: number | null; run?: { startedAt: number | null; totalMin: number | null; waterStart?: number | null } | null; conflict?: boolean };
  const { open, leftMin } = valveOf(device);
  const dead = device.availability !== 'online';
  const stale = Boolean(device.stale);
  const canStop = perms.includes('irrigation.stop');
  const canWeather = perms.includes('irrigation.weather') && (snapshot.liveCommands ?? []).includes('irrigation.weather');
  const canSmart = perms.includes('irrigation.schedule') && (snapshot.liveCommands ?? []).includes('irrigation.smart');
  const hm = (ms: number) => clockTime(ms, lang);
  const conn = dead ? t('garden.ctlOffline') : stale ? t('garden.ctlStale') : open == null ? t('garden.ctlUnknown') : t('garden.ctlOnline');
  const connTone = dead || stale || open == null ? 'warn' : 'good';
  const stateText = dead || stale || open == null ? t('st.unknown') : open ? t('garden.runningNow') : t('garden.offState');
  const stop = async () => {
    setNote(t('garden.stopping'));
    try { await api.liveCommand(device.id, { type: 'irrigation_stop' }); setNote(t('live.confirmed')); }
    catch (e) { setNote(t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : 'live.failed')); }
  };
  const send = (cmd: object) => void api.liveCommand(device.id, cmd).catch(() => setNote(t('live.failed')));

  const autoList = upcoming((autos.data?.automations ?? []).filter((a) => a.enabled && a.action.type === 'irrigation_start')).slice(0, 3);
  const today = new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  const todayUse = cons.data?.days.find((d) => d.day === today);
  const lastRun = hist.data?.runs[0];
  const dayOf = (iso: string) => dayLabel(iso, lang, t);
  const used = cycleLiters(s.totalLiters, s.run?.waterStart);
  const spent = open === true ? elapsed(s.run?.startedAt, now, lang === 'ru') : null;
  const lit = (n: number) => `${n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { maximumFractionDigits: 1 })} ${t('unit.l')}`;

  return (
    <div className="garden">
      <header className="g-head">
        <h1>{t('nav.garden')}</h1>
        <p className="status-line"><span className={`dot dot-${connTone}`} aria-hidden />{conn}</p>
      </header>

      <section className="card g-control" aria-label={t('garden.irrigation')}>
        <div className="g-top">
          <span className="g-icon"><Droplets size={30} aria-hidden /></span>
          <div className="g-title">
            <span className="muted">{t('garden.irrigation')}</span>
            <strong className="g-state">{stateText}</strong>
            <span className="muted">{open == null ? t('st.unknown') : open ? t('garden.valveIsOpen') : t('garden.valveIsClosed')}</span>
          </div>
          {s.batteryPct != null && <span className="g-battery"><BatteryMedium size={22} aria-hidden />{s.batteryPct}%</span>}
        </div>
        {(dead || stale) && <p className="note">{dead ? t('garden.ctlOffline') : `${t('live.stale')}`}</p>}
        {open === true && (
          <dl className="kv">
            {s.run?.startedAt && <><dt>{t('garden.startedAt')}</dt><dd>{hm(s.run.startedAt)}</dd></>}
            {s.run?.totalMin && <><dt>{t('garden.planned')}</dt><dd>{s.run.totalMin} {t('unit.min')}</dd></>}
            {leftMin != null && <><dt>{t('garden.remaining')}</dt><dd>{leftMin} {t('unit.min')}</dd></>}
            {s.flowLpm != null && !dead && <><dt>{t('garden.flowNow')}</dt><dd>{s.flowLpm.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} {t('unit.lpm')}</dd></>}
            {used != null && !dead && <><dt>{t('garden.cycleUsed')}</dt><dd>{lit(used)}</dd></>}
            {spent && !dead && <><dt>{t('garden.duration')}</dt><dd>{spent}</dd></>}
          </dl>
        )}
        {s.conflict && <p className="note">{t('garden.conflict')}</p>}
        {open === true && canStop
          ? <button type="button" className="btn btn-lg btn-stop" disabled={dead} onClick={() => void stop()}><Square size={16} />{t('garden.stop')}</button>
          : <button type="button" className="btn btn-primary btn-lg g-action" onClick={() => setSheet('water')}>{t('home.water')}<ChevronRight size={20} aria-hidden /></button>}
        {note && <p className="field-hint" role="status">{note}</p>}
      </section>

      {live && <RainNow />}

      {perms.includes('automations.view') && live && (
        <section className="g-next" aria-label={t('home.next')}>
          <div className="section-head"><h2>{t(autoList.length > 1 ? 'garden.nextRuns' : 'garden.nextRun')}</h2><Link to="/automations" className="link-btn">{t('garden.allRules')}</Link></div>
          {autoList.length === 0 ? <p className="muted">{autos.data ? t('garden.noRules') : '…'}</p> : autoList.map((a, i) => (
            <Link key={a.id} to={ruleLink(a.id)} className={`card next ${i > 0 ? 'g-more' : ''}`}>
              <Clock size={22} aria-hidden />
              <span className="next-when"><strong>{hm(Date.parse(a.next!))}</strong><span className="muted">{dayOf(a.next!)}</span></span>
              <span className="next-what"><strong>{t(a.name)}</strong><span className="muted">{[a.conditions.length ? t('home.byWeather') : null, `${a.action.minutes} ${t('unit.min')}`].filter(Boolean).join(' · ')}</span></span>
              <ChevronRight size={18} aria-hidden />
            </Link>
          ))}
        </section>
      )}

      {live && perms.includes('irrigation.analytics') && <>
        <button type="button" className="card row-link g-water" onClick={() => setSheet('use')}>
          <Droplet size={22} aria-hidden />
          <span className="device-main"><strong>{t('garden.waterUse')}</strong>
            <span className="muted">{!cons.data ? '…' : todayUse ? `${t('garden.today')}: ${lit(todayUse.liters)}${todayUse.complete ? '' : ` · ${t('garden.partialDay')}`}` : t('garden.noToday')}</span></span>
          <ChevronRight size={18} aria-hidden />
        </button>
        <button type="button" className="card row-link g-hist" onClick={() => setSheet('hist')}>
          <Clock size={22} aria-hidden />
          <span className="device-main"><strong>{t('garden.runHistory')}</strong>
            <span className="muted">{!hist.data ? '…' : lastRun ? `${new Date(lastRun.ended_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })} · ${dur(lastRun.duration_sec, t('unit.min'), t('unit.sec'))}` : t('garden.runHistoryEmpty')}</span></span>
          <ChevronRight size={18} aria-hidden />
        </button>
      </>}

      {live && (
        <div className="g-more-sections">
          <details className="card"><summary className="sched-sum">{t('garden.detailedWeather')}</summary><WeatherCard /></details>
          <details className="card"><summary className="sched-sum">{t('garden.rules')}</summary><IrrigationSchedule /></details>
          {s.weatherSwitch != null && (
            <details className="card"><summary className="sched-sum">{t('garden.nativeSummary')}</summary>
              <p className="note">{t('garden.nativeIntro')}</p>
              <ToggleRow label={t('garden.tuyaWeather')} hint={t('garden.tuyaWeatherHelp')} checked={!!s.weatherSwitch} disabled={dead || !canWeather} onChange={(enabled) => send({ type: 'irrigation_weather_mode', enabled })} />
              <ToggleRow label={t('garden.smartIrrigation')} hint={t('garden.smartHelp')} checked={!!s.scheduleEnabled} disabled={dead || !canSmart} onChange={(enabled) => send({ type: 'irrigation_smart', enabled })} />
              <p><strong>{t('garden.delay')}</strong>: {s.weatherDelay ?? '—'}</p>
              {canWeather && <div className="chips">{['24h', '48h', '72h', 'cancel'].map((v) => <button key={v} type="button" className="chip" disabled={dead} onClick={() => send({ type: 'irrigation_weather_delay', value: v })}>{v === 'cancel' ? t('garden.delayCancel') : `${v.replace('h', '')} ${t('unit.h')}`}</button>)}</div>}
              <p className="field-hint">{t('garden.delayHelp')}</p>
              <p className="field-hint">{t('garden.nativeNoTimer')}</p>
            </details>
          )}
        </div>
      )}

      {sheet === 'water' && <WaterSheet device={device} onClose={() => setSheet(null)} />}
      {sheet === 'use' && cons.data && <BottomSheet title={t('garden.waterUse')} onClose={() => setSheet(null)}><WaterUseCard data={cons.data} /></BottomSheet>}
      {sheet === 'hist' && hist.data && <BottomSheet title={t('garden.runHistory')} onClose={() => setSheet(null)}><HistoryCard data={hist.data} /></BottomSheet>}
    </div>
  );
}
