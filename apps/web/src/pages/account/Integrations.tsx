import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import type { ProviderStatus } from '@smart-home/shared';
import { api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { Card, NoAccess, PageHeader, Pill } from '../../shared/ui';

const TONE: Record<ProviderStatus, 'good' | 'warn' | 'off' | 'neutral'> = {
  connected: 'good', connecting: 'neutral', auth_required: 'warn', error: 'warn', pending_approval: 'off', not_connected: 'off',
};

export function Integrations() {
  const { t, lang } = useT();
  const now = new Date().toISOString();
  const { user } = useSession();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['integrations'], queryFn: api.integrations, enabled: !!user, retry: 0 });
  const disconnect = useMutation({ mutationFn: api.disconnectIntegration, onSuccess: () => qc.invalidateQueries({ queryKey: ['integrations'] }) });
  if (!user || q.isError) return <NoAccess title={t('integrations.title')} />;
  const canManage = !!snapshot?.access.permissions.includes('integrations.manage');
  return (
    <>
      <Link to="/settings" className="back"><ChevronLeft size={18} /> {t('nav.settings')}</Link>
      <PageHeader title={t('integrations.title')} sub={t('integrations.sub')} />
      {q.data && !q.data.encryptionReady && <p className="muted">{t('integrations.noKey')}</p>}
      <Card title={t('integrations.title')}>
        <ul className="list">
          {(q.data?.items ?? []).map((c) => (
            <li key={`${c.id}-${c.account}`} className="list-row">
              <div>
                <strong>{t(`integrations.name.${c.id}`)}</strong>
                <div className="muted">{t('integrations.devices')}: {c.deviceCount} · {t('integrations.lastSync')}: {c.lastSyncAt ? fmtStamp(c.lastSyncAt, lang, now) : t('integrations.never')}</div>
                {c.error && <div className="muted">{c.error}</div>}
              </div>
              <Pill tone={TONE[c.status]}>{t(`integrations.status.${c.status}`)}</Pill>
              {canManage && c.hasCredentials && (
                <button type="button" className="btn btn-quiet" disabled={disconnect.isPending} onClick={() => disconnect.mutate(c.id)}>{t('integrations.disconnect')}</button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
