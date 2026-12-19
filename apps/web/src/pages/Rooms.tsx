import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { DeviceCard } from '../entities/device/DeviceCard';
import { isActive } from '../entities/device/model';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { useFavorites } from '../shared/lib/prefs';
import { Card, PageHeader } from '../shared/ui';

export function Rooms() {
  const { snapshot, act, stale } = useHome();
  const { t } = useT();
  const [name, setName] = useState('');
  if (!snapshot) return null;
  const add = () => { if (name.trim()) { void act(() => api.addRoom(name.trim())); setName(''); } };
  return (
    <>
      <PageHeader title={t('nav.rooms')} sub={t('rooms.testNote')} />
      <div className="grid grid-3">
        {snapshot.rooms.map((r) => {
          const devices = snapshot.devices.filter((d) => d.roomId === r.id);
          const active = devices.filter(isActive).length;
          return (
            <Link key={r.id} to={`/rooms/${r.id}`} className="card room-card">
              <h2>{t(r.name)}</h2>
              <p className="muted">{t('rooms.devices', { n: devices.length })}{active > 0 && ` · ${t('rooms.active', { n: active })}`}</p>
            </Link>
          );
        })}
      </div>
      <Card title={t('rooms.add')} className="mt">
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input value={name} maxLength={40} placeholder={t('rooms.namePlaceholder')} aria-label={t('rooms.namePlaceholder')}
            onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={stale || !name.trim()}><Plus size={18} />{t('rooms.addBtn')}</button>
        </form>
      </Card>
    </>
  );
}

export function RoomDetail() {
  const { id } = useParams();
  const { snapshot, act, stale } = useHome();
  const { t } = useT();
  const nav = useNavigate();
  const [favs, setFavs] = useFavorites();
  if (!snapshot) return null;
  const room = snapshot.rooms.find((r) => r.id === id);
  if (!room) return <PageHeader title={t('rooms.notFound')} />;
  const devices = snapshot.devices.filter((d) => d.roomId === room.id);
  const rename = (value: string) => value.trim() && value.trim() !== t(room.name) && act(() => api.renameRoom(room.id, value.trim()));

  return (
    <>
      <Link to="/rooms" className="back"><ChevronLeft size={18} />{t('nav.rooms')}</Link>
      <PageHeader title={t(room.name)} action={
        <button type="button" className="btn btn-quiet" disabled={stale || devices.length > 0} title={devices.length ? t('rooms.notEmpty') : undefined}
          onClick={() => act(() => api.deleteRoom(room.id)).then(() => nav('/rooms'))}><Trash2 size={18} />{t('rooms.delete')}</button>
      } />
      <Card title={t('rooms.rename')}>
        <input key={room.name} defaultValue={t(room.name)} maxLength={40} aria-label={t('rooms.rename')} disabled={stale}
          onBlur={(e) => void rename(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </Card>
      <div className="grid grid-2 mt">
        {devices.length === 0 && <p className="muted">{t('rooms.empty')}</p>}
        {devices.map((d) => (
          <div key={d.id} className="stack">
            <DeviceCard device={d} starred={favs.includes(d.id)} onStar={() => setFavs(favs.includes(d.id) ? favs.filter((x) => x !== d.id) : [...favs, d.id])} />
            <label className="move">
              <span className="muted">{t('rooms.move')}</span>
              <select value={d.roomId} disabled={stale} onChange={(e) => void act(() => api.moveDevice(d.id, e.target.value))}>
                {snapshot.rooms.map((r) => <option key={r.id} value={r.id}>{t(r.name)}</option>)}
              </select>
            </label>
          </div>
        ))}
      </div>
    </>
  );
}
