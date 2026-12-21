import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CalendarClock, ChevronRight, Droplets } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type AcState, type FridgeState, type IrrigationState, isActive, isConnected, statusKey, stateOf } from '../entities/device/model';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtDay, hoursMin } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { BottomSheet, EmptyState, SectionHeader } from '../shared/ui';

type Tr = (k: string, p?: Record<string, string | number>) => string;
type Snap = NonNullable<ReturnType<typeof useHome>['snapshot']>;

const linkOf = (d: Device) => ({ ac: '/climate', camera: '/security', door_sensor: '/security', irrigation: '/garden', fridge: '/appliances', washer: '/appliances' } as Record<string, string>)[d.deviceType] ?? '/rooms';
const battery = (d: Device) => (d.deviceType === 'irrigation' ? ((d.state as { batteryPct?: number | null }).batteryPct ?? null) : null);

/** The one-line value shown on a tile and on a "now" row, from real state only. */
function lineOf(d: Device, t: Tr, lang: 'ru' | 'en'): string {
  if (!isConnected(d)) return t('state.notConnected');
  const s = d.state;
  switch (d.deviceType) {
    case 'fridge': { const f = stateOf<FridgeState>(d); return `${f.fridgeTemp ?? '—'}° / ${f.freezerTemp ?? '—'}°`; }
    case 'irrigation': { if (d.stale) return t('home.unknown'); return stateOf<IrrigationState>(d).zones.some((z) => z.open) ? t('home.valveOpen') : t('home.valveClosed'); }
    case 'washer': { const w = s as { status?: string; runStatus?: string | null; statusRaw?: string | null; remainingMin: number | null };
      return w.status === 'running' || w.runStatus ? `${t(statusKey(w.runStatus))}${w.remainingMin ? ` · ${hoursMin(w.remainingMin, lang)}` : ''}` : t(statusKey(w.statusRaw)); }
    case 'ac': { const a = stateOf<AcState>(d); return a.on ? `${a.target}°` : t('state.off'); }
    case 'light': return s.on ? `${s.brightness}%` : t('state.off');
    case 'door_sensor': return s.open ? t('security.open') : t('security.closed');
    default: return t('state.online');
  }
}

/** What really needs attention. Unknown is never reported as a problem. */
function attention(snapshot: Snap, stale: boolean, t: Tr, autoErrors: string[]) {
  const out: string[] = [];
  if (stale) out.push(t('home.attn.stale'));
  for (const d of snapshot.devices) {
    if (d.availability === 'offline') out.push(t('home.attn.offline', { name: t(d.name) }));
    else if (isConnected(d) && !d.stale && d.deviceType === 'door_sensor' && d.state.open === true) out.push(t('home.attn.door', { name: t(d.name) }));
    const b = battery(d);
    if (b !== null && b <= 20) out.push(t('home.attn.battery', { name: t(d.name), n: b }));
  }
  for (const name of autoErrors) out.push(t('home.attn.automation', { name }));
  return out;
}

function Tile({ d }: { d: Device }) {
  const { t, lang } = useT();
  const b = battery(d);
  return (
    <Link to={linkOf(d)} className={`tile-fav ${!isConnected(d) || d.stale ? 'is-off' : isActive(d) || (d.deviceType === 'irrigation' && lineOf(d, t, lang) === t('home.valveOpen')) ? 'is-on' : ''}`}>
      <span className="tile-icon"><DeviceIcon type={d.deviceType} size={30} /></span>
      {b !== null && <span className="tile-batt">{b}%</span>}
      <strong>{t(d.name)}</strong>
      <span className="tile-val">{lineOf(d, t, lang)}</span>
    </Link>
  );
}

/** Choose and order favorites; stored with the user's other settings. */
function FavoritesSheet({ devices, onClose }: { devices: Device[]; onClose: () => void }) {
  const { t } = useT();
  const [favs, setFavs] = useFavorites();
  const chosen = favs.filter((id) => devices.some((d) => d.id === id));
  const move = (id: string, by: number) => { const i = chosen.indexOf(id); const j = i + by; if (j < 0 || j >= chosen.length) return; const c = [...chosen]; [c[i], c[j]] = [c[j]!, c[i]!]; setFavs(c); };
  const toggle = (id: string) => setFavs(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  return (
    <BottomSheet title={t('home.favorites')} onClose={onClose}>
      <ul className="pick">
        {[...chosen.map((id) => devices.find((d) => d.id === id)!), ...devices.filter((d) => !chosen.includes(d.id))].map((d) => (
          <li key={d.id}>
            <label className="pick-row"><input type="checkbox" checked={chosen.includes(d.id)} onChange={() => toggle(d.id)} /><span>{t(d.name)}</span></label>
            {chosen.includes(d.id) && <span className="pick-move">
              <button type="button" className="icon-btn" aria-label={t('fav.up')} onClick={() => move(d.id, -1)}>↑</button>
              <button type="button" className="icon-btn" aria-label={t('fav.down')} onClick={() => move(d.id, 1)}>↓</button></span>}
          </li>))}
      </ul>
      <button type="button" className="btn btn-primary btn-lg" onClick={onClose}>{t('fav.done')}</button>
    </BottomSheet>
  );
}

/** Manual watering: pick a duration, see the valve, confirm. A tap on the card never starts the valve. */
function WaterSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t } = useT();
  const { snapshot } = useHome();
  const maxMin = snapshot?.irrigationMaxMin ?? 60;
  const presets = [2, 5, 10, 15, 30, 60].filter((m) => m <= maxMin);
  const [mins, setMins] = useState(presets.includes(10) ? 10 : presets[0] ?? 1);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = stateOf<IrrigationState>(device).zones.some((z) => z.open === true);
  const known = stateOf<IrrigationState>(device).zones.every((z) => z.open !== null && z.open !== undefined);
  const canStart = (snapshot?.access.permissions ?? []).includes('irrigation.start') && (snapshot?.liveCommands ?? []).includes('irrigation.start');
  const online = isConnected(device) && !device.stale;
  const blocked = !canStart ? t('water.noStart') : !online || !known ? t('water.offline') : null;
  const start = async () => {
    setBusy(true); setMsg(null);
    try { await api.liveCommand(device.id, { type: 'irrigation_start', minutes: mins }); setMsg(t('water.sent')); } catch { setMsg(t('water.fail')); } finally { setBusy(false); }
  };
  return (
    <BottomSheet title={t('water.title')} onClose={onClose}>
      <p className="muted">{t('water.valve')}: {!known ? t('home.unknown') : open ? t('home.valveOpen') : t('home.valveClosed')}</p>
      <div role="group" aria-label={t('water.duration')} className="seg-wrap">
        {presets.map((m) => <button key={m} type="button" className={`chip ${m === mins ? 'is-on' : ''}`} aria-pressed={m === mins} onClick={() => setMins(m)}>{m} {t('unit.min')}</button>)}
      </div>
      {(blocked || open) && <p className="note">{blocked ?? t('home.waterRunning')}</p>}
      {msg && <p className="field-hint" role="status">{msg}</p>}
      <div className="sheet-actions">
        <button type="button" className="btn btn-quiet btn-lg" onClick={onClose}>{t('water.cancel')}</button>
        <button type="button" className="btn btn-primary btn-lg" disabled={!!blocked || open || busy} onClick={() => void start()}>{t('water.confirm')} · {mins} {t('unit.min')}</button>
      </div>
    </BottomSheet>
  );
}

export function Home() {
  const { snapshot, stale, act } = useHome();
  const { t, lang } = useT();
  const [favs] = useFavorites();
  const [sheet, setSheet] = useState<'fav' | 'water' | 'bell' | 'offline' | null>(null);
  const perms = snapshot?.access.permissions ?? [];
  const autos = useQuery({ queryKey: ['live-automations'], queryFn: api.automations, enabled: perms.includes('automations.view') && snapshot?.appMode === 'live', retry: false, refetchInterval: 60_000 });
  if (!snapshot) return null;

  const { devices } = snapshot;
  const linked = devices.filter((d) => d.availability !== 'not_connected');
  const offline = linked.filter((d) => d.availability === 'offline');
  const online = linked.length - offline.length;
  const favorites = favs.map((id) => devices.find((d) => d.id === id)).filter((d): d is Device => !!d);
  const now = devices.filter((d) => isActive(d) && (d.deviceType === 'washer' || d.deviceType === 'irrigation' || d.deviceType === 'ac'));
  const irrigation = devices.find((d) => d.deviceType === 'irrigation');
  const unread = snapshot.notifications.filter((n) => !n.read);
  const next = (autos.data?.automations ?? []).filter((a) => a.enabled && a.next).sort((a, b) => a.next!.localeCompare(b.next!))[0];
  const autoErrors = (autos.data?.automations ?? []).filter((a) => a.enabled && a.last?.result === 'error').map((a) => a.name);
  const warnings = attention(snapshot, stale, t, autoErrors);
  const nowLine = (d: Device) => {
    if (d.deviceType === 'washer') { const m = (d.state as { remainingMin: number | null }).remainingMin; return m ? t('home.now.washer', { t: hoursMin(m, lang) }) : lineOf(d, t, lang); }
    if (d.deviceType === 'irrigation') return t('home.now.irrigation');
    return t('home.now.ac', { n: stateOf<AcState>(d).target });
  };
  const canWater = !!irrigation && perms.includes('irrigation.start');
  const nextDay = next ? (new Date(next.next!).toDateString() === new Date().toDateString() ? t('home.today') : fmtDay(next.next!, lang)) : '';
  const nextTime = next ? new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' }).format(new Date(next.next!)) : '';

  return (
    <>
      <header className="home-head">
        <div>
          <h1>{t('home.title')}</h1>
          {linked.length > 0 && (offline.length === 0
            ? <p className="status-line"><i className="dot dot-good" />{t('home.online', { n: online })}</p>
            : <button type="button" className="status-line status-btn" onClick={() => setSheet('offline')}><i className="dot dot-warn" />{t('home.onlinePart', { n: online, m: linked.length })}<ChevronRight size={16} /></button>)}
        </div>
        <button type="button" className="icon-btn bell" aria-label={t('home.notifications')} onClick={() => { setSheet('bell'); if (unread.length) void act(api.readNotifications); }}>
          <Bell size={26} strokeWidth={1.6} />{unread.length > 0 && <i className="bell-dot" />}
        </button>
      </header>

      {devices.length === 0 && <EmptyState text={t('home.noDevices')} action={<Link to="/settings/integrations" className="btn">{t('nav.settings')}</Link>} />}

      <div className="home-grid">
      <div className="home-main">
      {warnings.length > 0 && (
        <section className="card attn" aria-label={t('home.attention')}>
          <span className="eyebrow">{t('home.attention')}</span>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </section>
      )}

      {now.length > 0 && (
        <section className="card now" aria-label={t('home.now')}>
          <span className="eyebrow">{t('home.now')}</span>
          {now.map((d) => (
            <Link key={d.id} to={linkOf(d)} className="now-row">
              <DeviceIcon type={d.deviceType} size={34} /><strong>{t(d.name)}</strong><span className="now-val">{nowLine(d)}</span>
            </Link>))}
        </section>
      )}

      {devices.length > 0 && <>
        <SectionHeader title={t('home.favorites')} action={<button type="button" className="link-btn" onClick={() => setSheet('fav')}>{t('home.edit')}</button>} />
        {favorites.length === 0
          ? <EmptyState text={t('home.noFavs')} action={<button type="button" className="btn" onClick={() => setSheet('fav')}>{t('home.addFavs')}</button>} />
          : <div className="fav-grid">{favorites.map((d) => <Tile key={d.id} d={d} />)}</div>}
      </>}

      </div>
      <aside className="home-side">
      {canWater && (
        <button type="button" className="quick-action" onClick={() => setSheet('water')}>
          <Droplets size={26} strokeWidth={1.6} /><span>{t('home.water')}</span><ChevronRight size={22} />
        </button>
      )}

      {perms.includes('automations.view') && autos.data && <>
        <SectionHeader title={t('home.next')} action={<Link to="/automations" className="link-btn">{t('home.all')}</Link>} />
        {next ? (
          <Link to="/automations" className="card next">
            <CalendarClock size={30} strokeWidth={1.6} />
            <span className="next-when"><strong>{nextTime}</strong><span className="muted">{nextDay}</span></span>
            <span className="next-what"><strong>{t(next.name)}</strong><span className="muted">{[next.conditions.length ? t('home.byWeather') : null, `${next.action.minutes} ${t('unit.min')}`].filter(Boolean).join(' · ')}</span></span>
          </Link>
        ) : <EmptyState text={t('home.noNext')} />}
      </>}

      </aside>
      </div>

      {sheet === 'fav' && <FavoritesSheet devices={devices} onClose={() => setSheet(null)} />}
      {sheet === 'water' && irrigation && <WaterSheet device={irrigation} onClose={() => setSheet(null)} />}
      {sheet === 'offline' && (
        <BottomSheet title={t('home.offlineList')} onClose={() => setSheet(null)}>
          <ul className="list">{offline.map((d) => <li key={d.id}><Link to={linkOf(d)} className="list-row" onClick={() => setSheet(null)}><span>{t(d.name)}</span><span className="muted">{t('state.notConnected')}</span></Link></li>)}</ul>
        </BottomSheet>
      )}
      {sheet === 'bell' && (
        <BottomSheet title={t('home.notifications')} onClose={() => setSheet(null)}>
          {snapshot.notifications.length === 0 ? <p className="muted">{t('home.noNotifications')}</p> : (
            <ul className="list">{snapshot.notifications.slice(0, 20).map((n) => <li key={n.id} className="list-row"><span>{t(n.key, n.params)}</span></li>)}</ul>)}
        </BottomSheet>
      )}
    </>
  );
}
