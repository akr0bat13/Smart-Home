import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { Card, Toggle } from '../../shared/ui';
import { SettingsSubpage } from '../../shared/ui/settings';
import { BackupCard } from '../../widgets/BackupCard';
import { HomeLocation } from '../../widgets/HomeLocation';

export function HomeLocationPage() {
  const { t } = useT();
  return <SettingsSubpage title={t('loc.title')}><HomeLocation /></SettingsSubpage>;
}

export function BackupPage() {
  const { t } = useT();
  return <SettingsSubpage title={t('backup.title')}><BackupCard /></SettingsSubpage>;
}

/** Owner's per-group switches for real device commands. They only narrow what users with a permission may do; the emergency lock and the server allow-list stay outside the UI. */
export function CommandsPage() {
  const { t } = useT();
  const { snapshot } = useHome();
  const { user } = useSession();
  const qc = useQueryClient();
  const caps = useQuery({ queryKey: ['caps'], queryFn: api.capabilities, enabled: user?.role === 'owner' && snapshot?.appMode === 'live', retry: false });
  return (
    <SettingsSubpage title={t('set.commands')} sub={t('set.commandsSub')}>
      {caps.data?.locked && <Card tone="muted"><p className="intg-error">{t('cap.locked')}</p></Card>}
      {caps.data && (
        <Card title={t('set.commandGroups')}>
          {caps.data.all.map((c) => (
            <div className="ctl-row" key={c}><span className="ctl-label">{t(`cap.${c}`)}</span>
              <Toggle label={t(`cap.${c}`)} checked={caps.data.enabled.includes(c)} disabled={caps.data.locked}
                onChange={(on) => void api.setCapability(c, on).then((d) => qc.setQueryData(['caps'], d)).then(() => qc.invalidateQueries({ queryKey: ['snapshot'] }))} /></div>
          ))}
          <p className="muted">{t('cap.hint')}</p>
          <p className="muted">{t('set.commandsPerms')}</p>
        </Card>
      )}
    </SettingsSubpage>
  );
}
