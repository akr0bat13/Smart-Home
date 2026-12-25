import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronRight, Settings, ShieldAlert, ShieldCheck } from 'lucide-react';
import { ApiError, api, type SecMode, type SecProblem, type SecStatus } from '../shared/api/client';
import { sirenState, useSecurity } from '../entities/security/useSecurity';
import { fmtStamp } from '../shared/lib/format';
import { useT } from '../shared/i18n';
import { BottomSheet, Segmented } from '../shared/ui';

const secsLeft = (iso: string | null, serverTime: string, since: number) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - Date.parse(serverTime)) / 1000 - (Date.now() - since) / 1000)) : 0);

/** Counts down to `iso` using the server's clock, not the phone's. */
function useCountdown(iso: string | null, status: SecStatus) {
  const [since] = useState(() => Date.now());
  const [, tick] = useState(0);
  useEffect(() => { if (!iso) return; const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, [iso]);
  return secsLeft(iso, status.serverTime, since);
}

/** The three-way switch with the pre-arming check. Used on Home (compact) and on the Security page. */
export function ModeSwitch({ status }: { status: SecStatus }) {
  const { t } = useT();
  const { perms } = useSecurity();
  const qc = useQueryClient();
  const [pf, setPf] = useState<{ mode: SecMode; problems: SecProblem[]; agentDown: boolean } | null>(null);
  const [err, setErr] = useState(false);
  const change = useMutation({
    mutationFn: ({ mode, force, exclude }: { mode: SecMode; force?: boolean; exclude?: string[] }) => api.securityMode(mode, { force, exclude }),
    onSuccess: (s) => { setPf(null); setErr(false); qc.setQueryData(['security'], s); void qc.invalidateQueries({ queryKey: ['security-events'] }); },
    onError: (e, v) => {
      if (e instanceof ApiError && e.status === 409 && e.code === 'preflight') { const d = e.data as { problems: SecProblem[]; agentDown: boolean }; setPf({ mode: v.mode, ...d }); } else setErr(true);
    },
  });
  const allowed = (m: SecMode) => (m === 'home' ? perms.includes('security.disarm') : perms.includes('security.arm') && (status.mode === 'home' || perms.includes('security.disarm')));
  return (
    <>
      <Segmented<SecMode> label={t('sm.title')} value={status.mode} disabled={change.isPending}
        options={(['home', 'away', 'night'] as const).map((m) => ({ value: m, label: t(`sm.${m}`), disabled: !allowed(m) && status.mode !== m }))}
        onChange={(mode) => { if (mode !== status.mode) change.mutate({ mode }); }} />
      {err && <p className="sec-warn">{t('sm.err')}</p>}
      {pf && (
        <BottomSheet title={t('pf.title')} onClose={() => setPf(null)}>
          <ul className="list">
            {pf.problems.map((p) => <li key={p.id} className="list-row pf-row"><strong>{p.name}</strong><span className="muted">{t(`pf.${p.reason}`)}</span></li>)}
            {pf.agentDown && <li className="list-row"><span>{t('pf.agent')}</span></li>}
          </ul>
          {pf.problems.some((p) => p.reason === 'open') && <p className="muted">{t('pf.excludeHint')}</p>}
          <div className="pf-actions">
            <button type="button" className="btn btn-lg" onClick={() => setPf(null)}>{t('pf.cancel')}</button>
            {pf.problems.some((p) => p.reason === 'open') && <button type="button" className="btn btn-primary btn-lg" disabled={change.isPending} onClick={() => change.mutate({ mode: pf.mode, exclude: pf.problems.filter((p) => p.reason === 'open').map((p) => p.id) })}>{t('pf.exclude')}</button>}
            <button type="button" className="btn btn-lg" disabled={change.isPending} onClick={() => change.mutate({ mode: pf.mode })}>{t('pf.retry')}</button>
            <button type="button" className="btn btn-stop btn-lg" disabled={change.isPending} onClick={() => change.mutate({ mode: pf.mode, force: true })}>{t('pf.force')}</button>
          </div>
        </BottomSheet>
      )}
    </>
  );
}

/** Honest one-line status: never "armed" while the agent is down or sensors are missing. */
export function StatusLine({ status }: { status: SecStatus }) {
  const { t } = useT();
  const arm = useCountdown(status.armedAt, status), entry = useCountdown(status.entryUntil, status);
  const text = status.state === 'arming' ? `${t('ss.arming')} · ${t('sm.countdown', { s: arm })}` : status.state === 'entry_delay' ? `${t('ss.entry_delay')} · ${t('sm.entryLeft', { s: entry })}` : t(`ss.${status.state}`);
  const bad = status.state === 'alarm', warn = status.state === 'limited' || status.state === 'agent_down';
  return <p className={bad ? 'sec-warn' : warn ? 'sec-warn' : 'muted'} role={bad ? 'alert' : undefined}>{text}</p>;
}

/** Compact card for Home. */
export function SecurityModeCard() {
  const { t } = useT();
  const { status, perms } = useSecurity();
  if (!status) return null;
  return (
    <section className="card sec-mode" aria-label={t('sm.title')}>
      <div className="sec-mode-head">{status.state === 'alarm' ? <ShieldAlert size={26} aria-hidden /> : <ShieldCheck size={26} aria-hidden />}
        <span><strong>{t('sm.title')}</strong><StatusLine status={status} /></span></div>
      <ModeSwitch status={status} />
      {perms.includes('security.view') && <Link to="/security/settings" className="btn btn-ghost en-link"><Settings size={18} aria-hidden />{t('sm.settings')}<ChevronRight size={18} aria-hidden /></Link>}
    </section>
  );
}

/** Top of the Security page: mode, honest state, watched sensors, active alarm with its two stops, link to the rules. */
export function SecurityStatusCard({ sirenId, sirenActive }: { sirenId: string | null; sirenActive: boolean }) {
  const { t, lang } = useT();
  const { status, perms } = useSecurity();
  const qc = useQueryClient();
  const clear = useMutation({ mutationFn: api.securityAlarmStop, onSuccess: (s) => { qc.setQueryData(['security'], s); void qc.invalidateQueries({ queryKey: ['security-events'] }); } });
  const stop = useMutation({ mutationFn: () => api.liveCommand(sirenId!, { type: 'siren_power', on: false }), onSettled: () => void qc.invalidateQueries({ queryKey: ['snapshot'] }) });
  if (!status) return null;
  return (
    <section className={`card sec-head-card ${status.state === 'alarm' ? 'sec-alarm' : ''}`} aria-label={t('sm.title')}>
      <div className="sec-mode-head">{status.state === 'alarm' ? <ShieldAlert size={26} aria-hidden /> : <ShieldCheck size={26} aria-hidden />}
        <span><strong>{t(`sm.${status.mode}`)}</strong><StatusLine status={status} /></span></div>
      {status.mode !== 'home' && <p className="muted">{t('sm.counts', { n: status.controlledCount - status.excludedCount, m: status.excludedCount, k: status.unavailableCount })}</p>}
      {status.excluded.length > 0 && <p className="muted">{t('sm.excluded', { list: status.excluded.map((x) => x.name).join(', ') })}</p>}
      {status.alarm && (
        <div className="stack" role="alert">
          <p className="sec-warn">{t(`ev.alarm.${status.alarm.deviceKind}`, { mode: t(`sm.${status.alarm.mode}`), device: status.alarm.device ?? '' })}</p>
          <p className="muted">{fmtStamp(status.alarm.at, lang, status.serverTime)} · {sirenState(status.alarm.siren, t) ?? ''}</p>
        </div>)}
      <ModeSwitch status={status} />
      <div className="sheet-actions">
        {sirenId && perms.includes('siren.control') && <button type="button" className={`btn btn-lg ${sirenActive ? 'btn-stop' : ''}`} disabled={stop.isPending} onClick={() => stop.mutate()}>{t('sm.stopSiren')}</button>}
        {status.alarm && perms.includes('security.disarm') && <button type="button" className="btn btn-lg" disabled={clear.isPending} onClick={() => clear.mutate()}>{t('sm.stopAlarm')}</button>}
      </div>
      <Link to="/security/settings" className="btn btn-ghost en-link"><Settings size={18} aria-hidden />{t('sm.settings')}<ChevronRight size={18} aria-hidden /></Link>
    </section>
  );
}
