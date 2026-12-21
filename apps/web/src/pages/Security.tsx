import { Camera } from 'lucide-react';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { ofType } from '../entities/device/model';
import { useDeviceCommand, useHome } from '../shared/api/home';
import type { Device } from '@smart-home/shared';
import { useT } from '../shared/i18n';
import { fmtStamp } from '../shared/lib/format';
import { Card, PageHeader, Pill, Toggle } from '../shared/ui';

function CameraCard({ device, readOnly }: { device: Device; readOnly: boolean }) {
  const { t } = useT();
  const send = useDeviceCommand(device);
  const privacy = Boolean(device.state.privacy);
  return (
    <Card>
      <div className={`cam-preview ${privacy ? 'cam-private' : ''}`} aria-label={t('security.previewNote')}>
        <Camera size={34} strokeWidth={1.25} />
        <span>{privacy ? t('security.privacyOn') : t('security.previewNote')}</span>
      </div>
      <div className="ac-head">
        <div className="ac-title"><h2>{t(device.name)}</h2><p className="muted">{device.manufacturer} {device.model}</p></div>
        <Pill tone="good">{t('state.online')}</Pill>
      </div>
      <div className="ctl-row">
        <span className="ctl-label">{t('security.privacy')}</span>
        <Toggle label={t('security.privacy')} checked={privacy} disabled={readOnly} onChange={(on) => send({ type: 'privacy', on })} />
      </div>
    </Card>
  );
}

function DoorRow({ device, readOnly }: { device: Device; readOnly: boolean }) {
  const { t } = useT();
  const send = useDeviceCommand(device);
  const open = Boolean(device.state.open);
  return (
    <li className="list-row">
      <div className="row-icon"><DeviceIcon type="door_sensor" /><div><strong>{t(device.name)}</strong>
        <p className="muted">{open ? t('security.open') : t('security.closed')}</p></div></div>
      <label className="check"><span className="muted">{t('security.simulate')}</span>
        <Toggle label={t('security.simulate')} checked={open} disabled={readOnly} onChange={(o) => send({ type: 'simulate_door', open: o })} /></label>
    </li>
  );
}

export function Security() {
  const { snapshot, stale } = useHome();
  const { t, lang } = useT();
  if (!snapshot) return null;
  const events = snapshot.events.filter((e) => e.kind === 'security').slice(0, 10);
  return (
    <>
      <PageHeader title={t('nav.security')} />
      <div className="grid grid-2">{ofType(snapshot, 'camera').map((d) => <CameraCard key={d.id} device={d} readOnly={stale} />)}</div>
      <div className="grid grid-2 mt">
        <Card title={t('security.doors')}><ul className="list">{ofType(snapshot, 'door_sensor').map((d) => <DoorRow key={d.id} device={d} readOnly={stale} />)}</ul></Card>
        <Card title={t('security.events')}>
          {events.length === 0 ? <p className="muted">{t('events.empty')}</p> : (
            <ul className="list">{events.map((e) => (
              <li key={e.id} className="list-row"><span>{t(e.key, e.params)}</span><span className="muted">{fmtStamp(e.at, lang, snapshot.serverTime)}</span></li>
            ))}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
