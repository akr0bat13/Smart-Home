import { useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { type Device, type WasherReason, washerRules } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { statusKey } from '../entities/device/model';
import { useT } from '../shared/i18n';
import { hoursMin } from '../shared/lib/format';
import { programHint, programLabel } from '../entities/device/washerPrograms';
import { Card, NumberField, Pill, Toggle, isValidInt } from '../shared/ui';

type Can = { program: string[] | null; temperature: string[] | null; spin: string[] | null; drying: string[] | null; delayRange: [number, number] | null; delayMin: number | null; start: boolean; pause: boolean; stop: boolean };
type S = { statusRaw?: string | null; runStatus?: string | null; door?: string | null; fault?: string | null; remainingMin?: number | null; program?: string | null; temperature?: string | null; spin?: string | null; dryLevel?: string | null; can?: Can };

const DELAYS = [60, 120, 180, 360];

/** One compact washer card. Which controls exist and which are enabled comes from washerRules (the same rules the backend enforces). */
/** Display label only (the command keeps the raw value). Only "none" for drying is known; every other value is shown as the device reports it. */
const DRY: Record<string, string> = { 'wear immediately': 'Сразу надеть', store: 'Для хранения' };
export const dryingLabel = (t: (k: string) => string, v: string | null | undefined) => (v?.toLowerCase() === 'none' ? t('washer.dryNone') : v ? DRY[v.trim().toLowerCase()] ?? v : v);

export function WasherPanel({ d, enabled, allowed, send, note, updated, bare }: {
  d: Device; enabled: (cap: string) => boolean; allowed: (perm: string) => boolean; send: (d: Device, cmd: object) => Promise<string | null | void>; note?: string; updated: string; bare?: boolean;
}) {
  const { t, lang } = useT();
  const s = d.state as S;
  const dead = !!d.stale || d.availability !== 'online';
  const can = s.can;
  const R = washerRules({ ...s, can: can ?? null }, !dead, enabled, allowed);
  const [delayOn, setDelayOn] = useState(false);
  const [otherDelay, setOtherDelay] = useState(false);
  const [custom, setCustom] = useState('');
  const why = (r: { ok: boolean; reason?: WasherReason }) => (r.ok || !r.reason ? null : t(`wl.why.${r.reason}`));
  const phaseTone = R.phase === 'running' ? 'good' : R.phase === 'error' ? 'warn' : R.phase === 'offline' || R.phase === 'off' ? 'off' : 'neutral';
  const sel = (param: 'program' | 'temperature' | 'spin' | 'drying', label: string, options: string[] | null | undefined, current?: string | null, unit = '') => options && (
    <label className="field"><span className="muted">{label}</span>
      <select value={current ?? ''} disabled={!R.settings.ok} onChange={(e) => void send(d, { type: 'washer_set', param, value: e.target.value })}>
        {current == null && <option value="" disabled>—</option>}{options.map((o) => <option key={o} value={o}>{param === 'drying' ? dryingLabel(t, o) : param === 'program' ? programLabel(o) : o}{unit && o !== '0' ? unit : ''}</option>)}</select></label>);
  const delayMin = can?.delayMin ?? 0;
  const delayShown = delayOn; // never switched on by the app: only by the owner, in this session
  const saved = !delayOn && delayMin > 0; // the machine reports a stored delay the owner did not ask for
  // An immediate start with a delay stored on the machine would be delayed: reset it first and start only after the machine confirmed the reset.
  const start = async () => {
    if (!delayShown && delayMin > 0) { if (await send(d, { type: 'washer_delay', minutes: 0 })) return; }
    await send(d, { type: 'washer_action', action: 'start' });
  };
  const blockers = [R.settings, R.delay, R.start].map(why).filter((x): x is string => !!x);
  const firstWhy = R.phase === 'off' ? t('wl.offHelp') : blockers[0];
  const header = (
    <>
      <div className="ac-head">
        <div className="device-icon"><DeviceIcon type={d.deviceType} /></div>
        <div className="ac-title"><h2>{d.name}</h2><p className="muted">{d.model}</p></div>
        <Pill tone={dead ? 'off' : 'good'}>{t(d.availability === 'online' ? 'st.online' : 'st.offline')}</Pill>
      </div>
      <div className="ac-readout">
        <div><span className="muted">{t('wl.state')}</span><strong><Pill tone={phaseTone}>{R.phase === 'error' ? s.fault : t(`wl.phase.${R.phase}`)}</Pill></strong></div>
        {(R.phase === 'running' || R.phase === 'paused' || R.phase === 'delayed') && <>
          <div><span className="muted">{t('live.stage')}</span><strong>{t(statusKey(s.runStatus))}</strong></div>
          <div><span className="muted">{t('live.washerLeft')}</span><strong>{s.remainingMin != null ? hoursMin(Number(s.remainingMin), lang) : '—'}</strong></div>
        </>}
      </div>

    </>
  );
  const body = (
    <>
      {R.settings.show && (
        <div className="stack">
          {sel('program', t('live.program'), can?.program, s.program)}
          {programHint(s.program) && <p className="muted">{programHint(s.program)}</p>}
          <div className="grid grid-2">
            {sel('temperature', t('live.temp'), can?.temperature, s.temperature, ' °C')}
            {sel('spin', t('live.spin'), can?.spin, s.spin)}
          </div>
          {sel('drying', t('washer.drying'), can?.drying, s.dryLevel)}
        </div>
      )}

      {R.delay.show && (
        <div className="stack">
          <div className="ctl-row"><span className="ctl-label">{t('wl.delay')}</span>
            <Toggle label={t('wl.delay')} checked={delayShown} disabled={!R.delay.ok}
              onChange={(on) => { setDelayOn(on); if (!on && delayMin > 0) void send(d, { type: 'washer_delay', minutes: 0 }); }} /></div>
          {saved && <p className="note">{t('wl.delaySaved', { t: hoursMin(delayMin, lang) })}</p>}
          {!delayShown && !saved && <p className="muted">{t('wl.noDelay')}</p>}
          {delayShown && can?.delayRange && (
            <>
              <div className="chips" role="radiogroup" aria-label={t('wl.delay')}>
                {DELAYS.filter((m) => m <= can.delayRange![1]).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={!otherDelay && delayMin === m} className="chip" disabled={!R.delay.ok}
                    onClick={() => { setOtherDelay(false); void send(d, { type: 'washer_delay', minutes: m }); }}>{m / 60} {t('unit.h')}</button>
                ))}
                <button type="button" role="radio" aria-checked={otherDelay || (delayMin > 0 && !DELAYS.includes(delayMin))} className="chip" disabled={!R.delay.ok}
                  onClick={() => { setOtherDelay(true); setCustom(delayMin ? String(delayMin) : ''); }}>{t('garden.other')}</button>
              </div>
              {(otherDelay || (delayMin > 0 && !DELAYS.includes(delayMin))) && (
                <div className="stack">
                  <NumberField label={t('wl.delayMin')} value={custom || String(delayMin || '')} min={Math.max(1, can.delayRange[0])} max={can.delayRange[1]} step={15} unit={t('unit.min')} onChange={setCustom} disabled={!R.delay.ok} />
                  <span className="field-hint" data-invalid={custom !== '' && !isValidInt(custom, Math.max(1, can.delayRange[0]), can.delayRange[1])}>{t('garden.customRange')} {Math.max(1, can.delayRange[0])}–{can.delayRange[1]} {t('unit.min')}</span>
                  <button type="button" className="btn btn-quiet" disabled={!R.delay.ok || !isValidInt(custom, Math.max(1, can.delayRange[0]), can.delayRange[1])}
                    onClick={() => void send(d, { type: 'washer_delay', minutes: Number(custom) })}>{t('wl.apply')}</button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="ctl-row">
        {R.start.show && (R.phase === 'standby' || R.phase === 'off' || R.phase === 'done' || R.phase === 'unknown' || R.phase === 'error' || R.phase === 'offline') &&
          <button type="button" className="btn btn-lg" disabled={!R.start.ok || (delayShown && delayMin === 0)} onClick={() => void start()}><Play size={16} />{t(delayShown && delayMin > 0 ? 'wl.startDelayed' : 'wl.start')}</button>}
        {R.pause.show && R.phase === 'running' && <button type="button" className="btn btn-quiet" disabled={!R.pause.ok} onClick={() => void send(d, { type: 'washer_action', action: 'pause' })}><Pause size={16} />{t('wl.pause')}</button>}
        {R.stop.show && (R.phase === 'running' || R.phase === 'paused' || R.phase === 'delayed') && <button type="button" className="btn btn-quiet" disabled={!R.stop.ok} onClick={() => void send(d, { type: 'washer_action', action: 'stop' })}><Square size={16} />{t(R.phase === 'delayed' ? 'wl.cancelDelay' : 'wl.stop')}</button>}
      </div>
      {firstWhy && <p className="note">{firstWhy}</p>}
      {note && <p className="note">{note}</p>}
      {!bare && <p className="muted">{t('washer.door')}: {t(statusKey(s.door))} · {t('live.fault')}: {s.fault === 'No Faults' || !s.fault ? t('st.noFaults') : s.fault} · {t('live.updated')}: {updated}</p>}
    </>
  );
  return bare ? <div className="stack">{body}</div> : <Card>{header}{body}</Card>;
}
