import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../shared/api/client';
import { useSession } from '../shared/api/session';
import { Play, Square } from 'lucide-react';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type FridgeState, type WasherState, ofType, stateOf } from '../entities/device/model';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { hoursMin } from '../shared/lib/format';
import { Card, PageHeader, Pill, Progress, Segmented, Stepper } from '../shared/ui';

const PROGRAMS = ['cotton', 'quick', 'wash_dry'] as const;
const FRIDGE_MODES = ['normal', 'eco', 'vacation'] as const;

/** Real devices through the gateway. Read-only: no controls, no demo values. */
function LiveAppliances() {
  const { t, lang } = useT();
  const q = useQuery({ queryKey: ['live-appliances'], queryFn: api.liveAppliances, refetchInterval: 30_000, retry: false });
  const at = q.data && new Date(q.data.serverTime).toLocaleTimeString(lang);
  return (
    <>
      <PageHeader title={t('live.title')} />
      {q.isError && <p className="note">{t('live.unavailable')}{q.data ? ` · ${t('live.updated')} ${at}` : ''}</p>}
      <div className="grid grid-2">
        {q.data?.devices.map((d) => {
          const s = d.state as Record<string, string | number | null>;
          const row = (k: string, v: unknown) => <div key={k}><span className="muted">{t(k)}</span><strong>{(v as string | number | null) ?? '—'}</strong></div>;
          return (
            <Card key={d.id}>
              <div className="ac-head">
                <div className="device-icon"><DeviceIcon type={d.deviceType} /></div>
                <div className="ac-title"><h2>{d.name}</h2><p className="muted">{t('live.updated')} {at}</p></div>
                <Pill tone={d.availability === 'online' ? 'good' : 'off'}>{d.availability}</Pill>
              </div>
              <div className="ac-readout">
                {d.deviceType === 'fridge'
                  ? [row('live.fridge', s.fridgeTemp != null ? `${s.fridgeTemp} °C` : null), row('live.freezer', s.freezerTemp != null ? `${s.freezerTemp} °C` : null), row('live.door', s.doorStatusRaw)]
                  : [row('live.washerStatus', s.status), row('live.washerDoor', s.door), row('live.washerLeft', s.remainingMin)]}
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}

export function Appliances() {
  const { user } = useSession();
  const { snapshot, stale } = useHome();
  const { t, lang } = useT();
  const [program, setProgram] = useState<(typeof PROGRAMS)[number]>('cotton');
  const fridge = snapshot && ofType(snapshot, 'fridge')[0];
  const washer = snapshot && ofType(snapshot, 'washer')[0];
  const sendFridge = useDeviceCommand(fridge ?? ({} as never));
  const sendWasher = useDeviceCommand(washer ?? ({} as never));
  if (!snapshot || !fridge || !washer) return null;
  const f = stateOf<FridgeState>(fridge);
  const w = stateOf<WasherState>(washer);

  return (
    <>
      {user && <LiveAppliances />}
      <PageHeader title={user ? `${t('nav.appliances')} · ${t('live.demoTitle')}` : t('nav.appliances')} />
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
