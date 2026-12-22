import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { Home, Plug, Sun, type LucideIcon } from 'lucide-react';
import { api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { type IntgId, type IntgView, ORDER, TONE, integrationView } from '../../shared/lib/integrations';
import { BottomSheet, Card, EmptyState, NoAccess } from '../../shared/ui';
import { IntegrationStatus, SettingsGroup, SettingsRow, SettingsSubpage } from '../../shared/ui/settings';

const ICON: Record<IntgId, LucideIcon> = { xiaomi: Home, tuya: Plug, homeassistant: Home, lifesmart: Home, tcl: Plug, solarcloud: Sun };
const LINK: Record<string, string> = { ac: '/climate', camera: '/security', door_sensor: '/security', irrigation: '/garden', fridge: '/appliances', washer: '/appliances' };

/** One view per ecosystem from data the app already has. Opening the screen reads; it never probes a vendor or writes. */
function useViews() {
  const { snapshot, stale } = useHome();
  const q = useQuery({ queryKey: ['integrations'], queryFn: api.integrations, enabled: !!snapshot?.access.permissions.includes('integrations.view'), retry: 0 });
  const views = ORDER.map((id) => integrationView(id, { devices: snapshot?.devices ?? [], gateway: snapshot?.integrations.find((i) => i.id === (id === 'lifesmart' ? 'lifesmart' : 'homeassistant')), conn: q.data?.items.find((c) => c.id === id), appStale: stale }));
  return { views, q, canManage: !!snapshot?.access.permissions.includes('integrations.manage') };
}

const useWhen = () => { const { t, lang } = useT(); const now = new Date().toISOString(); return (iso: string | null) => (iso ? fmtStamp(iso, lang, now) : t('integrations.never')); };

export function Integrations() {
  const { t } = useT();
  const { views, q } = useViews();
  const when = useWhen();
  const sub = (v: IntgView) => [v.deviceCount ? `${t('integrations.devices')}: ${v.deviceCount}` : '', v.lastSyncAt ? `${t('intg.updated')} ${when(v.lastSyncAt)}` : ''].filter(Boolean).join(' · ') || undefined;
  return (
    <SettingsSubpage title={t('integrations.title')} sub={t('integrations.sub')}>
      {q.data && !q.data.encryptionReady && <p className="muted">{t('integrations.noKey')}</p>}
      <Card className="sgroup-card">
        {views.map((v) => (
          <SettingsRow key={v.id} icon={ICON[v.id]} title={t(`integrations.name.${v.id}`)} sub={sub(v)} to={`/settings/integrations/${v.id}`} testId={`intg-${v.id}`}
            status={<IntegrationStatus tone={TONE[v.state]}>{t(`intg.st.${v.state}`)}</IntegrationStatus>} />
        ))}
      </Card>
    </SettingsSubpage>
  );
}

function LifeSmartAgent({ canManage, when }: { canManage: boolean; when: (iso: string | null) => string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ls-agent'], queryFn: api.lsAgent, retry: 0, refetchInterval: 30_000 });
  const [shown, setShown] = useState<string | null>(null);
  const make = useMutation({ mutationFn: api.lsAgentToken, onSuccess: (r) => { setShown(r.token); return qc.invalidateQueries({ queryKey: ['ls-agent'] }); } });
  const revoke = useMutation({ mutationFn: api.lsAgentRevoke, onSuccess: () => { setShown(null); return qc.invalidateQueries({ queryKey: ['ls-agent'] }); } });
  if (!q.data) return null;
  const { token, link, retentionDays } = q.data;
  return (
    <Card title={t('ls.agent')}>
      <dl className="kv">
        <dt>{t('ls.mode')}</dt><dd>{t('ls.modeLocal')}</dd>
        <dt>{t('ls.agentLink')}</dt><dd>{!link ? t('ls.noAgent') : link.online || link.hub === 'auth' ? t('ls.agentOn') : t('ls.agentOff')}</dd>
        {link && <><dt>{t('ls.hub')}</dt><dd>{t(`ls.hub${link.hub === 'up' ? 'Up' : link.hub === 'auth' ? 'Auth' : 'Down'}`)}</dd>
          <dt>{t('ls.lastSnapshot')}</dt><dd>{when(link.lastSnapshotAt)}</dd></>}
        <dt>{t('ls.retention')}</dt><dd>{t('ls.days', { n: String(retentionDays) })}</dd>
        <dt>{t('ls.token')}</dt><dd>{token ? `${t('ls.tokenSince')} ${when(token.createdAt)}` : t('ls.tokenNone')}</dd>
      </dl>
      {link && !link.online && link.hub !== 'auth' && <p className="muted">{t('ls.offlineNote')}</p>}
      {shown && <><p className="muted">{t('ls.tokenShown')}</p><code className="token-once" data-testid="ls-token">{shown}</code></>}
      <p className="muted">{t('ls.tokenNote')}</p>
      {canManage && <div className="sheet-actions">
        <button type="button" className="btn btn-lg" disabled={make.isPending} onClick={() => make.mutate()}>{make.isPending ? t('ls.creating') : t(token ? 'ls.replace' : 'ls.create')}</button>
        {token && <button type="button" className="btn btn-stop btn-lg" disabled={revoke.isPending} onClick={() => revoke.mutate()}>{t('ls.revoke')}</button>}
      </div>}
    </Card>
  );
}

export function IntegrationDetails() {
  const { t } = useT();
  const { id } = useParams();
  const { snapshot } = useHome();
  const { views, canManage } = useViews();
  const qc = useQueryClient();
  const when = useWhen();
  const [confirm, setConfirm] = useState(false);
  const disconnect = useMutation({ mutationFn: () => api.disconnectIntegration(id!), onSuccess: () => { setConfirm(false); return qc.invalidateQueries({ queryKey: ['integrations'] }); } });
  const v = views.find((x) => x.id === id);
  if (!v) return <NoAccess title={t('integrations.title')} />;
  const rooms = new Map((snapshot?.rooms ?? []).map((r) => [r.id, r.name]));
  const name = t(`integrations.name.${v.id}`);
  return (
    <SettingsSubpage title={name} backTo="/settings/integrations" backLabel={t('integrations.title')}>
      <Card title={t('intg.state')}>
        <dl className="kv">
          <dt>{t('intg.status')}</dt><dd><IntegrationStatus tone={TONE[v.state]}>{t(`intg.st.${v.state}`)}</IntegrationStatus></dd>
          <dt>{t('intg.source')}</dt><dd>{t(`intg.src.${v.id}`)}</dd>
          <dt>{t('intg.lastUpdate')}</dt><dd>{when(v.lastSyncAt)}</dd>
          {v.deviceCount !== null && <><dt>{t('integrations.devices')}</dt><dd>{v.deviceCount}</dd></>}
          {v.configured && <><dt>{t('intg.secrets')}</dt><dd>{t('intg.configured')}</dd></>}
        </dl>
        <p className="muted">{t(`intg.hint.${v.state}`)}</p>
        {v.error && <p className="intg-error" role="status">{v.error}</p>}
      </Card>
      {v.id === 'lifesmart' && <LifeSmartAgent canManage={canManage} when={when} />}
      {v.id === 'homeassistant' && <p className="muted">{t('intg.gatewayNote')}</p>}
      {v.id !== 'homeassistant' && (
        <SettingsGroup title={t('intg.devices')}>
          {v.devices.length === 0 ? <EmptyState text={t('intg.noDevices')} /> : v.devices.map((d) => (
            <SettingsRow key={d.id} title={d.name} sub={rooms.get(d.roomId)} to={LINK[d.deviceType] ?? '/rooms'}
              status={<IntegrationStatus tone={d.availability === 'online' && !d.stale ? 'good' : 'warn'}>{t(d.availability !== 'online' ? 'st.offline' : d.stale ? 'intg.devStale' : 'st.online')}</IntegrationStatus>} />
          ))}
        </SettingsGroup>
      )}
      {canManage && v.configured && (
        <button type="button" className="btn btn-stop btn-lg" onClick={() => setConfirm(true)}>{t('integrations.disconnect')}</button>
      )}
      {confirm && (
        <BottomSheet title={`${t('integrations.disconnect')}: ${name}?`} onClose={() => setConfirm(false)}>
          <p className="muted">{t('intg.disconnectHint')}</p>
          <div className="sheet-actions">
            <button type="button" className="btn btn-lg" onClick={() => setConfirm(false)}>{t('sched.cancel')}</button>
            <button type="button" className="btn btn-stop btn-lg" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>{t('integrations.disconnect')}</button>
          </div>
          {disconnect.isError && <p className="intg-error" role="status">{t('intg.disconnectFail')}</p>}
        </BottomSheet>
      )}
    </SettingsSubpage>
  );
}
