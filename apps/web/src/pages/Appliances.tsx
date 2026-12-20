import { useState } from 'react';
import { Play, Square } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type FridgeState, type WasherState, ofType, stateOf, statusKey } from '../entities/device/model';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { hoursMin } from '../shared/lib/format';
import { Card, PageHeader, Pill, Progress, Segmented, Stepper } from '../shared/ui';

const PROGRAMS = ['cotton', 'quick', 'wash_dry'] as const;
const FRIDGE_MODES = ['normal', 'eco', 'vacation'] as const;

type Live = Record<string, string | number | null>;
const Row = ({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) => (
  <div><span className="muted">{label}</span><strong>{value}</strong>{note && <span className="muted">{note}</span>}</div>);

/** Real devices: same card layout as the demo, values only from the gateway, controls absent until a command is confirmed supported. */
function LiveAppliances({ devices }: { devices: (Device | undefined)[] }) {
  const { t, lang } = useT();
  const raw = (v: unknown) => (v == null ? null : String(v));
  const status = (v: unknown) => (v == null ? t('st.unknown') : <>{t(statusKey(v))}{statusKey(v) === 'st.unknown' && <small className="muted"> ({t('st.code')}: {raw(v)})</small>}</>);
  return (
    <>
      <PageHeader title={t('nav.appliances')} />
      <div className="grid grid-2">
        {devices.filter((d): d is Device => !!d).map((d) => {
          const s = d.state as Live;
          const at = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—');
          return (
            <Card key={d.id}>
              <div className="ac-head">
                <div className="device-icon"><DeviceIcon type={d.deviceType} /></div>
                <div className="ac-title"><h2>{d.name}</h2><p className="muted">{d.model}</p></div>
                <Pill tone={d.stale || d.availability !== 'online' ? 'off' : 'good'}>{t(d.availability === 'online' ? 'st.online' : 'st.offline')}</Pill>
              </div>
              {d.stale && <p className="note">{t('live.stale')}: {at(d.syncedAt)}</p>}
              <div className="ac-readout">
                {d.deviceType === 'fridge' ? <>
                  <Row label={`${t('fridge.fridge')} · ${t('live.measured')}`} value={s.fridgeTemp != null ? `${s.fridgeTemp} °C` : '—'} />
                  <Row label={`${t('fridge.freezer')} · ${t('live.measured')}`} value={s.freezerTemp != null ? `${s.freezerTemp} °C` : '—'} />
                  <Row label={t('st.fridgeDoor')} value={t('st.unknown')} note={s.doorStatusRaw != null ? `${t('st.code')}: ${s.doorStatusRaw}` : undefined} />
                </> : <>
                  <Row label={t('live.washerStatus')} value={status(s.status)} />
                  <Row label={t('washer.door')} value={status(s.door)} />
                  <Row label={t('live.washerLeft')} value={s.remainingMin != null ? hoursMin(Number(s.remainingMin), lang) : '—'} />
                  <Row label={t('live.fault')} value={status(s.fault)} />
                </>}
              </div>
              {d.deviceType === 'fridge' && <p className="note">{t('live.noTarget')}</p>}
              <p className="muted">{t('live.updated')}: {at(d.lastSeen)} · {t('live.readOnly')}</p>
            </Card>
          );
        })}
      </div>
    </>
  );
}

export function Appliances() {
  const { snapshot, stale } = useHome();
  const { t, lang } = useT();
  const [program, setProgram] = useState<(typeof PROGRAMS)[number]>('cotton');
  const fridge = snapshot && ofType(snapshot, 'fridge')[0];
  const washer = snapshot && ofType(snapshot, 'washer')[0];
  const sendFridge = useDeviceCommand(fridge ?? ({} as never));
  const sendWasher = useDeviceCommand(washer ?? ({} as never));
  if (!snapshot) return null;
  if (snapshot.appMode === 'live') return <LiveAppliances devices={[fridge, washer]} />;
  if (!fridge || !washer) return null;
  const f = stateOf<FridgeState>(fridge);
  const w = stateOf<WasherState>(washer);

  return (
    <>
      <PageHeader title={t('nav.appliances')} />
      <div className="grid grid-2">
        <Card>
          <div className="ac-head">
            <div className="device-icon"><DeviceIcon type="fridge" /></div>
            <div className="ac-title"><h2>{t(fridge.name)}</h2><p className="muted">{fridge.model}</p></div>
            <Pill tone={f.doorOpen ? 'warn' : 'good'}>{f.doorOpen ? t('security.open') : t('security.closed')}</Pill>
          </div>
          <div className="ac-readout">
            <div><span className="muted">{t('fridge.fridge')}</span>
              <Stepper label={t('fridge.fridge')} value={f.fridgeTemp} min={1} max={8} unit="°" disabled={stale}
                onChange={(v) => sendFridge({ type: 'fridge_temp', fridge: v, freezer: f.freezerTemp })} /></div>
            <div><span className="muted">{t('fridge.freezer')}</span>
              <Stepper label={t('fridge.freezer')} value={f.freezerTemp} min={-24} max={-14} unit="°" disabled={stale}
                onChange={(v) => sendFridge({ type: 'fridge_temp', fridge: f.fridgeTemp, freezer: v })} /></div>
          </div>
          <div className="ctl-row">
            <span className="ctl-label">{t('climate.mode')}</span>
            <Segmented label={t('climate.mode')} value={f.mode as (typeof FRIDGE_MODES)[number]} disabled={stale}
              options={FRIDGE_MODES.map((m) => ({ value: m, label: t(`fridge.mode.${m}`) }))} onChange={(value) => sendFridge({ type: 'fridge_mode', value })} />
          </div>
        </Card>

        <Card>
          <div className="ac-head">
            <div className="device-icon"><DeviceIcon type="washer" /></div>
            <div className="ac-title"><h2>{t(washer.name)}</h2><p className="muted">{washer.model}</p></div>
            <Pill tone={w.status === 'running' ? 'good' : w.status === 'done' ? 'warn' : 'neutral'}>
              {w.status === 'running' ? t(`stage.${w.stage}`) : w.status === 'done' ? t('washer.done') : t('state.idle')}
            </Pill>
          </div>
          {w.status === 'running' ? (
            <>
              <div className="ac-readout">
                <div><span className="muted">{t('washer.program')}</span><strong>{t(`program.${w.program}`)}</strong></div>
                <div><span className="muted">{t('washer.remaining')}</span><strong className="big">{hoursMin(w.remainingMin, lang)}</strong></div>
              </div>
              <Progress value={w.progress} label={t('washer.progress')} />
              <button type="button" className="btn btn-quiet mt" disabled={stale} onClick={() => sendWasher({ type: 'washer_stop' })}><Square size={16} />{t('washer.stop')}</button>
            </>
          ) : (
            <>
              <div className="ctl-row ctl-wrap">
                <span className="ctl-label">{t('washer.program')}</span>
                <Segmented label={t('washer.program')} value={program} onChange={setProgram}
                  options={PROGRAMS.map((p) => ({ value: p, label: t(`program.${p}`) }))} />
              </div>
              <button type="button" className="btn" disabled={stale} onClick={() => sendWasher({ type: 'washer_start', program })}><Play size={16} />{t('washer.start')}</button>
              <p className="note">{t('washer.demoNote')}</p>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
