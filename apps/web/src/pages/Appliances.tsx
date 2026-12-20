import { useState } from 'react';
import { Play, Square } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type FridgeState, type WasherState, ofType, stateOf, statusKey } from '../entities/device/model';
import { useDeviceCommand, useHome } from '../shared/api/home';
import { api, ApiError } from '../shared/api/client';
import { useT } from '../shared/i18n';
import { WasherPanel } from '../widgets/WasherPanel';
import { hoursMin } from '../shared/lib/format';
import { Card, PageHeader, Pill, Progress, Segmented, Stepper } from '../shared/ui';

const PROGRAMS = ['cotton', 'quick', 'wash_dry'] as const;
const FRIDGE_MODES = ['normal', 'eco', 'vacation'] as const;

type Live = Record<string, string | number | null | [number, number] | string[]>;
const Row = ({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) => (
  <div><span className="muted">{label}</span><strong>{value}</strong>{note && <span className="muted">{note}</span>}</div>);

/** Real devices: same card layout as the demo, values only from the gateway. Controls appear only for commands the owner enabled on the server. */
function LiveAppliances({ devices }: { devices: (Device | undefined)[] }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const perms = snapshot?.access.permissions ?? [];
  const on = (cap: string) => perms.includes(cap as never) && (snapshot?.liveCommands ?? []).includes(cap);
  const fridgeOn = on('fridge.temperature');
  const label = (v: unknown) => (v == null ? t('st.unknown') : statusKey(v) === 'st.unknown' ? <>{t('st.unknown')}<small className="muted"> ({t('st.code')}: {String(v)})</small></> : t(statusKey(v)));
  // Faults carry the manufacturer's own text (with the error code); only "No faults" is translated.
  const fault = (v: unknown) => (v == null ? t('st.unknown') : v === 'No Faults' ? t('st.noFaults') : String(v));
  const raw = (v: unknown, unit = '') => (v == null ? '—' : `${v}${unit}`);
  const send = async (d: Device, cmd: object) => {
    setNote({ id: d.id, text: t('live.pending') });
    try { await api.liveCommand(d.id, cmd); setNote({ id: d.id, text: t('live.confirmed') }); }
    catch (e) { setNote({ id: d.id, text: t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : 'live.failed') }); }
  };
  const at = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '—');
  return (
    <>
      <PageHeader title={t('nav.appliances')} />
      <div className="grid grid-2">
        {devices.filter((d): d is Device => !!d).map((d) => {
          const s = d.state as Live;
          const dead = !!d.stale || d.availability !== 'online';
          const target = (zone: 'fridge' | 'freezer') => {
            const v = s[`${zone}Target`] as number | null, r = s[`${zone}TargetRange`] as [number, number] | null;
            if (v == null) return <Row label={`${t(`fridge.${zone}`)} · ${t('live.target')}`} value="—" note={t('live.noTarget')} />;
            return fridgeOn && r && !dead
              ? <div><span className="muted">{t(`fridge.${zone}`)} · {t('live.target')}</span>
                  <Stepper label={t(`fridge.${zone}`)} value={v} min={r[0]} max={r[1]} unit="°" onChange={(value) => void send(d, { type: 'fridge_target', zone, value })} /></div>
              : <Row label={`${t(`fridge.${zone}`)} · ${t('live.target')}`} value={`${v} °C`} />;
          };
          if (d.deviceType === 'washer') return <WasherPanel key={d.id} d={d} enabled={(c) => (snapshot?.liveCommands ?? []).includes(c)} allowed={(p) => perms.includes(p as never)} send={send} note={note?.id === d.id ? note.text : undefined} updated={at(d.lastSeen)} />;
          return (
            <Card key={d.id}>
              <div className="ac-head">
                <div className="device-icon"><DeviceIcon type={d.deviceType} /></div>
                <div className="ac-title"><h2>{d.name}</h2><p className="muted">{d.model}</p></div>
                <Pill tone={dead ? 'off' : 'good'}>{t(d.availability === 'online' ? 'st.online' : 'st.offline')}</Pill>
              </div>
              {d.stale && <p className="note">{t('live.stale')}: {at(d.syncedAt)}</p>}
              <div className="ac-readout">
                {d.deviceType === 'fridge' ? <>
                  <Row label={`${t('fridge.fridge')} · ${t('live.measured')}`} value={raw(s.fridgeTemp, ' °C')} />
                  {target('fridge')}
                  <Row label={`${t('fridge.freezer')} · ${t('live.measured')}`} value={raw(s.freezerTemp, ' °C')} />
                  {target('freezer')}
                  {on('fridge.mode') && Array.isArray(s.modeOptions) && !dead
                    ? <div><span className="muted">{t('live.mode')}</span>
                        <Segmented label={t('live.mode')} value={String(s.mode ?? '')} onChange={(value) => void send(d, { type: 'fridge_mode', value })} options={(s.modeOptions as string[]).map((m) => ({ value: m, label: m }))} /></div>
                    : <Row label={t('live.mode')} value={label(s.mode)} />}
                  <Row label={t('st.fridgeDoor')} value={t('st.unknown')} note={s.doorStatusRaw != null ? `${t('st.code')}: ${s.doorStatusRaw}` : undefined} />
                  <Row label={t('live.fault')} value={s.fault === '0' ? t('st.noFaults') : label(s.fault)} />
                </> : <>
                  <Row label={t('live.washerStatus')} value={label(s.statusRaw)} />
                  <Row label={t('live.stage')} value={label(s.runStatus)} />
                  <Row label={t('washer.door')} value={label(s.door)} />
                  <Row label={t('live.washerLeft')} value={s.remainingMin != null ? hoursMin(Number(s.remainingMin), lang) : '—'} />
                  <Row label={t('live.program')} value={raw(s.program)} />
                  <Row label={t('live.temp')} value={s.temperature != null ? `${s.temperature} °C` : '—'} />
                  <Row label={t('live.spin')} value={s.spin != null ? `${s.spin} ${t('live.rpm')}` : '—'} />
                  <Row label={t('live.fault')} value={fault(s.fault)} />
                </>}
              </div>
              {note?.id === d.id && <p className="note">{note.text}</p>}
              {d.deviceType === 'fridge' && !fridgeOn && <p className="muted">{t('live.off')}</p>}
              <p className="muted">{t('live.updated')}: {at(d.lastSeen)}</p>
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
