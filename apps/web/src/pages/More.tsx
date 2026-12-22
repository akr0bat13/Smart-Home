import { Link } from 'react-router-dom';
import { ChevronRight, Settings, ShieldCheck, Snowflake, Sun, WashingMachine } from 'lucide-react';
import type { Device } from '@smart-home/shared';
import { isConnected } from '../entities/device/model';
import { useHome } from '../shared/api/home';
import { useSession } from '../shared/api/session';
import { useT } from '../shared/i18n';
import { plural } from '../shared/lib/format';
import { PageHeader } from '../shared/ui';

const sections = [
  { to: '/climate', key: 'nav.climate', Icon: Snowflake, perms: ['climate.view'], types: ['ac'] },
  { to: '/energy', key: 'nav.energy', Icon: Sun, perms: ['energy.view'], types: [] },
  { to: '/appliances', key: 'nav.appliances', Icon: WashingMachine, perms: ['appliances.view'], types: ['fridge', 'washer'] },
  { to: '/security', key: 'nav.security', Icon: ShieldCheck, perms: ['cameras.view', 'security.view', 'sensors.view'], types: ['camera', 'door_sensor'] },
];

export function More() {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const { user } = useSession();
  const perms = new Set(snapshot?.access.permissions ?? []);
  /** Subtitle from real data only: a count, "not connected", or "needs attention". */
  const sub = (types: string[], energy: boolean) => {
    if (!snapshot) return '';
    if (energy) return snapshot.energy ? t('more.connected') : t('more.notConnected');
    const own: Device[] = snapshot.devices.filter((d) => types.includes(d.deviceType));
    if (own.length === 0) return t('more.notConnected');
    return own.some((d) => !isConnected(d) && d.availability === 'offline') ? t('more.attention') : t(plural(lang, own.length, ['more.devices.one', 'more.devices.few', 'more.devices.many']), { n: own.length });
  };
  return (
    <>
      <PageHeader title={t('nav.more')} />
      <Link to={user ? '/settings/profile' : '/login'} className="card profile-card" aria-label={t('more.profile')}>
        <span className="avatar">{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>
        <span className="profile-text"><strong>{user ? user.name : t('auth.signIn')}</strong>{user && <span className="muted">{t(`role.${user.role}`)}</span>}</span>
        <ChevronRight size={20} />
      </Link>
      <h2 className="more-title">{t('more.sections')}</h2>
      <nav className="card menu" aria-label={t('more.sections')}>
        {sections.filter((s) => s.perms.some((p) => perms.has(p))).map(({ to, key, Icon, types }) => (
          <Link key={to} to={to} className="menu-row"><Icon size={28} strokeWidth={1.5} /><span className="menu-text"><strong>{t(key)}</strong><span className="muted">{sub(types, to === '/energy')}</span></span><ChevronRight size={20} /></Link>
        ))}
      </nav>
      <nav className="card menu mt" aria-label={t('nav.settings')}>
        <Link to="/settings" className="menu-row"><Settings size={28} strokeWidth={1.5} /><span className="menu-text"><strong>{t('nav.settings')}</strong></span><ChevronRight size={20} /></Link>
      </nav>
    </>
  );
}
