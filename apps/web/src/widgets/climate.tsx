import { useEffect, useRef, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, CircleHelp, Clock, WifiOff } from 'lucide-react';
import type { Command, Device } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type AcState, can, stateOf } from '../entities/device/model';
import { ApiError, api } from '../shared/api/client';
import { useDeviceCommand, useHome, useToast } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtNum, fmtStamp } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { BottomSheet, Segmented, Stepper, Toggle } from '../shared/ui';

const MODES = ['cool', 'dry', 'fan', 'auto'] as const; // heat is shown only once a device reports it (no such capability yet)
const FANS = ['auto', 'low', 'medium', 'high'] as const;
const MIN = 16, MAX = 30;

export type Truth = 'confirmed' | 'assumed' | 'stale' | 'offline' | 'unknown' | 'none';
/** One place decides how trustworthy the shown state is; icon and text, never colour alone. */
export function truthOf(d: Device): Truth {
  if (d.availability === 'not_connected') return 'none';
  if (d.availability !== 'online') return 'offline';
  if (d.stale) return 'stale';
  return d.stateAccuracy;
}
const TRUTH = { confirmed: ['accuracy.confirmed', CircleCheck, 'ok'], assumed: ['climate.byCommand', CircleAlert, 'warn'], stale: ['app.stale', Clock, 'warn'], offline: ['wl.phase.offline', WifiOff, 'bad'], unknown: ['accuracy.unknown', CircleHelp, 'off'], none: ['state.notConnected', CircleHelp, 'off'] } as const;

export function ClimateStatus({ device }: { device: Device }) {
  const { t } = useT();
  const [key, Icon, tone] = TRUTH[truthOf(device)];
  return <span className={`truth truth-${tone}`}><Icon size={18} aria-hidden />{t(key)}</span>;
}
export const sortClimate = (list: Device[]) => {
  const rank = (d: Device) => (truthOf(d) === 'offline' || truthOf(d) === 'stale' ? 0 : stateOf<AcState>(d).on ? 1 : 2);
  return list.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map((x) => x.d);
};

/** A real (Live) device is driven only through the allowlisted live commands and the owner's switches; demo devices keep the sandbox path. */
const isReal = (d: Device, live: boolean) => live && !d.isDemo;
const toLive = (cmd: Command) => (cmd.type === 'power' ? { type: 'ac_power', on: cmd.on } : cmd.type === 'target_temp' ? { type: 'ac_target', value: cmd.value } : null);

function useAc(device: Device) {
  const { stale: offlineApp, snapshot, act } = useHome();
  const send = useDeviceCommand(device);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const allowed = (snapshot?.access.permissions ?? []).includes('climate.control' as never);
  const truth = truthOf(device);
  const real = isReal(device, snapshot?.appMode === 'live');
  const caps = snapshot?.liveCommands ?? [];
  const a = stateOf<AcState>(device);
  const canPower = real ? caps.includes('climate.power') : can(device, 'power');
  const canTarget = real ? caps.includes('climate.temperature') && a.on : can(device, 'target_temp');
  const usable = allowed && !offlineApp && (truth === 'confirmed' || truth === 'assumed' || truth === 'unknown');
  const run = async (cmd: Command) => {
    setBusy(true);
    try {
      if (!real) { await send(cmd); return; }
      const body = toLive(cmd);
      if (!body) return;
      try { await api.liveCommand(device.id, body); } catch (e) { toast(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : 'live.failed'); }
      await act(() => api.snapshot());
    } finally { setBusy(false); }
  };
  /** Mode, fan, vanes and presets of a real unit: one live command with a value the unit itself lists. */
  const setOption = async (kind: 'hvac' | 'fan' | 'swing' | 'swing_h' | 'preset', value: string) => {
    setBusy(true);
    try {
      try { await api.liveCommand(device.id, { type: 'ac_option', kind, value }); } catch (e) { toast(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : 'live.failed'); }
      await act(() => api.snapshot());
    } finally { setBusy(false); }
  };
  return { a, usable, busy, run, setOption, allowed, real, canPower, canTarget };
}

/** Target temperature: the draft follows the buttons at once, one command is sent after the last press, and a limit never sends anything. */
function TargetControl({ device, disabled }: { device: Device; disabled: boolean }) {
  const { t } = useT();
  const { a, run } = useAc(device);
  const [draft, setDraft] = useState(a.target);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => setDraft(a.target), [a.target]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (v: number) => {
    const n = Math.min(MAX, Math.max(MIN, v));
    setDraft(n); window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => n !== a.target && void run({ type: 'target_temp', value: n }), 500);
  };
  return <Stepper label={t('climate.target')} value={draft} min={MIN} max={MAX} unit="°" disabled={disabled} onChange={change} />;
}

const roomTemp = (d: Device, lang: string) => { const a = stateOf<AcState>(d); return can(d, 'room_temp') && a.roomTemp !== null ? `${fmtNum(a.roomTemp).replace('.', lang === 'ru' ? ',' : '.')}°` : '—'; };

export function ClimateCard({ device, onOpen }: { device: Device; onOpen: () => void }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const { a, usable, run, canPower, canTarget } = useAc(device);
  const room = snapshot?.rooms.find((r) => r.id === device.roomId);
  const live = device.availability === 'online';
  const sub = !live ? (device.availability === 'not_connected' ? t('state.notConnected') : t('wl.phase.offline')) : a.on ? t(`mode.${a.mode}`) : t('state.off');
  return (
    <article className={`card clim ${a.on && live ? '' : 'clim-off'}`}>
      <div className="clim-head">
        <button type="button" className="appl-head" onClick={onOpen} aria-label={`${t(device.name)}: ${t('rooms.more')}`}>
          <span className="clim-icon"><DeviceIcon type="ac" size={28} /></span>
          <span className="device-main"><strong>{t(device.name)}</strong><span className="muted">{room ? `${t(room.name)} · ` : ''}{sub}</span></span>
        </button>
        {live && <Toggle label={`${t('climate.power')}: ${t(device.name)}`} checked={a.on} disabled={!usable || !canPower} onChange={(on) => void run({ type: 'power', on })} />}
      </div>
      {live && a.on && (
        <div className="clim-temps">
          <div><span className="muted">{t('climate.room')}</span><strong className="temp-val">{roomTemp(device, lang)}</strong></div>
          <div className="clim-set"><span className="muted">{t('climate.set')}</span>
            <TargetControl device={device} disabled={!usable || !canTarget} /></div>
        </div>)}
      <button type="button" className="clim-foot" onClick={onOpen}><ClimateStatus device={device} /><ChevronRight size={20} aria-hidden /></button>
    </article>
  );
}

type Reported = { fan?: string | null; swingV?: string | null; swingH?: string | null; hvacModes?: string[]; fanModes?: string[]; swingModes?: string[]; swingHModes?: string[]; preset?: string | null; presetModes?: string[]; hvacState?: string }; // temperature limits are not shown: HA's 16–36 is an integration setting, the unit itself reports 16–31
/** A real unit: every control offers exactly the values the unit lists; nothing is guessed. */
function RealAc({ a, disabled, setOption }: { a: AcState & Reported; disabled: boolean; setOption: (kind: 'hvac' | 'fan' | 'swing' | 'swing_h' | 'preset', value: string) => Promise<void> }) {
  const { t } = useT();
  const lab = (k: string, v: string) => { const key = `ac.${k}.${v}`; const s = t(key); return s === key ? v : s; }; // a value without a translation is shown as the unit reports it
  const sel = (title: string, kind: 'hvac' | 'fan' | 'swing' | 'swing_h' | 'preset', k: string, cur: string | null | undefined, list: string[] | undefined) => list && list.length > 0 && (
    <label className="field" key={kind}><span>{t(title)}</span>
      <select value={cur ?? ''} disabled={disabled} onChange={(e) => e.target.value && void setOption(kind, e.target.value)}>
        {!cur && <option value="" disabled>—</option>}{list.map((v) => <option key={v} value={v}>{lab(k, v)}</option>)}</select></label>);
  return <>
    {sel('climate.mode', 'hvac', 'hvac', a.hvacState, a.hvacModes)}
    {sel('climate.fan', 'fan', 'fan', a.fan, a.fanModes)}
    {sel('climate.swingV', 'swing', 'swing', a.swingV, a.swingModes)}
    {sel('climate.swingH', 'swing_h', 'swing', a.swingH, a.swingHModes)}
    {sel('climate.preset', 'preset', 'preset', a.preset, a.presetModes)}
  </>;
}

export function ClimateSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const { a, usable, busy, run, setOption, allowed, real, canPower, canTarget } = useAc(device);
  const [favs, setFavs] = useFavorites();
  const room = snapshot?.rooms.find((r) => r.id === device.roomId);
  const star = favs.includes(device.id);
  const live = device.availability === 'online';
  const off = !usable || busy;
  return (
    <BottomSheet title={t(device.name)} side onClose={onClose}>
      <div className="appl-sub"><span className="muted">{room ? t(room.name) : t('rooms.none')}</span><ClimateStatus device={device} />
        <button type="button" className={`icon-btn ${star ? 'is-on' : ''}`} aria-pressed={star} aria-label={t('fav.toggle')} onClick={() => setFavs(star ? favs.filter((x) => x !== device.id) : [...favs, device.id])}>★</button></div>
      {!live ? <p className="muted">{t(device.availability === 'not_connected' ? 'climate.notConnectedHint' : 'climate.offlineHint')}</p> : (
        <div className="stack">
          {device.stateAccuracy === 'assumed' && <p className="note">{t('climate.assumedHint')}</p>}
          {device.stale && <p className="note">{t('app.stale')}{device.syncedAt ? `: ${fmtStamp(device.syncedAt, lang, snapshot?.serverTime ?? new Date().toISOString())}` : ''}</p>}
          {!allowed && <p className="field-hint">{t('climate.readOnly')}</p>}
          {real && !canPower && !canTarget && <p className="note">{t('climate.realReadOnly')}</p>}
          <div className="zone"><strong>{t('climate.power')}</strong><Toggle label={t('climate.power')} checked={a.on} disabled={off || !canPower} onChange={(on) => void run({ type: 'power', on })} /></div>
          <div className="clim-temps">
            <div><span className="muted">{t('climate.room')}</span><strong className="temp-val">{roomTemp(device, lang)}</strong>{!can(device, 'room_temp') && <span className="muted small">{t('climate.noRoomTemp')}</span>}</div>
            <div className="clim-set"><span className="muted">{t('climate.set')}</span><TargetControl device={device} disabled={off || !canTarget} /></div>
          </div>
          {real && <RealAc a={a as AcState & Reported} disabled={off || !canTarget} setOption={setOption} />}
          {can(device, 'mode') && <div className="stack"><strong>{t('climate.mode')}</strong>
            <Segmented label={t('climate.mode')} value={a.mode as (typeof MODES)[number]} disabled={off} options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))} onChange={(value) => void run({ type: 'mode', value })} /></div>}
          {can(device, 'fan') && <div className="stack"><strong>{t('climate.fan')}</strong>
            <Segmented label={t('climate.fan')} value={a.fan as (typeof FANS)[number]} disabled={off} options={FANS.map((f) => ({ value: f, label: t(`fan.${f}`) }))} onChange={(value) => void run({ type: 'fan', value })} /></div>}
          {can(device, 'swing') && <div className="zone"><strong>{t('climate.swing')}</strong><Toggle label={t('climate.swing')} checked={a.swing} disabled={off} onChange={(on) => void run({ type: 'swing', on })} /></div>}
          {can(device, 'schedule') && (
            <div className="stack"><strong>{t('climate.schedule')}</strong>
              <div className="schedule">
                <input type="time" aria-label={t('climate.scheduleOn')} value={a.schedule.on} disabled={off} onChange={(e) => e.target.value && void run({ type: 'schedule', enabled: a.schedule.enabled, on: e.target.value, off: a.schedule.off })} />
                <span>→</span>
                <input type="time" aria-label={t('climate.scheduleOff')} value={a.schedule.off} disabled={off} onChange={(e) => e.target.value && void run({ type: 'schedule', enabled: a.schedule.enabled, on: a.schedule.on, off: e.target.value })} />
                <Toggle label={t('climate.schedule')} checked={a.schedule.enabled} disabled={off} onChange={(enabled) => void run({ type: 'schedule', enabled, on: a.schedule.on, off: a.schedule.off })} />
              </div>
              <p className="field-hint">{t('climate.scheduleNote')}</p>
            </div>)}
          {busy && <p className="field-hint" role="status">{t('live.pending')}</p>}
        </div>)}
      <details className="about"><summary>{t('climate.about')}</summary>
        <dl className="kv"><dt>{t('rooms.device')}</dt><dd>{[device.manufacturer, device.model].filter(Boolean).join(' ')}</dd>
          <dt>{t('climate.connection')}</dt><dd>{t(`conn.${device.connectionType}`)}</dd>
          <dt>{t('rooms.updated')}</dt><dd>{device.syncedAt ? fmtStamp(device.syncedAt, lang, snapshot?.serverTime ?? new Date().toISOString()) : '—'}</dd></dl></details>
    </BottomSheet>
  );
}
