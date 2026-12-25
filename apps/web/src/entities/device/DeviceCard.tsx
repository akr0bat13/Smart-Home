import { Link } from 'react-router-dom';
import { ChevronRight, Star } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { useDeviceCommand } from '../../shared/api/home';
import { useLightSwitch } from './useLightSwitch';
import { useT } from '../../shared/i18n';
import { fmtNum, hoursMin, mmss } from '../../shared/lib/format';
import { Pill, Progress, Toggle } from '../../shared/ui';
import { type AcState, type FridgeState, type IrrigationState, type WasherState, isConnected, statusKey, stateOf } from './model';
import { DeviceIcon } from './DeviceIcon';
import { kindOf, openKey } from './sensorKind';

/** Compact card used in rooms and favorites; full controls live on the section pages. */
export function DeviceCard({ device, starred, onStar, hideTitle, onOpen }: { device: Device; starred?: boolean; onStar?: () => void; hideTitle?: boolean; onOpen?: () => void }) {
  const { t, lang } = useT();
  const send = useDeviceCommand(device);
  const light = useLightSwitch(device);
  const busy = light.busy;
  const connected = isConnected(device);
  const s = device.state;
  let line = '';
  let control: React.ReactNode = null;
  let link: string | null = null;

  switch (device.deviceType) {
    case 'light':
      if (s.readOnly) { // hub-reported channel: shown, never controlled from here
        line = busy ? t('light.working') : connected && device.stateAccuracy === 'confirmed' ? t(s.on ? 'state.on' : 'state.off') : t('st.unknown');
        if (light.can) control = <Toggle label={t(device.name)} checked={Boolean(s.on)} disabled={busy} onChange={() => void light.toggle()} />;
        break;
      }
      line = s.on ? (typeof s.brightness === 'number' ? `${s.brightness}%` : t('state.on')) : t('state.off');
      control = <Toggle label={t(device.name)} checked={Boolean(s.on)} onChange={(on) => send({ type: 'power', on })} />;
      break;
    case 'ac': {
      const a = stateOf<AcState>(device);
      line = !connected ? t('state.notConnected') : a.on ? `${t(`mode.${a.mode}`)} · ${a.target}°` : t('state.off');
      control = connected ? <Toggle label={t(device.name)} checked={a.on} onChange={(on) => send({ type: 'power', on })} /> : null;
      link = '/climate';
      break;
    }
    case 'camera':
      line = connected ? t('state.online') : t('state.notConnected'); // status only: no privacy switch until cameras are approved
      link = '/security';
      break;
    case 'siren': // state only; nothing here can sound it
      line = !connected || device.stateAccuracy !== 'confirmed' ? t('st.unknown') : t(s.active ? 'siren.active' : 'siren.idle');
      link = '/security';
      break;
    case 'door_sensor':
      line = t(openKey(kindOf(device), !!s.open));
      link = '/security';
      break;
    case 'irrigation': {
      const z = stateOf<IrrigationState>(device).zones.find((x) => x.remainingSec > 0);
      line = device.isDemo ? (z ? `${t(z.name)} · ${mmss(z.remainingSec)}` : t('state.idle'))
        : device.stale || !connected ? t('st.unknown') : stateOf<IrrigationState>(device).zones.some((x) => x.open) ? t('garden.valveOpen') : t('garden.valveClosed');
      link = '/garden';
      break;
    }
    case 'fridge': {
      const f = stateOf<FridgeState>(device);
      line = `${f.fridgeTemp ?? '—'}° / ${f.freezerTemp ?? '—'}°`;
      link = '/appliances';
      break;
    }
    case 'washer': {
      const w = stateOf<WasherState>(device);
      const ws = device.state as { runStatus?: string | null; statusRaw?: string | null; remainingMin: number | null };
      if (!device.isDemo) line = !connected ? t('st.unknown') : w.status === 'running' ? `${t(statusKey(ws.runStatus))}${ws.remainingMin ? ` · ${hoursMin(ws.remainingMin, lang)}` : ''}` : t(statusKey(ws.statusRaw));
      else line = w.status === 'running' ? `${t(`stage.${w.stage}`)} · ${hoursMin(w.remainingMin, lang)}` : w.status === 'done' ? t('washer.done') : t('state.idle');
      link = '/appliances';
      break;
    }
  }

  const tapLight = device.deviceType === 'light' && light.can; // the main area of a switchable light toggles it; the arrow opens the details
  return (
    <article className={`device ${connected ? '' : 'device-off'} ${onOpen ? 'device-open' : ''} ${tapLight && light.on ? 'device-lit' : ''}`}
      onClick={onOpen ? (e) => { if (!(e.target as HTMLElement).closest('button,a,input,[role=switch]')) { if (tapLight) void light.toggle(); else onOpen(); } } : undefined}>
      <div className="device-icon"><DeviceIcon type={device.deviceType} device={device} /></div>
      <div className="device-main">
        {!hideTitle && (link && !onOpen ? <Link to={link} className="device-name">{t(device.name)}</Link> : <span className="device-name">{t(device.name)}</span>)}
        <span className="device-line">{line}</span>
        {device.deviceType === 'washer' && (device.state.status === 'running') && device.isDemo && <Progress value={Number(device.state.progress)} label={t(device.name)} />}
        {device.deviceType === 'light' && Boolean(s.on) && typeof s.brightness === 'number' && ( // a slider only for lights that report a brightness; LifeSmart switch channels do not
          <input type="range" min={1} max={100} value={Number(s.brightness)} aria-label={t('light.brightness')}
            onChange={(e) => send({ type: 'brightness', value: Number(e.target.value) })} />
        )}
      </div>
      {device.deviceType === 'ac' && typeof (s as { roomTemp: number | null }).roomTemp === 'number' && connected && (
        <span className="device-temp">{fmtNum(Number((s as { roomTemp: number }).roomTemp))}°</span>
      )}
      {control}
      {onStar && (
        <button type="button" className={`icon-btn ${starred ? 'is-on' : ''}`} aria-pressed={starred} aria-label={t('fav.toggle')} onClick={onStar}>
          <Star size={18} fill={starred ? 'currentColor' : 'none'} />
        </button>
      )}
      {!connected && <Pill tone="off">{t('state.notConnected')}</Pill>}
      {onOpen && <button type="button" className="device-go" aria-label={`${t(device.name)}: ${t('rooms.more')}`} onClick={onOpen}><ChevronRight size={20} aria-hidden /></button>}
    </article>
  );
}
