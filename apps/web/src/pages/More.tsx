import { Link } from 'react-router-dom';
import { Bot, ChevronRight, Droplets, Settings, ShieldCheck, WashingMachine } from 'lucide-react';
import { useT } from '../shared/i18n';
import { PageHeader } from '../shared/ui';

const items = [
  { to: '/garden', key: 'nav.garden', Icon: Droplets },
  { to: '/appliances', key: 'nav.appliances', Icon: WashingMachine },
  { to: '/security', key: 'nav.security', Icon: ShieldCheck },
  { to: '/automations', key: 'nav.automations', Icon: Bot },
  { to: '/settings', key: 'nav.settings', Icon: Settings },
];

export function More() {
  const { t } = useT();
  return (
    <>
      <PageHeader title={t('nav.more')} />
      <nav className="card menu" aria-label={t('nav.more')}>
        {items.map(({ to, key, Icon }) => (
          <Link key={to} to={to} className="menu-row"><Icon size={22} strokeWidth={1.6} /><span>{t(key)}</span><ChevronRight size={18} /></Link>
        ))}
      </nav>
    </>
  );
}
