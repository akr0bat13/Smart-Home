import { Fragment } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../shared/api/client';
import { useState } from 'react';
import { BellRing, ChevronRight, Pencil, Video, VideoOff } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { useHome } from '../shared/api/home';
import { useSecurity } from '../entities/security/useSecurity';
import { useT } from '../shared/i18n';
import { fmtStamp } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { sensorIcon } from '../entities/device/DeviceIcon';
import { type SensorKind, kindOf, openKey, originalNameOf } from '../entities/device/sensorKind';
import { BottomSheet, Segmented } from '../shared/ui';

export type Door = 'error' | 'offline' | 'stale' | 'unknown' | 'open' | 'closed';
const batteryOf = (d: Device) => { const b = (d.state as { batteryPct?: unknown }).batteryPct; return typeof b === 'number' ? b : null; };
const voltsOf = (d: Device) => { const v = (d.state as { batteryVolts?: unknown }).batteryVolts; return typeof v === 'number' ? v : null; };
const changedOf = (d: Device) => { const c = (d.state as { changedAt?: unknown }).changedAt; return typeof c === 'string' ? c : undefined; };
const errorOf = (d: Device) => { const e = (d.state as { error?: unknown }).error; return typeof e === 'string' && e ? e : null; };
/** The single place that decides what a door sensor state means. An unknown value is never read as open or closed. */
export function doorOf(d: Device): Door {
  if (errorOf(d)) return 'error';
  if (d.availability !== 'online') return 'offline';
  if (d.stale) return 'stale';
  const o = (d.state as { open?: unknown }).open;
  return d.stateAccuracy === 'unknown' || typeof o !== 'boolean' ? 'unknown' : o ? 'open' : 'closed';
}
const lastKnown = (d: Device) => { const o = (d.state as { open?: unknown }).open; return typeof o === 'boolean' ? o : null; };
const LOW = 20;
export const lowBattery = (d: Device) => { const b = batteryOf(d); return b !== null && b <= LOW; };

export function useRoom(d: Device) {
  const { snapshot } = useHome(); const { t } = useT();
  const r = snapshot?.rooms.find((x) => x.id === d.roomId);
  const name = t(d.name);
  return r && !name.includes(t(r.name)) ? t(r.name) : null; // the room is shown only when it adds something
}
/** Status line: what the sensor really reports; after a lost connection the last state is labelled as last known. */
export function DoorText({ device }: { device: Device }) {
  const { t } = useT();
  const s = doorOf(device); const last = lastKnown(device);
  const kind = kindOf(device); const tail = last === null ? '' : ` · ${t('sec.lastState', { s: t(openKey(kind, last)).toLowerCase() })}`;
  const text = s === 'error' ? `${t('sec.error')}: ${errorOf(device)}` : s === 'offline' ? `${t('wl.phase.offline')}${tail}` : s === 'stale' ? `${t('app.stale')}${tail}` : s === 'unknown' ? t('sec.unknown') : t(openKey(kind, s === 'open'));
  return <span className={`door-text door-${s}`}>{text}{lowBattery(device) && s !== 'error' ? ` · ${t('sec.lowBattery')}` : ''}</span>;
}

export function DoorSensorCard({ device, onOpen }: { device: Device; onOpen: () => void }) {
  const { t } = useT();
  const s = doorOf(device); const room = useRoom(device);
  const Icon = sensorIcon(device);
  return (
    <button type="button" className={`card sensor door-${s}`} onClick={onOpen} aria-label={`${t(device.name)}: ${t('rooms.more')}`}>
      <span className="sensor-icon"><Icon size={30} aria-hidden /></span>
      <span className="device-main"><strong>{t(device.name)}</strong>{room && <span className="muted">{room}</span>}<DoorText device={device} /></span>
      <ChevronRight size={20} aria-hidden />
    </button>
  );
}

function History({ device, at }: { device: Device; at: (iso?: string) => string | null }) {
  const { t } = useT();
  const q = useQuery({ queryKey: ['sensor-events', device.id], queryFn: () => api.sensorEvents(device.id), retry: 0 });
  if (!q.data?.items.length) return null;
  return <><h4>{t('sec.history')}</h4><dl className="kv">{q.data.items.map((e) => <Fragment key={e.id}><dt>{at(e.at)}</dt><dd>{t(`sec.state.${e.kind}`)}</dd></Fragment>)}</dl></>;
}
/** Read-only panel: a door sensor reports, it has no power switch and no lock control. */
export function DeviceMetaEditor({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t } = useT();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const rooms = snapshot?.roomOptions ?? [];
  const start = { name: device.name, kind: kindOf(device), roomId: device.roomId };
  const [f, setF] = useState(start);
  const [ask, setAsk] = useState(false);
  const sensor = device.deviceType === 'door_sensor'; // door/window applies to opening sensors only
  const dirty = f.name.trim() !== start.name || f.kind !== start.kind || f.roomId !== start.roomId;
  const save = useMutation({
    mutationFn: () => api.patchDeviceMeta(device.id, { name: f.name.trim() === originalNameOf(device) ? null : f.name.trim(), ...(sensor && { kind: f.kind }), ...(f.roomId !== start.roomId && { roomId: f.roomId }) }), // '' = no room; unchanged = not sent
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['snapshot'] }); onClose(); },
  });
  const close = () => (dirty ? setAsk(true) : onClose()); // Android Back and the close button ask first when something is unsaved
  const kinds: SensorKind[] = ['door', 'window', 'unassigned'];
  return (
    <BottomSheet title={t('sec.editTitle')} side onClose={close}>
      <label className="field"><span>{t('sec.name')}</span>
        <input value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      {sensor && <div className="field"><span>{t('sec.kind')}</span>
        <Segmented label={t('sec.kind')} value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={kinds.map((k) => ({ value: k, label: t(`sec.kind.${k}`) }))} /></div>}
      {rooms.length > 0 && <label className="field"><span>{t('sec.room')}</span>
        <select value={f.roomId} onChange={(e) => setF({ ...f, roomId: e.target.value })}>
          <option value="">{t('sec.noRoom')}</option>{rooms.map((r) => <option key={r.id} value={r.id}>{t(r.name)}</option>)}</select></label>}
      <p className="muted">{t('sec.editNote')}</p>
      {save.isError && <p className="intg-error" role="status">{t('sec.saveFail')}</p>}
      {ask ? (
        <div className="sheet-actions"><span>{t('sec.discard')}</span>
          <button type="button" className="btn btn-lg" onClick={() => setAsk(false)}>{t('sec.keepEditing')}</button>
          <button type="button" className="btn btn-stop btn-lg" onClick={onClose}>{t('sec.discardYes')}</button></div>
      ) : (
        <div className="sheet-actions">
          <button type="button" className="btn btn-lg" onClick={close}>{t('sched.cancel')}</button>
          <button type="button" className="btn btn-primary btn-lg" disabled={!dirty || !f.name.trim() || save.isPending} onClick={() => save.mutate()}>{t('sec.save')}</button>
        </div>
      )}
    </BottomSheet>
  );
}

export function SensorSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const [editing, setEditing] = useState(false);
  const canEdit = !!snapshot?.access.permissions.includes('devices.manage') && snapshot.appMode === 'live';
  const [favs, setFavs] = useFavorites();
  const star = favs.includes(device.id); const room = useRoom(device);
  const b = batteryOf(device), v = voltsOf(device);
  const at = (iso?: string) => (iso ? fmtStamp(iso, lang, snapshot?.serverTime ?? new Date().toISOString()) : null);
  const conn = device.availability === 'online' ? (device.stale ? t('app.stale') : t('app.online1')) : t('wl.phase.offline');
  return (
    <BottomSheet title={t(device.name)} side onClose={onClose}>
      <div className="appl-sub">{room && <span className="muted">{room}</span>}<DoorText device={device} />
        {canEdit && <button type="button" className="icon-btn" aria-label={t('sec.edit')} onClick={() => setEditing(true)}><Pencil size={18} aria-hidden /></button>}
        <button type="button" className={`icon-btn ${star ? 'is-on' : ''}`} aria-pressed={star} aria-label={t('fav.toggle')} onClick={() => setFavs(star ? favs.filter((x) => x !== device.id) : [...favs, device.id])}>★</button></div>
      <dl className="kv">
        <dt>{t('sec.connection')}</dt><dd>{conn}</dd>
        {b !== null && <><dt>{t('sec.battery')}</dt><dd>{b}%</dd></>}
        {b === null && v !== null && <><dt>{t('sec.battery')}</dt><dd>{v.toFixed(2)} {t('sec.volt')}</dd></>}
        {at(changedOf(device)) && <><dt>{t('sec.changed')}</dt><dd>{at(changedOf(device))}</dd></>}
        {at(device.syncedAt) && <><dt>{t('sec.synced')}</dt><dd>{at(device.syncedAt)}</dd></>}
      </dl>
      {device.connectionType === 'local' && <><p className="muted">{t('sec.hubNote')}</p><History device={device} at={at} /></>}
      <details className="about"><summary>{t('climate.about')}</summary>
        <dl className="kv"><dt>{t('sec.techName')}</dt><dd>{originalNameOf(device)}</dd><dt>{t('rooms.device')}</dt><dd>{[device.manufacturer, device.model].filter(Boolean).join(' ') || '—'}</dd>
          <dt>{t('climate.connection')}</dt><dd>{t(`conn.${device.connectionType}`)}</dd></dl></details>
    {editing && <DeviceMetaEditor device={device} onClose={() => setEditing(false)} />}
    </BottomSheet>
  );
}

/** Siren: state always; sounding only when the owner enabled it, the user holds siren.control and the state is confirmed. A short fixed sounding, asked twice; stop is always one tap. */
export function SirenCard({ device }: { device: Device }) {
  const { t } = useT(); const room = useRoom(device);
  const { snapshot } = useHome(); const qc = useQueryClient();
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(false);
  const ok = device.availability === 'online' && !device.stale && device.stateAccuracy === 'confirmed';
  const can = snapshot?.appMode === 'live' && snapshot.access.permissions.includes('siren.control') && (snapshot.liveCommands ?? []).includes('lifesmart.siren');
  const { status } = useSecurity();
  const [sec, setSec] = useState(5);
  const run = async (on: boolean) => {
    setBusy(true); setErr(false);
    try { await api.liveCommand(device.id, on ? { type: 'siren_power', on, seconds: sec } : { type: 'siren_power', on }); } catch { setErr(true); }
    finally { setBusy(false); setAsk(false); void qc.invalidateQueries({ queryKey: ['snapshot'] }); }
  };
  const active = ok && Boolean(device.state.active);
  const canStop = snapshot?.appMode === 'live' && snapshot.access.permissions.includes('siren.control'); // an OFF is always offered, even when the state is unknown
  const stopBtn = <button type="button" className="btn btn-lg" disabled={busy} onClick={() => void run(false)}>{t('siren.stop')}</button>;
  return (
    <div className="card sensor"><span className="sensor-icon"><BellRing size={30} aria-hidden /></span>
      <span className="device-main"><strong>{t(device.name)}</strong>{room && <span className="muted">{room}</span>}
        <span className="muted">{!ok ? t('st.unknown') : t(active ? 'siren.active' : 'siren.idle')}</span>
        {err && <span className="sec-warn">{t('siren.err')}</span>}</span>
      {can && ok ? (ask ? (
        <span className="sheet-actions"><span>{t('siren.confirm')}</span>
          <select aria-label={t('cfg.seconds')} value={sec} onChange={(e) => setSec(Number(e.target.value))}>{[5, 10, 15, 30].filter((n) => n <= (status?.siren.confirmedS ?? 5)).map((n) => <option key={n} value={n}>{t('cfg.sec', { n })}</option>)}</select>
          <button type="button" className="btn btn-lg" disabled={busy} onClick={() => setAsk(false)}>{t('sched.cancel')}</button>
          <button type="button" className="btn btn-stop btn-lg" disabled={busy} onClick={() => void run(true)}>{t('siren.go')}</button></span>
      ) : (
        <span className="sheet-actions">{canStop && stopBtn}
          <button type="button" className="btn btn-stop btn-lg" disabled={busy || active} onClick={() => setAsk(true)}>{t('siren.sound')}</button></span>)) : canStop && <span className="sheet-actions">{stopBtn}</span>}
    </div>
  );
}

/** Cameras: status only. No preview, no privacy switch; video is a separate, not yet approved stage. */
export function CameraCard({ device }: { device: Device }) {
  const { t } = useT(); const room = useRoom(device);
  const on = device.availability === 'online' && !device.stale;
  return (
    <div className="card sensor"><span className="sensor-icon"><Video size={30} aria-hidden /></span>
      <span className="device-main"><strong>{t(device.name)}</strong>{room && <span className="muted">{room}</span>}<span className="muted">{on ? t('app.online1') : device.stale ? t('app.stale') : t('wl.phase.offline')} · {t('sec.noVideo')}</span></span></div>
  );
}
export const CamerasUnavailable = () => {
  const { t } = useT();
  return <div className="card sensor"><span className="sensor-icon"><VideoOff size={30} aria-hidden /></span><span className="device-main"><strong>{t('sec.noVideo')}</strong><span className="muted">{t('sec.camsNotConnected')}</span></span></div>;
};
