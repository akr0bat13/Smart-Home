import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Pencil, Search } from 'lucide-react';
import type { Device, Snapshot } from '@smart-home/shared';
import { DeviceCard } from '../entities/device/DeviceCard';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type WasherState, isActive, stateOf } from '../entities/device/model';
import { AllDevicesIcon, NoRoomIcon, roomIcon } from '../entities/room/icon';
import { ApiError, api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp, hoursMin, plural } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { ApplianceSheet } from '../widgets/appliances';
import { ClimateSheet } from '../widgets/climate';
import { DeviceMetaEditor, SensorSheet } from '../widgets/security';
import { BottomSheet, EmptyState, Pill } from '../shared/ui';
import { WaterSheet } from '../widgets/WaterSheet';

const SECTION: Partial<Record<Device['deviceType'], string>> = {
  ac: '/climate', camera: '/security', door_sensor: '/security', irrigation: '/garden', fridge: '/appliances', washer: '/appliances',
};
const ALL = 'all', NONE = 'none';
const unavailable = (d: Device) => d.availability !== 'online' || Boolean(d.stale);
const noRoom = (s: Snapshot) => s.devices.filter((d) => !s.rooms.some((r) => r.id === d.roomId));

export function Rooms() {
  const { id } = useParams();
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get('device')); // Home's details arrow lands here
  const [edit, setEdit] = useState(false);
  const [ty, setTy] = useState('');
  const [water, setWater] = useState(false);
  const [favs, setFavs] = useFavorites();
  const s = snapshot;
  const [rn, setRn] = useState<string | null>(null);
  const nameOf = (d: Device) => `${t(d.name)} ${t(`dtype.${d.deviceType}`)}`.toLowerCase();
  const cnt = (n: number) => t(`more.devices.${plural(lang, n, ['one', 'few', 'many'])}`, { n });
  const found = useMemo(() => {
    const k = q.trim().toLowerCase();
    return !s || !k ? null : s.devices.filter((d) => nameOf(d).includes(k));
  }, [q, s, lang]);
  if (!s) return <div className="skeleton" aria-busy="true" style={{ height: 240 }} />;

  const canRename = s.appMode === 'live' && s.access.permissions.includes('rooms.manage');
  const orphans = noRoom(s);
  const inRoom = (rid: string) => rid === ALL ? s.devices : rid === NONE ? orphans : s.devices.filter((d) => d.roomId === rid);
  const roomName = (rid: string) => rid === ALL ? t('rooms.all') : rid === NONE ? t('rooms.none') : t(s.rooms.find((r) => r.id === rid)?.name ?? 'rooms.notFound');
  /** Priority: unavailable > running process > switched-on controllable devices > all online. Fridges, hubs and sensors never count as "active". */
  const status = (devs: Device[]) => {
    const bad = devs.filter(unavailable).length;
    if (bad) return { tone: 'warn' as const, text: t(`rooms.offline.${plural(lang, bad, ['one', 'few', 'many'])}`, { n: bad }) };
    const wash = devs.find((d) => d.deviceType === 'washer' && isActive(d));
    if (wash) { const m = stateOf<WasherState>(wash).remainingMin; return { tone: 'good' as const, text: m ? t('rooms.washing', { t: hoursMin(m, lang) }) : t('rooms.washingNow') }; }
    if (devs.some((d) => d.deviceType === 'irrigation' && isActive(d))) return { tone: 'good' as const, text: t('rooms.watering') };
    const on = devs.filter(isActive).length;
    if (on) return { tone: 'good' as const, text: t('rooms.on', { n: on }) };
    return { tone: 'neutral' as const, text: devs.length ? t('rooms.allOnline') : t('rooms.noDevices') };
  };
  const k = q.trim().toLowerCase();
  const roomsShown = s.rooms.filter((r) => !k || t(r.name).toLowerCase().includes(k) || inRoom(r.id).some((d) => found?.includes(d)));
  const sel = id && (id === ALL || id === NONE || s.rooms.some((r) => r.id === id)) ? id : undefined;
  const opened = s.devices.find((d) => d.id === open);
  const listCls = `rooms-list ${sel ? 'has-sel' : ''}`;
  const rowOf = (rid: string, icon: React.ReactNode, label: string, devs: Device[]) => {
    const st = status(devs);
    return (
      <Link key={rid} to={`/rooms/${rid}`} className={`room-row ${sel === rid ? 'is-sel' : ''}`} aria-current={sel === rid ? 'page' : undefined}>
        <span className="device-icon">{icon}</span>
        <span className="device-main"><span className="device-name">{label}</span><span className="device-line">{cnt(devs.length)} · <span className={`st-${st.tone}`}>{st.text}</span></span></span>
        <ChevronRight size={18} aria-hidden />
      </Link>
    );
  };

  return (
    <div className="rooms-layout">
      <section className={listCls} aria-label={t('nav.rooms')}>
        <h1>{t('nav.rooms')}</h1>
        <label className="search"><Search size={18} aria-hidden />
          <input type="search" value={q} placeholder={t('rooms.search')} aria-label={t('rooms.search')} onChange={(e) => setQ(e.target.value)} />
        </label>
        <p className="muted">{t(`rooms.count.${plural(lang, s.rooms.length, ['one', 'few', 'many'])}`, { n: s.rooms.length })} · {cnt(s.devices.length)}</p>
        {s.rooms.length === 0 && <EmptyState text={t('rooms.emptyList')} />}
        {roomsShown.map((r) => rowOf(r.id, (() => { const I = roomIcon(r.id, t(r.name)); return <I size={20} />; })(), t(r.name), inRoom(r.id)))}
        {(!k || orphans.some((d) => found?.includes(d))) && orphans.length > 0 && rowOf(NONE, <NoRoomIcon size={20} />, t('rooms.none'), orphans)}
        {!k && rowOf(ALL, <AllDevicesIcon size={20} />, t('rooms.all'), s.devices)}
        {found && <>
          <h2 className="muted">{t('rooms.devicesFound')}</h2>
          {found.length === 0 ? <EmptyState text={t('rooms.nothing')} /> : found.map((d) => (
            <button key={d.id} type="button" className="room-row" onClick={() => setOpen(d.id)}>
              <span className="device-icon"><DeviceIcon type={d.deviceType} device={d} /></span>
              <span className="device-main"><span className="device-name">{t(d.name)}</span><span className="device-line">{roomName(s.rooms.some((r) => r.id === d.roomId) ? d.roomId : NONE)}</span></span>
              <ChevronRight size={18} aria-hidden />
            </button>
          ))}
        </>}
      </section>

      <section className={`rooms-content ${sel ? 'has-sel' : ''}`} aria-label={roomName(sel ?? ALL)}>
        <Link to="/rooms" className="back rooms-back"><ChevronLeft size={18} />{t('nav.rooms')}</Link>
        <h1>{roomName(sel ?? ALL)}{canRename && sel && sel !== NONE && sel !== ALL && <button type="button" className="icon-btn" aria-label={t('rooms.renameTitle')} onClick={() => setRn(roomName(sel))}><Pencil size={16} aria-hidden /></button>}</h1>
        {rn !== null && sel && <RenameRoom id={sel} start={rn} onClose={() => setRn(null)} />}
        {(() => {
          const devs = inRoom(sel ?? ALL);
          const online = devs.filter((d) => d.availability === 'online' && !d.stale).length;
          if (devs.length === 0) return <EmptyState text={t('rooms.empty')} />;
          return <>
            <p className="muted">{t('rooms.online', { n: online, total: devs.length })}</p>
            {sel === ALL && (
              <div className="chips" role="group" aria-label={t('rooms.type')}>
                {['', ...new Set(devs.map((d) => d.deviceType))].map((x) => <button key={x} type="button" className={`chip ${ty === x ? 'is-on' : ''}`} aria-pressed={ty === x} onClick={() => setTy(x)}>{x ? t(`dtype.${x}`) : t('rooms.allTypes')}</button>)}
              </div>
            )}
            {devGrid(sel === ALL && ty ? devs.filter((d) => d.deviceType === ty) : devs)}
          </>;
        })()}
      </section>

      {opened && (opened.deviceType === 'fridge' || opened.deviceType === 'washer') && <ApplianceSheet device={opened} onClose={() => setOpen(null)} />}
      {opened && opened.deviceType === 'ac' && <ClimateSheet device={opened} onClose={() => setOpen(null)} />}
      {opened && opened.deviceType === 'door_sensor' && <SensorSheet device={opened} onClose={() => setOpen(null)} />}
      {opened && !['fridge', 'washer', 'ac', 'door_sensor'].includes(opened.deviceType) && (
        <BottomSheet title={t(opened.name)} side onClose={() => setOpen(null)}>
          <DeviceCard device={opened} hideTitle starred={favs.includes(opened.id)} onStar={() => setFavs(favs.includes(opened.id) ? favs.filter((x) => x !== opened.id) : [...favs, opened.id])} />
          {s.access.permissions.includes('devices.manage') && s.appMode === 'live' && opened.integrationId === 'lifesmart' && (
            <button type="button" className="btn" onClick={() => setEdit(true)}><Pencil size={16} aria-hidden /> {t('sec.edit')}</button>)}
          {edit && <DeviceMetaEditor device={opened} onClose={() => setEdit(false)} />}
          <dl className="facts">
            <dt>{t('rooms.type')}</dt><dd>{t(`dtype.${opened.deviceType}`)}</dd>
            <dt>{t('rooms.room')}</dt><dd>{roomName(s.rooms.some((r) => r.id === opened.roomId) ? opened.roomId : NONE)}</dd>
            <dt>{t('rooms.device')}</dt><dd>{[opened.manufacturer, opened.model].filter(Boolean).join(' ')}</dd>
            <dt>{t('rooms.updated')}</dt><dd>{opened.syncedAt ? fmtStamp(opened.syncedAt, lang, s.serverTime) : '—'}</dd>
          </dl>
          {opened.stateAccuracy !== 'confirmed' && <Pill tone="warn">{t(opened.stateAccuracy === 'assumed' ? 'rooms.assumed' : 'st.unknown')}</Pill>}
          {unavailable(opened) && <Pill tone="warn">{t('rooms.stale')}</Pill>}
          {opened.deviceType === 'irrigation' && <button type="button" className="btn btn-primary" onClick={() => setWater(true)}>{t('home.water')}</button>}
          {SECTION[opened.deviceType] && <Link className="btn" to={SECTION[opened.deviceType]!}>{t('rooms.openSection')}</Link>}
        </BottomSheet>
      )}
      {water && opened && <WaterSheet device={opened} onClose={() => setWater(false)} />}
    </div>
  );

  function devGrid(list: Device[]) {
    return (
      <div className="grid grid-2 room-devs">
        {list.map((d) => <DeviceCard key={d.id} device={d} onOpen={() => setOpen(d.id)} />)}
      </div>
    );
  }
}

function RenameRoom({ id, start, onClose }: { id: string; start: string; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [v, setV] = useState(start);
  const [err, setErr] = useState('');
  const save = async (name: string | null) => {
    try { await api.renameRoom2(id, name); await qc.invalidateQueries({ queryKey: ['snapshot'] }); onClose(); }
    catch (e) { setErr(t(e instanceof ApiError && e.status === 409 ? 'rooms.dup' : 'sec.saveFail')); }
  };
  return (
    <BottomSheet title={t('rooms.renameTitle')} side onClose={onClose}>
      <label className="field"><span>{t('sec.name')}</span><input value={v} maxLength={40} onChange={(e) => setV(e.target.value)} /></label>
      {err && <p className="intg-error" role="status">{err}</p>}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={() => void save(null)}>{t('rooms.resetName')}</button>
        <button type="button" className="btn btn-lg" disabled={!v.trim()} onClick={() => void save(v.trim())}>{t('rooms.save')}</button></div>
    </BottomSheet>
  );
}
