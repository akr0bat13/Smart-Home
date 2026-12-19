import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Bot, Droplets, Ellipsis, Home as HomeIcon, LayoutGrid, Settings as SettingsIcon, ShieldCheck, Snowflake, WashingMachine, Zap, WifiOff } from 'lucide-react';
import { Appliances } from '../pages/Appliances';
import { Automations } from '../pages/Automations';
import { Climate } from '../pages/Climate';
import { Energy } from '../pages/Energy';
import { Garden } from '../pages/Garden';
import { Home } from '../pages/Home';
import { More } from '../pages/More';
import { RoomDetail, Rooms } from '../pages/Rooms';
import { Security } from '../pages/Security';
import { Settings } from '../pages/Settings';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtTime } from '../shared/lib/format';

const main = [
  { to: '/', label: 'nav.home', Icon: HomeIcon, end: true },
  { to: '/rooms', label: 'nav.rooms', Icon: LayoutGrid },
  { to: '/climate', label: 'nav.climate', Icon: Snowflake },
  { to: '/energy', label: 'nav.energy', Icon: Zap },
];
const extra = [
  { to: '/garden', label: 'nav.garden', Icon: Droplets },
  { to: '/appliances', label: 'nav.appliances', Icon: WashingMachine },
  { to: '/security', label: 'nav.security', Icon: ShieldCheck },
  { to: '/automations', label: 'nav.automations', Icon: Bot },
  { to: '/settings', label: 'nav.settings', Icon: SettingsIcon },
];
type Item = { to: string; label: string; Icon: typeof HomeIcon; end?: boolean };

const NavItem = ({ to, label, Icon, end }: Item) => {
  const { t } = useT();
  return <NavLink to={to} end={end}><Icon size={22} strokeWidth={1.6} /><span>{t(label)}</span></NavLink>;
};

export function App() {
  const { t, lang } = useT();
  const { stale, savedAt, loading } = useHome();
  const nav = (items: Item[]) =>
    items.map((i) => <NavItem key={i.to} {...i} />);

  return (
    <div className="shell">
      <aside className="sidebar" aria-label={t('nav.main')}>
        <div className="brand"><span className="brand-mark" />Smart Home</div>
        <nav>{nav(main)}<hr />{nav(extra)}</nav>
      </aside>
      <div className="content">
        <div className="banners">
          <div className="banner banner-demo" role="note">{t('banner.demo')}</div>
          {stale && !loading && (
            <div className="banner banner-stale" role="status"><WifiOff size={16} />{t('banner.stale', { time: fmtTime(new Date(savedAt).toISOString(), lang) })}</div>
          )}
        </div>
        <main>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/rooms" element={<Rooms />} />
            <Route path="/rooms/:id" element={<RoomDetail />} />
            <Route path="/climate" element={<Climate />} />
            <Route path="/energy" element={<Energy />} />
            <Route path="/garden" element={<Garden />} />
            <Route path="/appliances" element={<Appliances />} />
            <Route path="/security" element={<Security />} />
            <Route path="/automations" element={<Automations />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/more" element={<More />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <nav className="tabbar" aria-label={t('nav.main')}>
        {nav(main)}
        <NavLink to="/more"><Ellipsis size={22} strokeWidth={1.6} /><span>{t('nav.more')}</span></NavLink>
      </nav>
    </div>
  );
}
