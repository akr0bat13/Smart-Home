import { useState } from 'react';
import type { Device } from '@smart-home/shared';
import { type IrrigationState, isConnected, stateOf } from '../entities/device/model';
import { ApiError, api } from '../shared/api/client';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { BottomSheet, NumberField, isValidInt } from '../shared/ui';

/** Manual watering, shared by Home, Rooms and Garden. Opening it never sends a command; the server keeps every safety check. */
export function WaterSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t } = useT();
  const { snapshot } = useHome();
  const demoSend = useDeviceCommand(device);
  const maxMin = snapshot?.irrigationMaxMin ?? 60;
  const [value, setValue] = useState(String(Math.min(10, maxMin)));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const zones = stateOf<IrrigationState>(device).zones;
  const open = zones.some((z) => z.open === true || z.remainingSec > 0);
  const known = device.isDemo || zones.every((z) => z.open !== null && z.open !== undefined);
  const perms = snapshot?.access.permissions ?? [];
  const enabled = snapshot?.liveCommands ?? [];
  const canStart = perms.includes('irrigation.start') && (device.isDemo || enabled.includes('irrigation.start'));
  const online = isConnected(device) && !device.stale;
  const valid = isValidInt(value, 1, maxMin);
  const blocked = !canStart ? t(perms.includes('irrigation.start') ? 'garden.startOff' : 'water.noStart') : !online || !known ? t('water.offline') : open ? t('home.waterRunning') : null;
  const start = async () => {
    setBusy(true); setMsg(t('water.pending'));
    try {
      if (device.isDemo) demoSend({ type: 'zone_run', zoneId: zones[0]!.id, minutes: Number(value) });
      else await api.liveCommand(device.id, { type: 'irrigation_start', minutes: Number(value) });
      setMsg(t('water.sent'));
    } catch (e) { setMsg(t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : 'water.fail')); } finally { setBusy(false); }
  };
  return (
    <BottomSheet title={t('water.title')} onClose={onClose}>
      <p className="muted">{t('water.valve')}: {!known ? t('home.unknown') : open ? t('home.valveOpen') : t('home.valveClosed')}</p>
      <div className="field"><span>{t('water.duration')}</span>
        <NumberField label={t('water.duration')} value={value} min={1} max={maxMin} unit={t('unit.min')} disabled={busy} onChange={setValue} />
        <span className="field-hint" data-invalid={value !== '' && !valid}>{t('garden.customRange')} 1–{maxMin} {t('unit.min')}</span></div>
      {!blocked && <p className="field-hint">{t('water.timerNote')}</p>}
      {blocked && <p className="note">{blocked}</p>}
      {msg && <p className="field-hint" role="status">{msg}</p>}
      <div className="sheet-actions">
        <button type="button" className="btn btn-quiet btn-lg" onClick={onClose}>{t('water.cancel')}</button>
        <button type="button" className="btn btn-primary btn-lg" disabled={!!blocked || !valid || busy} onClick={() => void start()}>{t('water.confirm')}{valid ? ` · ${value} ${t('unit.min')}` : ''}</button>
      </div>
    </BottomSheet>
  );
}
