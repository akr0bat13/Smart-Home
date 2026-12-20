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
function LiveGarden({ device }: { device: Device }) {
  const { t, lang } = useT();
  const s = device.state as { zones: { open: boolean | null }[]; batteryPct: number | null; countdownMin?: number | null; leftMin?: number | null; weatherDelay?: string | null; weatherSwitch?: boolean | null; scheduleEnabled?: boolean | null; lastRunSec?: number | null; lastRunLiters?: number | null; totalLiters?: number | null; flowLpm?: number | null; conflict?: boolean };
  const l = (v?: number | null) => (v == null ? '—' : `${v.toFixed(1)} ${t('unit.l')}`);
  const dead = !!device.stale || device.availability !== 'online';
  const at = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—');
  const open = s.zones[0]?.open;
  const { snapshot } = useHome();
  const perms = snapshot?.access.permissions ?? [];
  const canStop = perms.includes('irrigation.stop');
  const canDuration = perms.includes('irrigation.duration') && (snapshot?.liveCommands ?? []).includes('irrigation.duration');
  const canStart = perms.includes('irrigation.start') && (snapshot?.liveCommands ?? []).includes('irrigation.start');
  const [note, setNote] = useState('');
  const [mins, setMins] = useState('2');
  const send = async (cmd: object) => {
    setNote(t('live.pending'));
    try { await api.liveCommand(device.id, cmd); setNote(t('live.confirmed')); }
    catch (e) { setNote(t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : 'live.failed')); }
  };
  return (
    <>
      <PageHeader title={t('nav.garden')} action={<Pill tone={dead ? 'off' : open ? 'good' : 'neutral'}>{dead ? t('st.offline') : open ? t('garden.running') : t('state.idle')}</Pill>} />
      <div className="grid grid-2">
        <Card title={device.name}>
          {device.stale && <p className="note">{t('live.stale')}: {at(device.syncedAt)}</p>}
          <dl className="kv">
            <dt>{t('garden.valve')}</dt><dd>{open == null ? t('st.unknown') : open ? t('garden.valveOpen') : t('garden.valveClosed')}</dd>
            <dt>{t('garden.battery')}</dt><dd>{s.batteryPct != null ? `${s.batteryPct}%` : '—'}</dd>
            {s.countdownMin != null && <><dt>{t('garden.timerSet')}</dt><dd>{s.countdownMin} {t('unit.min')}</dd></>}
            {open && s.leftMin != null && <><dt>{t('garden.remaining')}</dt><dd>{s.leftMin} {t('unit.min')}</dd></>}
            {open && <><dt>{t('garden.running')}</dt><dd><progress max={s.countdownMin || 1} value={(s.countdownMin || 1) - (s.leftMin ?? 0)} aria-label={t('garden.running')} /></dd></>}
            {s.conflict && <><dt>{t('garden.valve')}</dt><dd>{t('garden.conflict')}</dd></>}
            {open && s.flowLpm != null && <><dt>{t('garden.flow')}</dt><dd>{s.flowLpm.toFixed(1)} {t('unit.lpm')}</dd></>}
            <dt>{t('live.updated')}</dt><dd>{at(device.lastSeen)}</dd>
          </dl>
          {canStop && open !== false && <button type="button" className="btn" disabled={dead} onClick={() => void send({ type: 'irrigation_stop' })}><Square size={16} />{t('garden.stop')}</button>}
          {(canDuration || canStart) && (
            <div className="ctl-row"><span className="ctl-label">{t('garden.duration')}</span>
              <Segmented label={t('garden.duration')} value={mins} onChange={(v) => { setMins(v); if (!canStart) void send({ type: 'irrigation_duration', minutes: Number(v) }); }} disabled={dead}
                options={['2', '5', '10', '15', '30', '60'].map((m) => ({ value: m, label: `${m} ${t('unit.min')}` }))} />
            </div>
          )}
          {canStart && open === false && <button type="button" className="btn btn-lg" disabled={dead} onClick={() => void send({ type: 'irrigation_start', minutes: Number(mins) })}><Play size={16} />{t('garden.run')} · {mins} {t('unit.min')}</button>}
          {note && <p className="muted">{note}</p>}
          {!canStart && <p className="note">{t('garden.startLocked')}</p>}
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
              <dt>{t('garden.schedule')}</dt><dd>{s.scheduleEnabled ? t('garden.on') : t('garden.off')}</dd>
            </dl>
          </Card>
        )}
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
