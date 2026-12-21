import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, ShieldCheck, UserCircle, Users } from 'lucide-react';
import { api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { Card, Toggle } from '../../shared/ui';
import { SettingsGroup, SettingsRow, SettingsSubpage } from '../../shared/ui/settings';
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

/** Entry points of the existing member screens. The full redesign of profiles and permissions is the next stage. */
export function AccessPage() {
  const { t } = useT();
  const { snapshot } = useHome();
  const perms = new Set(snapshot?.access.permissions ?? []);
  return (
    <SettingsSubpage title={t('set.access')}>
      <SettingsGroup title={t('set.members')}>
        {perms.has('users.view') && <SettingsRow key="m" icon={Users} title={t('members.title')} to="/settings/members" />}
        {perms.has('users.manage') && <SettingsRow key="i" icon={Mail} title={t('invitations.title')} to="/settings/invitations" />}
        {perms.has('users.view') && <SettingsRow key="r" icon={ShieldCheck} title={t('roles.title')} to="/settings/roles" />}
        <SettingsRow key="p" icon={UserCircle} title={t('profile.title')} to="/settings/profile" />
      </SettingsGroup>
    </SettingsSubpage>
  );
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
