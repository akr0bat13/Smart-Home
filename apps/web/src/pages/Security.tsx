import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, ShieldQuestion } from 'lucide-react';
import { ofType } from '../entities/device/model';
import { type SensorKind, kindOf } from '../entities/device/sensorKind';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { plural } from '../shared/lib/format';
import { NoAccess, PageHeader } from '../shared/ui';
import { SecurityStatusCard } from '../widgets/securityMode';
import { CameraCard, CamerasUnavailable, DoorSensorCard, SensorSheet, SirenCard, doorOf } from '../widgets/security';

export function Security() {
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [params, setParams] = useSearchParams();
  if (!snapshot) return null;
  const perms = snapshot.access.permissions;
  const canDoors = perms.includes('sensors.view'), canCams = perms.includes('cameras.view');
  if (!canDoors && !canCams && !perms.includes('security.view')) return <NoAccess title={t('nav.security')} />;
  const doors = canDoors ? ofType(snapshot, 'door_sensor').filter((d) => d.availability !== 'not_connected') : []; // server order is fixed; the state never reorders cards
  const cams = canCams ? ofType(snapshot, 'camera').filter((d) => d.availability !== 'not_connected') : [];
  const sirens = canDoors ? ofType(snapshot, 'siren').filter((d) => d.availability !== 'not_connected') : [];
  const all = [...doors, ...cams, ...sirens];
  const up = all.filter((d) => d.availability === 'online').length;
  const pl = (base: string, n: number) => t(`${base}.${plural(lang, n, ['one', 'few', 'many'])}`, { n });
  const sub = !all.length ? t('sec.none') : up === 0 ? t('wl.phase.offline')
    : up === all.length ? (cams.length ? pl('app.online', up) : pl('sec.sensorsUp', up))
    : t('app.partial', { a: up, b: all.length });
  const st = doors.map(doorOf);
  const open = st.filter((s) => s === 'open').length;
  const bad = st.filter((s) => s === 'offline' || s === 'stale' || s === 'unknown' || s === 'error').length;
  const closed = st.filter((s) => s === 'closed').length;
  const openBy = (['door', 'window', 'unassigned'] as SensorKind[]).map((k) => [k, doors.filter((d, i) => st[i] === 'open' && kindOf(d) === k).length] as const).filter(([, n]) => n > 0);
  const head = openBy.length === 1 ? pl(`sec.open.${openBy[0]![0]}`, openBy[0]![1])
    : openBy.length ? t('sec.openMixed', { list: openBy.map(([k, n]) => pl(`sec.n.${k}`, n)).join(', ') })
    : !bad ? t('sec.allClosed') : closed ? t('sec.availableClosed') : t('sec.statesUnknown');
  const second = [open && bad ? pl('sec.badSensors', bad) : null, !open && bad && closed ? pl('sec.badSensors', bad) : null].filter(Boolean)[0];
  const opened = all.find((d) => d.id === params.get('device') && d.deviceType === 'door_sensor');
  const integ = perms.includes('integrations.view');
  return (
    <div className="security">
      <PageHeader title={t('nav.security')} sub={sub} />
      <SecurityStatusCard sirenId={sirens[0]?.id ?? null} sirenActive={Boolean(sirens[0]?.state.active)} />
      {!all.length ? (
        <div className="card sec-empty"><span className="g-icon"><ShieldQuestion size={34} aria-hidden /></span><h2>{t('sec.noDevices')}</h2><p className="muted">{t('sec.noDevicesHint')}</p>
          {integ && <Link to="/settings/integrations" className="btn btn-ghost en-link">{t('integrations.title')}<ChevronRight size={18} aria-hidden /></Link>}</div>
      ) : (
        <>
          {doors.length > 0 && (
            <>
              <div className="card sec-sum"><strong>{head}</strong>{second && <span className="sec-warn">{second}</span>}<span className="muted">{pl('sec.doorSensors', doors.length)}</span></div>
              <section className="stack"><h2>{t('security.doors')}</h2>
                <div className="grid grid-2 sec-grid">{doors.map((d) => <DoorSensorCard key={d.id} device={d} onOpen={() => setParams({ device: d.id })} />)}</div></section>
            </>
          )}
          {sirens.length > 0 && <section className="stack"><h2>{t('dtype.siren')}</h2><div className="grid grid-2 sec-grid">{sirens.map((d) => <SirenCard key={d.id} device={d} />)}</div></section>}
          {canCams && (
            <section className="stack"><h2>{t('sec.cameras')}</h2>
              {cams.length ? <div className="grid grid-2 sec-grid">{cams.map((d) => <CameraCard key={d.id} device={d} />)}</div> : <CamerasUnavailable />}</section>
          )}
        </>
      )}
      {opened && <SensorSheet device={opened} onClose={() => setParams({})} />}
    </div>
  );
}
