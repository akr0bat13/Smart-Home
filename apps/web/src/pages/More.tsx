import { Link } from 'react-router-dom';
import { Bot, ChevronRight, UserRound, Droplets, Settings, ShieldCheck, WashingMachine } from 'lucide-react';
import { useHome } from '../shared/api/home';
import { useSession } from '../shared/api/session';
import { useT } from '../shared/i18n';
import { PageHeader } from '../shared/ui';

const needs: Record<string, string[]> = {
  '/garden': ['irrigation.view'], '/appliances': ['appliances.view'],
  '/security': ['cameras.view', 'security.view', 'sensors.view'], '/automations': ['automations.view'],
};
const items = [
  { to: '/garden', key: 'nav.garden', Icon: Droplets },
  { to: '/appliances', key: 'nav.appliances', Icon: WashingMachine },
  { to: '/security', key: 'nav.security', Icon: ShieldCheck },
  { to: '/automations', key: 'nav.automations', Icon: Bot },
  { to: '/settings', key: 'nav.settings', Icon: Settings },
];

export function More() {
  const { t } = useT();
  const { snapshot } = useHome();
  const { user } = useSession();
  const perms = new Set(snapshot?.access.permissions ?? []);
  return (
    <>
      <PageHeader title={t('nav.more')} />
      <nav className="card menu" aria-label={t('nav.more')}>
        {items.filter(({ to }) => !needs[to] || needs[to]!.some((p) => perms.has(p))).map(({ to, key, Icon }) => (
          <Link key={to} to={to} className="menu-row"><Icon size={22} strokeWidth={1.6} /><span>{t(key)}</span><ChevronRight size={18} /></Link>
        ))}
        <Link to={user ? '/settings/profile' : '/login'} className="menu-row"><UserRound size={22} strokeWidth={1.6} /><span>{user ? `${user.name} · ${t(`role.${user.role}`)}` : t('auth.signIn')}</span><ChevronRight size={18} /></Link>
      </nav>
    </>
  );
}
