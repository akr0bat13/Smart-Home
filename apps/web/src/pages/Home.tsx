import { Link } from 'react-router-dom';
import { CheckCheck, Lightbulb, Snowflake } from 'lucide-react';
import { DeviceCard } from '../entities/device/DeviceCard';
import { type AcState, type IrrigationState, isActive, ofType, stateOf } from '../entities/device/model';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtNum, fmtStamp, mmss } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { Card, PageHeader, Pill, Segmented, Stat } from '../shared/ui';
import type { HomeMode } from '@smart-home/shared';

export function Home() {
  const { snapshot, act, stale } = useHome();
  const { t, lang } = useT();
  const [favs, setFavs] = useFavorites();
  if (!snapshot) return null;
  const { devices, energy } = snapshot;

  const acs = ofType(snapshot, 'ac').filter((d) => d.availability === 'online');
  const temps = acs.map((d) => stateOf<AcState>(d).roomTemp).filter((v): v is number => v !== null);
  const acOn = acs.filter((d) => stateOf<AcState>(d).on).length;
  const running = devices.filter(isActive).length;
  const doors = ofType(snapshot, 'door_sensor');
  const openDoors = doors.filter((d) => d.state.open).length;
  const irrigation = ofType(snapshot, 'irrigation')[0];
  const ir = irrigation && stateOf<IrrigationState>(irrigation);
  const zone = ir?.zones.find((z) => z.remainingSec > 0);
  const unread = snapshot.notifications.filter((n) => !n.read);
  const hour = Number(new Date(snapshot.serverTime).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' }));
  const greeting = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'day' : 'evening';

  return (
    <>
      <PageHeader title={t(`home.greet.${greeting}`)} sub={t('home.running', { n: running })} />

      {snapshot.appMode === 'demo' && <div className="home-top">
        <Segmented<HomeMode> label={t('home.mode')} value={snapshot.homeMode} disabled={stale} onChange={(m) => void act(() => api.homeMode(m))}
          options={[{ value: 'home', label: t('mode.home') }, { value: 'away', label: t('mode.away') }, { value: 'night', label: t('mode.night') }]} />
        <div className="quick">
          <button type="button" className="chip" disabled={stale} onClick={() => void act(() => api.quickAction('lights_off'))}><Lightbulb size={18} />{t('quick.lightsOff')}</button>
          <button type="button" className="chip" disabled={stale} onClick={() => void act(() => api.quickAction('ac_off'))}><Snowflake size={18} />{t('quick.acOff')}</button>
        </div>
      </div>}

      <div className="stats-grid">
        <Link to="/climate" className="card tile"><Stat label={t('nav.climate')} value={temps.length ? fmtNum(temps.reduce((a, b) => a + b, 0) / temps.length) : '—'} unit="°" hint={t('home.acOn', { n: acOn })} /></Link>
        {energy && <Link to="/energy" className="card tile"><Stat label={t('energy.generation')} value={fmtNum(energy.generationKw)} unit="kW" hint={t('energy.todayKwh', { n: fmtNum(energy.today.generationKwh) })} /></Link>}
        {energy && <Link to="/energy" className="card tile"><Stat label={t('energy.consumption')} value={fmtNum(energy.consumptionKw)} unit="kW" hint={energy.exportKw > 0 ? t('home.exporting', { n: fmtNum(energy.exportKw) }) : t('home.importing', { n: fmtNum(energy.importKw) })} /></Link>}
        <Link to="/rooms" className="card tile"><Stat label={t('home.devicesOn')} value={running} hint={t('home.ofTotal', { n: devices.filter((d) => d.availability === 'online').length })} /></Link>
      </div>

      <div className="grid grid-2 mt">
        <Card title={t('home.favorites')}>
          <div className="stack">{devices.filter((d) => favs.includes(d.id)).map((d) => (
            <DeviceCard key={d.id} device={d} starred onStar={() => setFavs(favs.filter((x) => x !== d.id))} />
          ))}</div>
          {favs.length === 0 && <p className="muted">{t('home.favoritesEmpty')}</p>}
        </Card>

        <div className="stack">
          <Card title={t('home.doors')} action={<Pill tone={openDoors ? 'warn' : 'good'}>{openDoors ? t('home.doorsOpen', { n: openDoors }) : t('home.allClosed')}</Pill>}>
            <Link to="/security" className="muted">{t('home.doorsHint', { n: doors.length })}</Link>
          </Card>
          <Card title={t('nav.garden')} action={<Pill tone={zone ? 'good' : 'neutral'}>{zone ? t('garden.running') : t('state.idle')}</Pill>}>
            <Link to="/garden" className="muted">
              {zone ? `${t(zone.name)} · ${mmss(zone.remainingSec)}` : ir?.schedule.enabled ? t('garden.next', { time: ir.schedule.time }) : t('garden.scheduleOff')}
            </Link>
          </Card>
          <Card title={t('home.notifications')} action={unread.length > 0 && (
            <button type="button" className="btn btn-quiet" disabled={stale} onClick={() => void act(api.readNotifications)}><CheckCheck size={16} />{t('home.markRead')}</button>)}>
            {snapshot.notifications.length === 0 ? <p className="muted">{t('home.noNotifications')}</p> : (
              <ul className="list">{snapshot.notifications.slice(0, 4).map((n) => (
                <li key={n.id} className={`list-row ${n.read ? 'is-read' : ''}`}>
                  <span>{!n.read && <i className={`dot ${n.level === 'warning' ? 'dot-warn' : 'dot-gen'}`} />}{t(n.key, n.params)}</span>
                  <span className="muted">{fmtStamp(n.at, lang, snapshot.serverTime)}</span>
                </li>))}</ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
