import { useState } from 'react';
import { ChevronRight, Pencil } from 'lucide-react';
import { type Device, washerRules } from '@smart-home/shared';
import { DeviceIcon } from '../entities/device/DeviceIcon';
import { type WasherState, stateOf, statusKey } from '../entities/device/model';
import { ApiError, api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp, hoursMin } from '../shared/lib/format';
import { useFavorites } from '../shared/lib/prefs';
import { BottomSheet, NumberField, isValidInt } from '../shared/ui';
import { DeviceMetaEditor } from './security';
import { FridgeChart } from './FridgeChart';
import { WasherPanel, dryingLabel } from './WasherPanel';
import { programLabel } from '../entities/device/washerPrograms';

type Live = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' ? v : null);
const range = (v: unknown) => (Array.isArray(v) && v.length === 2 ? (v as [number, number]) : null);

/** Everything the cards show, read from one place; null means "the device did not say", never 0 or the target. */
export function fridgeView(d: Device) {
  const s = d.state as Live;
  if (d.isDemo) return { fridge: num(s.fridgeTemp), freezer: num(s.freezerTemp), fridgeT: null, freezerT: null, fridgeR: null, freezerR: null, mode: null as string | null, modes: null as string[] | null, doorRaw: null as unknown, fault: null as string | null };
  return { fridge: num(s.fridgeTemp), freezer: num(s.freezerTemp), fridgeT: num(s.fridgeTarget), freezerT: num(s.freezerTarget), fridgeR: range(s.fridgeTargetRange), freezerR: range(s.freezerTargetRange),
    mode: typeof s.mode === 'string' ? s.mode : null, modes: Array.isArray(s.modeOptions) ? (s.modeOptions as string[]) : null, doorRaw: s.doorStatusRaw, fault: typeof s.fault === 'string' ? s.fault : null };
}
const isFault = (f: string | null) => f != null && f !== '0' && f !== 'No Faults';
export const deviceDead = (d: Device) => d.availability !== 'online' || Boolean(d.stale);

export function washerView(d: Device) {
  if (d.isDemo) {
    const w = stateOf<WasherState>(d);
    return { phase: (w.status === 'running' ? 'running' : w.status === 'done' ? 'done' : 'standby') as ReturnType<typeof washerRules>['phase'], left: w.status === 'running' ? w.remainingMin : null, stage: w.status === 'running' ? `stage.${w.stage}` : null, fault: null as string | null, s: {} as Live };
  }
  const s = d.state as Live;
  const phase = washerRules({ statusRaw: s.statusRaw as string | null, door: s.door as string | null, fault: s.fault as string | null }, !deviceDead(d)).phase;
  const left = num(s.remainingMin);
  const stage = statusKey(s.runStatus);
  return { phase, left: left && left > 0 ? left : null, stage: stage === 'st.unknown' ? null : stage, fault: typeof s.fault === 'string' ? s.fault : null, s };
}
const active = (phase: string) => phase === 'running' || phase === 'paused' || phase === 'delayed';
/** Problems first, then running processes; otherwise the given order, so cards do not jump around. */
export function sortAppliances(list: Device[]) {
  const rank = (d: Device) => (d.deviceType === 'fridge' ? (isFault(fridgeView(d).fault) ? 0 : 2) : washerView(d).phase === 'error' ? 0 : active(washerView(d).phase) ? 1 : 2);
  return list.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map((x) => x.d);
}

function useRoomName(d: Device) {
  const { snapshot } = useHome();
  const { t } = useT();
  const r = snapshot?.rooms.find((x) => x.id === d.roomId);
  return r ? t(r.name) : t('rooms.none');
}
export function DeviceStatus({ device }: { device: Device }) {
  const { t } = useT();
  const text = device.availability === 'not_connected' ? t('state.notConnected') : device.availability === 'offline' ? t('wl.phase.offline') : device.stale ? t('app.stale') : t('app.online1');
  const tone = device.availability === 'online' && !device.stale ? 'good' : 'warn';
  return <span className="status-line"><span className={`dot dot-${tone}`} aria-hidden />{text}</span>;
}
export function TemperatureDisplay({ label, value, target }: { label: string; value: number | null; target: number | null }) {
  const { t, lang } = useT();
  const f = (n: number) => `${n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°C`;
  return (
    <div className="temp"><span className="temp-label">{label}</span><strong className="temp-val">{value == null ? '—' : f(value)}</strong>
      <span className="muted small">{t('app.set', { n: target ?? '—' })}</span></div>
  );
}
const modeLabel = (t: (k: string) => string, raw: string | null) => (raw == null ? t('st.unknown') : statusKey(raw) === 'st.unknown' ? raw : t(statusKey(raw)));
const faultText = (t: (k: string, p?: Record<string, string | number>) => string, f: string | null) => (f == null ? t('app.noData') : f === '0' || f === 'No Faults' ? t('st.noFaults') : t('app.faultCode', { code: f }));

function CardShell({ device, onOpen, children }: { device: Device; onOpen: () => void; children: React.ReactNode }) {
  const { t } = useT();
  const room = useRoomName(device);
  return (
    <article className={`card appl ${deviceDead(device) ? 'appl-off' : ''}`}>
      <button type="button" className="appl-head" onClick={onOpen} aria-label={`${t(device.name)}: ${t('rooms.more')}`}>
        <span className="g-icon"><DeviceIcon type={device.deviceType} size={30} /></span>
        <span className="device-main"><strong>{t(device.name)}</strong><span className="muted">{room}</span></span>
        <ChevronRight size={20} aria-hidden />
      </button>
      {children}
      <div className="appl-foot"><DeviceStatus device={device} /><button type="button" className="more-btn" onClick={onOpen}>{t('rooms.more')} <ChevronRight size={16} aria-hidden /></button></div>
    </article>
  );
}

export function FridgeCard({ device, onOpen }: { device: Device; onOpen: () => void }) {
  const { t } = useT();
  const v = fridgeView(device);
  return (
    <CardShell device={device} onOpen={onOpen}>
      <div className="temps">
        <TemperatureDisplay label={t('fridge.fridge')} value={v.fridge} target={v.fridgeT} />
        <TemperatureDisplay label={t('fridge.freezer')} value={v.freezer} target={v.freezerT} />
      </div>
      {!device.isDemo && <div className="appl-row"><span className="muted">{t('live.mode')}</span><strong>{modeLabel(t, v.mode)}</strong></div>}
      {isFault(v.fault) && <p className="note">{faultText(t, v.fault)}</p>}
    </CardShell>
  );
}

export function WasherCard({ device, onOpen }: { device: Device; onOpen: () => void }) {
  const { t, lang } = useT();
  const w = washerView(device);
  const on = active(w.phase);
  return (
    <CardShell device={device} onOpen={onOpen}>
      <div className={`appl-state ${on ? 'is-on' : ''}`}>
        <strong>{w.phase === 'error' ? t('wl.phase.error') : w.phase === 'done' ? t('app.washDone') : t(`wl.phase.${w.phase}`)}</strong>
        {on && w.left != null && <span className="appl-left"><strong>{hoursMin(w.left, lang)}</strong><span className="muted"> {t('app.left')}</span></span>}
      </div>
      {on && w.stage && <div className="appl-row"><span className="muted">{t('live.stage')}</span><strong>{t(w.stage)}</strong></div>}
      {w.phase === 'error' && <p className="note">{faultText(t, w.fault)}</p>}
    </CardShell>
  );
}
export const ApplianceCard = ({ device, onOpen }: { device: Device; onOpen: () => void }) => (device.deviceType === 'fridge' ? <FridgeCard device={device} onOpen={onOpen} /> : <WasherCard device={device} onOpen={onOpen} />);

/** Commands go through the one live command path; the server re-checks rights, capabilities, the owner switch and the allowlist. */
function useSend() {
  const { snapshot } = useHome();
  const { t } = useT();
  const perms = snapshot?.access.permissions ?? [];
  const caps = snapshot?.liveCommands ?? [];
  const send = async (d: Device, cmd: object): Promise<string | null> => {
    try { await api.liveCommand(d.id, cmd); return null; }
    catch (e) { return t(e instanceof ApiError && e.status === 504 ? 'live.timeout' : e instanceof ApiError && e.status === 403 ? 'live.off' : e instanceof ApiError && e.status === 409 ? 'washer.refused' : 'live.failed'); }
  };
  return { send, allowed: (p: string) => perms.includes(p as never), enabled: (c: string) => caps.includes(c), on: (c: string) => perms.includes(c as never) && caps.includes(c) };
}

type Draft = { fridge?: string; freezer?: string; mode?: string };
function FridgeBody({ device }: { device: Device }) {
  const { t, lang } = useT();
  const { send, on } = useSend();
  const v = fridgeView(device);
  const dead = deviceDead(device);
  const [dr, setDr] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ text: string; ok: boolean }[] | null>(null);
  const tempOn = on('fridge.temperature') && !dead && !device.isDemo;
  const modeOn = on('fridge.mode') && !dead && !device.isDemo && !!v.modes;
  const zones = [{ z: 'fridge' as const, label: t('fridge.fridge'), now: v.fridge, target: v.fridgeT, r: v.fridgeR }, { z: 'freezer' as const, label: t('fridge.freezer'), now: v.freezer, target: v.freezerT, r: v.freezerR }];
  const changed = zones.filter((x) => dr[x.z] !== undefined && x.r && isValidInt(dr[x.z]!, x.r[0], x.r[1]) && Number(dr[x.z]) !== x.target);
  const modeChanged = dr.mode !== undefined && dr.mode !== v.mode;
  const invalid = zones.some((x) => dr[x.z] !== undefined && x.r && !isValidInt(dr[x.z]!, x.r[0], x.r[1]));
  const apply = async () => {
    setBusy(true); setResults(null);
    const out: { text: string; ok: boolean }[] = [];
    const left: Draft = { ...dr };
    for (const x of changed) { const err = await send(device, { type: 'fridge_target', zone: x.z, value: Number(dr[x.z]) }); out.push({ text: `${x.label}: ${err ?? t('live.confirmed')}`, ok: !err }); if (!err) delete left[x.z]; }
    if (modeChanged) { const err = await send(device, { type: 'fridge_mode', value: dr.mode }); out.push({ text: `${t('live.mode')}: ${err ?? t('live.confirmed')}`, ok: !err }); if (!err) delete left.mode; }
    setResults(out); setDr(left); setBusy(false); // confirmed changes leave the draft, failed ones stay so only they can be retried
  };
  return (
    <div className="stack">
      {device.stale && <p className="note">{t('live.stale')}: {device.syncedAt ? fmtStamp(device.syncedAt, lang, new Date().toISOString()) : '—'}</p>}
      <section className="stack"><h3>{t('app.temperature')}</h3>
        {zones.map((x) => (
          <div key={x.z} className="zone">
            <div><strong>{x.label}</strong><span className="muted small">{t('live.measured')}: {x.now == null ? '—' : `${x.now.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°C`}</span></div>
            {tempOn && x.r && x.target != null
              ? <label className="field"><span className="muted small">{t('app.setLabel')}</span><NumberField label={x.label} value={dr[x.z] ?? String(x.target)} min={x.r[0]} max={x.r[1]} unit="°C" disabled={busy} onChange={(val) => setDr({ ...dr, [x.z]: val })} /></label>
              : <span><span className="muted small">{t('app.setLabel')}</span><strong>{x.target == null ? '—' : `${x.target}°C`}</strong></span>}
          {!device.isDemo && <FridgeChart zone={x.z} />}
          </div>))}
        {!dead && zones.some((x) => x.now != null && x.target != null && x.now - x.target >= 3) && <p className="note" role="status">{t('fridge.above')}</p>}
      </section>
      <div className="zone"><strong>{t('live.mode')}</strong>
        {modeOn
          ? <select aria-label={t('live.mode')} value={dr.mode ?? v.mode ?? ''} disabled={busy} onChange={(e) => setDr({ ...dr, mode: e.target.value })}>{v.modes!.map((m) => <option key={m} value={m}>{modeLabel(t, m)}</option>)}</select>
          : <strong>{modeLabel(t, v.mode)}</strong>}</div>
      <dl className="kv">
        <dt>{t('st.fridgeDoor')}</dt><dd>{t('app.doorUnknown')}</dd>
        <dt>{t('live.fault')}</dt><dd>{faultText(t, v.fault)}</dd>
      </dl>
      {v.doorRaw != null && <details className="about"><summary>{t('climate.about')}</summary><p className="muted small">{t('st.fridgeDoor')}: {t('st.code')} {String(v.doorRaw)}</p></details>}
      {!tempOn && !device.isDemo && !dead && <p className="field-hint">{t(on('fridge.temperature') ? 'app.noControl' : 'live.off')}</p>}
      {(tempOn || modeOn) && (
        <div className="sheet-actions">
          <button type="button" className="btn btn-quiet btn-lg" disabled={busy || (!changed.length && !modeChanged && dr.fridge === undefined && dr.freezer === undefined)} onClick={() => { setDr({}); setResults(null); }}>{t('water.cancel')}</button>
          <button type="button" className="btn btn-primary btn-lg" disabled={busy || invalid || (!changed.length && !modeChanged)} onClick={() => void apply()}>{busy ? t('app.applying') : t('wl.apply')}</button>
        </div>)}
      {busy && <p className="field-hint" role="status">{t('live.pending')}</p>}
      {results && <ul className="plain" role="status">{results.map((r) => <li key={r.text} className={r.ok ? '' : 'st-warn'}>{r.ok ? '✓' : '✕'} {r.text}</li>)}</ul>}
      {results?.some((r) => !r.ok) && <p className="field-hint">{t('app.retryHint')}</p>}
    </div>
  );
}

function WasherBody({ device }: { device: Device }) {
  const { t, lang } = useT();
  const { send, allowed, enabled } = useSend();
  const w = washerView(device);
  const [note, setNote] = useState<string | undefined>();
  const s = w.s;
  const at = device.lastSeen ? fmtStamp(device.lastSeen, lang, new Date().toISOString()) : '—';
  const val = (v: unknown, unit = '') => (v == null || v === '' ? '—' : `${String(v)}${unit}`);
  return (
    <div className="stack">
      {device.stale && <p className="note">{t('live.stale')}</p>}
      <dl className="kv">
        <dt>{t('live.washerStatus')}</dt><dd>{w.phase === 'done' ? t('app.washDone') : t(`wl.phase.${w.phase}`)}</dd>
        {active(w.phase) && w.stage && <><dt>{t('live.stage')}</dt><dd>{t(w.stage)}</dd></>}
        {active(w.phase) && w.left != null && <><dt>{t('live.washerLeft')}</dt><dd>{hoursMin(w.left, lang)}</dd></>}
        {!device.isDemo && <><dt>{t('live.program')}</dt><dd>{val(programLabel(s.program == null ? null : String(s.program)))}</dd>
          <dt>{t('live.temp')}</dt><dd>{val(s.temperature, ' °C')}</dd>
          <dt>{t('live.spin')}</dt><dd>{val(s.spin, ` ${t('live.rpm')}`)}</dd>
          {s.dryLevel != null && <><dt>{t('washer.drying')}</dt><dd>{val(dryingLabel(t, String(s.dryLevel)))}</dd></>}
          <dt>{t('washer.door')}</dt><dd>{s.door == null ? t('st.unknown') : t(statusKey(s.door))}</dd></>}
        <dt>{t('live.fault')}</dt><dd>{faultText(t, w.fault)}</dd>
      </dl>
      {!device.isDemo && <WasherPanel bare d={device} enabled={enabled} allowed={allowed} updated={at} note={note}
        send={async (d, cmd) => { setNote(t('live.pending')); const err = await send(d, cmd); setNote(err ?? t('live.confirmed')); return err; }} />}
      <p className="muted small">{t('live.updated')}: {at} · {[device.manufacturer, device.model].filter(Boolean).join(' ')}</p>
    </div>
  );
}

/** Same body in the Appliances side panel and in the Rooms device panel. */
export function ApplianceSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const { t } = useT();
  const room = useRoomName(device);
  const [favs, setFavs] = useFavorites();
  const star = favs.includes(device.id);
  const { snapshot } = useHome();
  const [editing, setEditing] = useState(false);
  const canEdit = snapshot?.appMode === 'live' && !device.isDemo && snapshot.access.permissions.includes('devices.manage');
  return (
    <BottomSheet title={t(device.name)} side onClose={onClose}>
      <div className="appl-sub"><span className="muted">{room}</span><DeviceStatus device={device} />
        <button type="button" className={`icon-btn ${star ? 'is-on' : ''}`} aria-pressed={star} aria-label={t('fav.toggle')} onClick={() => setFavs(star ? favs.filter((x) => x !== device.id) : [...favs, device.id])}>★</button></div>
      {device.deviceType === 'fridge' ? <FridgeBody device={device} /> : <WasherBody device={device} />}
      {canEdit && <button type="button" className="btn" onClick={() => setEditing(true)}><Pencil size={16} aria-hidden /> {t('sec.edit')}</button>}
      {editing && <DeviceMetaEditor device={device} onClose={() => setEditing(false)} />}
    </BottomSheet>
  );
}
