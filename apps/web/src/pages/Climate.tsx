import type { Device } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type AcState, can, isConnected, ofType, stateOf } from '../entities/device/model';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtNum } from '../shared/lib/format';
import { Card, PageHeader, Pill, Segmented, Stepper, Toggle } from '../shared/ui';

const MODES = ['cool', 'dry', 'fan', 'auto', 'heat'] as const;
const FANS = ['auto', 'low', 'medium', 'high'] as const;

function AcPanel({ device, readOnly }: { device: Device; readOnly: boolean }) {
  const { t } = useT();
  const send = useDeviceCommand(device);
  const a = stateOf<AcState>(device);
  const connected = isConnected(device);
  const off = readOnly || !connected;
  const accuracyTone = device.stateAccuracy === 'confirmed' ? 'good' : device.stateAccuracy === 'assumed' ? 'warn' : 'off';
  const conn = t(`conn.${device.connectionType}`);

  return (
    <Card className={connected ? '' : 'card-dim'}>
      <div className="ac-head">
        <div className="device-icon"><DeviceIcon type="ac" /></div>
        <div className="ac-title">
          <h2>{t(device.name)}</h2>
          <p className="muted">{device.manufacturer} {device.model}</p>
        </div>
        {connected && <Toggle label={t('climate.power')} checked={a.on} disabled={readOnly} onChange={(on) => send({ type: 'power', on })} />}
      </div>

      <div className="ac-pills">
        {connected ? <Pill tone="good">{conn}</Pill> : <Pill tone="off">{t('state.notConnected')}</Pill>}
        <Pill tone={accuracyTone}>{t(`accuracy.${device.stateAccuracy}`)}</Pill>
      </div>

      {!connected ? (
        <p className="muted">{t('climate.notConnectedHint')}</p>
      ) : (
        <>
          <div className="ac-readout">
            <div>
              <span className="muted">{t('climate.room')}</span>
              <strong className="big">{can(device, 'room_temp') && a.roomTemp !== null ? `${fmtNum(a.roomTemp)}°` : '—'}</strong>
              {!can(device, 'room_temp') && <small className="muted">{t('climate.noRoomTemp')}</small>}
            </div>
            <div>
              <span className="muted">{t('climate.target')}</span>
              <Stepper label={t('climate.target')} value={a.target} min={16} max={30} unit="°" disabled={off || !can(device, 'target_temp')}
                onChange={(value) => send({ type: 'target_temp', value })} />
            </div>
          </div>

          <div className="ctl-row">
            <span className="ctl-label">{t('climate.mode')}</span>
            <Segmented label={t('climate.mode')} value={a.mode as (typeof MODES)[number]} disabled={off}
              options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))} onChange={(value) => send({ type: 'mode', value })} />
          </div>
          <div className="ctl-row">
            <span className="ctl-label">{t('climate.fan')}</span>
            <Segmented label={t('climate.fan')} value={a.fan as (typeof FANS)[number]} disabled={off}
              options={FANS.map((f) => ({ value: f, label: t(`fan.${f}`) }))} onChange={(value) => send({ type: 'fan', value })} />
          </div>
          {can(device, 'swing') && (
            <div className="ctl-row">
              <span className="ctl-label">{t('climate.swing')}</span>
              <Toggle label={t('climate.swing')} checked={a.swing} disabled={off} onChange={(on) => send({ type: 'swing', on })} />
            </div>
          )}
          {can(device, 'schedule') && (
            <div className="ctl-row ctl-wrap">
              <span className="ctl-label">{t('climate.schedule')}</span>
              <div className="schedule">
                <input type="time" aria-label={t('climate.scheduleOn')} value={a.schedule.on} disabled={off}
                  onChange={(e) => e.target.value && send({ type: 'schedule', enabled: a.schedule.enabled, on: e.target.value, off: a.schedule.off })} />
                <span>→</span>
                <input type="time" aria-label={t('climate.scheduleOff')} value={a.schedule.off} disabled={off}
                  onChange={(e) => e.target.value && send({ type: 'schedule', enabled: a.schedule.enabled, on: a.schedule.on, off: e.target.value })} />
                <Toggle label={t('climate.schedule')} checked={a.schedule.enabled} disabled={off}
                  onChange={(enabled) => send({ type: 'schedule', enabled, on: a.schedule.on, off: a.schedule.off })} />
              </div>
            </div>
          )}
          {device.stateAccuracy === 'assumed' && <p className="note">{t('climate.assumedHint')}</p>}
        </>
      )}
    </Card>
  );
}

export function Climate() {
  const { snapshot, stale } = useHome();
  const { t } = useT();
  if (!snapshot) return null;
  return (
    <>
      <PageHeader title={t('nav.climate')} />
      <div className="grid grid-2">
        {ofType(snapshot, 'ac').map((d) => <AcPanel key={d.id} device={d} readOnly={stale} />)}
      </div>
    </>
  );
}
