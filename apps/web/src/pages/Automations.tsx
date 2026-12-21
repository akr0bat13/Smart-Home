import { Play } from 'lucide-react';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtStamp } from '../shared/lib/format';
import { Card, PageHeader, Toggle } from '../shared/ui';
import { LiveAutomations } from './LiveAutomations';

export function Automations() {
  const { snapshot } = useHome();
  return snapshot?.appMode === 'live' ? <LiveAutomations /> : <DemoAutomations />;
}

function DemoAutomations() {
  const { snapshot, act, stale } = useHome();
  const { t, lang } = useT();
  if (!snapshot) return null;
  return (
    <>
      <PageHeader title={t('nav.automations')} sub={t('auto.demoNote')} />
      <div className="grid grid-2">
        {snapshot.automations.map((a) => (
          <Card key={a.id}>
            <div className="ac-head">
              <div className="ac-title"><h2>{t(a.name)}</h2><p className="muted">{a.schedule ? `${t(a.trigger)} · ${a.schedule}` : t(a.trigger)}</p></div>
              <Toggle label={t(a.name)} checked={a.enabled} disabled={stale} onChange={(enabled) => void act(() => api.setAutomation(a.id, enabled))} />
            </div>
            <dl className="kv">
              <dt>{t('auto.conditions')}</dt><dd>{a.conditions.length ? a.conditions.map((c) => t(c)).join(', ') : '—'}</dd>
              <dt>{t('auto.actions')}</dt><dd>{a.actions.map((x) => t(x)).join(', ')}</dd>
              <dt>{t('auto.last')}</dt>
              <dd>{a.history[0] ? `${fmtStamp(a.history[0].at, lang, snapshot.serverTime)} · ${t(a.history[0].result)}` : t('auto.never')}</dd>
            </dl>
            {a.trigger === 'trigger.manual' && (
              <button type="button" className="btn" disabled={stale || !a.enabled} onClick={() => void act(() => api.runAutomation(a.id))}><Play size={16} />{t('auto.run')}</button>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
