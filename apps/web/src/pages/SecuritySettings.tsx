import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { api, type SecModeCfg, type SecStatus } from '../shared/api/client';
import { useSecurity } from '../entities/security/useSecurity';
import { useT } from '../shared/i18n';
import { NoAccess, PageHeader, ToggleRow } from '../shared/ui';

const DELAYS = [0, 10, 20, 30, 60, 90, 120];

/** One mode's own rules. "Away" and "Night" never share a setting. */
function ModeForm({ mode, cfg, sensors, lim, disabled, onChange }: { mode: 'away' | 'night'; cfg: SecModeCfg; sensors: SecStatus['sensors']; lim: SecStatus['siren']; disabled: boolean; onChange: (c: SecModeCfg) => void }) {
  const { t } = useT();
  const all = cfg.sensors === null;
  const toggle = (id: string) => { const cur = cfg.sensors ?? sensors.map((s) => s.id); onChange({ ...cfg, sensors: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] }); };
  const delay = (key: 'exitDelay' | 'entryDelay', label: string) => (
    <label className="field"><span>{label}</span>
      <select value={cfg[key]} disabled={disabled} onChange={(e) => onChange({ ...cfg, [key]: Number(e.target.value) })}>{DELAYS.map((s) => <option key={s} value={s}>{t('cfg.sec', { n: s })}</option>)}</select></label>
  );
  return (
    <section className="card stack">
      <h2>{t(`sm.${mode}`)}</h2>
      <fieldset className="stack"><legend>{t('cfg.sensors')}</legend>
        {sensors.length === 0 && <p className="muted">{t('cfg.noSensors')}</p>}
        {sensors.map((s) => <label key={s.id} className="pick-row"><input type="checkbox" disabled={disabled} checked={all || cfg.sensors!.includes(s.id)} onChange={() => toggle(s.id)} /><span>{s.name}</span></label>)}
      </fieldset>
      {delay('exitDelay', t('cfg.exit'))}{delay('entryDelay', t('cfg.entry'))}
      <ToggleRow label={t('cfg.notify')} checked={cfg.notify} disabled={disabled} onChange={(v) => onChange({ ...cfg, notify: v })} />
      <ToggleRow label={t('cfg.siren')} hint={t(lim.autoUnlocked ? 'cfg.sirenHint' : 'cfg.sirenLocked')} checked={cfg.sirenAuto} disabled={disabled || !lim.autoUnlocked} onChange={(v) => onChange({ ...cfg, sirenAuto: v })} />
      {cfg.sirenAuto && <label className="field"><span>{t('cfg.seconds')}</span>
        <select value={cfg.sirenSeconds} disabled={disabled} onChange={(e) => onChange({ ...cfg, sirenSeconds: Number(e.target.value) })}>{[5, 10, 15, 30].map((n) => <option key={n} value={n} disabled={n > lim.confirmedS}>{t('cfg.sec', { n })}{n > lim.confirmedS ? ` — ${t('cfg.unconfirmed')}` : ''}</option>)}</select></label>}
    </section>
  );
}

export function SecuritySettings() {
  const { t } = useT();
  const { status, perms } = useSecurity();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<SecStatus['config'] | null>(null);
  useEffect(() => { if (status && !draft) setDraft(status.config); }, [status, draft]);
  const save = useMutation({ mutationFn: (c: SecStatus['config']) => api.securityConfig(c), onSuccess: (s) => { qc.setQueryData(['security'], s); } });
  if (!status || !draft) return perms.includes('security.view') || !status ? <NoAccess title={t('cfg.title')} /> : null;
  const can = perms.includes('security.configure');
  return (
    <div className="stack">
      <Link to="/security" className="back"><ChevronLeft size={18} />{t('nav.security')}</Link>
      <PageHeader title={t('cfg.title')} sub={t('cfg.hint')} />
      <ModeForm mode="away" cfg={draft.away} sensors={status.sensors} lim={status.siren} disabled={!can} onChange={(c) => setDraft({ ...draft, away: c })} />
      <ModeForm mode="night" cfg={draft.night} sensors={status.sensors} lim={status.siren} disabled={!can} onChange={(c) => setDraft({ ...draft, night: c })} />
      {can && <button type="button" className="btn btn-primary btn-lg" disabled={save.isPending} onClick={() => save.mutate(draft)}>{save.isSuccess && !save.isPending ? t('cfg.saved') : t('cfg.save')}</button>}
    </div>
  );
}
