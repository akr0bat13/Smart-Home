import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../shared/api/client';
import { ChevronRight, DoorClosed, DoorOpen, Video, VideoOff } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { BottomSheet } from '../shared/ui';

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
const RANK: Record<Door, number> = { error: 0, offline: 1, stale: 1, unknown: 1, open: 2, closed: 3 };
export const sortDoors = (list: Device[]) => list.map((d, i) => ({ d, i })).sort((a, b) => RANK[doorOf(a.d)] - RANK[doorOf(b.d)] || a.i - b.i).map((x) => x.d);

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
  const tail = last === null ? '' : ` · ${t('sec.lastState', { s: t(last ? 'sec.state.open' : 'sec.state.closed').toLowerCase() })}`;
  const text = s === 'error' ? `${t('sec.error')}: ${errorOf(device)}` : s === 'offline' ? `${t('wl.phase.offline')}${tail}` : s === 'stale' ? `${t('app.stale')}${tail}` : s === 'unknown' ? t('sec.unknown') : t(`sec.state.${s}`);
  return <span className={`door-text door-${s}`}>{text}{lowBattery(device) && s !== 'error' ? ` · ${t('sec.lowBattery')}` : ''}</span>;
}

export function DoorSensorCard({ device, onOpen }: { device: Device; onOpen: () => void }) {
  const { t } = useT();
  const s = doorOf(device); const room = useRoom(device);
  const Icon = s === 'open' ? DoorOpen : DoorClosed;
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
export function SensorSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const [favs, setFavs] = useFavorites();
  const star = favs.includes(device.id); const room = useRoom(device);
  const b = batteryOf(device), v = voltsOf(device);
  const at = (iso?: string) => (iso ? fmtStamp(iso, lang, snapshot?.serverTime ?? new Date().toISOString()) : null);
  const conn = device.availability === 'online' ? (device.stale ? t('app.stale') : t('app.online1')) : t('wl.phase.offline');
  return (
    <BottomSheet title={t(device.name)} side onClose={onClose}>
      <div className="appl-sub">{room && <span className="muted">{room}</span>}<DoorText device={device} />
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
        <dl className="kv"><dt>{t('rooms.device')}</dt><dd>{[device.manufacturer, device.model].filter(Boolean).join(' ') || '—'}</dd>
          <dt>{t('climate.connection')}</dt><dd>{t(`conn.${device.connectionType}`)}</dd></dl></details>
    </BottomSheet>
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
