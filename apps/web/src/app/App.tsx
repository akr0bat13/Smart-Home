import { useEffect, useRef, type ReactElement } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Droplets, Ellipsis, Home as HomeIcon, LayoutGrid, Settings as SettingsIcon, ShieldCheck, Snowflake, Sun, WashingMachine, Zap, WifiOff } from 'lucide-react';
import { Appliances } from '../pages/Appliances';
import { Automations } from '../pages/Automations';
import { Climate } from '../pages/Climate';
import { Energy } from '../pages/Energy';
import { Garden } from '../pages/Garden';
import { Home } from '../pages/Home';
import { More } from '../pages/More';
import { Rooms } from '../pages/Rooms';
import { Security } from '../pages/Security';
import { Settings } from '../pages/Settings';
import { Login, Setup, TokenPassword } from '../pages/account/AuthPages';
import { Invitations, Invite, MemberAccess, MemberEdit, Members, MyRights, Password, Profile, RolesMatrix, Sessions } from '../pages/settings/People';
import { IntegrationDetails, Integrations } from '../pages/settings/Integrations';
import { BackupPage, CommandsPage, HomeLocationPage } from '../pages/settings/Pages';
import { ActivityLog } from '../pages/account/ActivityLog';
import { api } from '../shared/api/client';
import { useSession, useSettingsSync } from '../shared/api/session';
import { useHome, useLiveStream } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { SecuritySettings } from '../pages/SecuritySettings';
import { listenPushTaps } from '../shared/lib/push';
import { Notifications } from '../pages/settings/Notifications';
import { fmtTime } from '../shared/lib/format';
import { handleBack } from '../shared/lib/back';
import { NoAccess, PageBoundary } from '../shared/ui';

/** A section shows in navigation only if the server sent at least one of its permissions. */
const needs: Record<string, string[]> = {
  '/climate': ['climate.view'], '/energy': ['energy.view'], '/garden': ['irrigation.view'], '/appliances': ['appliances.view'],
  '/security': ['cameras.view', 'security.view', 'sensors.view'], '/automations': ['automations.view'],
};

const side = [
  { to: '/', label: 'nav.home', Icon: HomeIcon, end: true },
  { to: '/rooms', label: 'nav.rooms', Icon: LayoutGrid },
  { to: '/climate', label: 'nav.climate', Icon: Snowflake },
  { to: '/energy', label: 'nav.energy', Icon: Sun },
  { to: '/garden', label: 'nav.garden', Icon: Droplets },
  { to: '/appliances', label: 'nav.appliances', Icon: WashingMachine },
  { to: '/security', label: 'nav.security', Icon: ShieldCheck },
  { to: '/automations', label: 'nav.automations', Icon: Zap },
  { to: '/settings', label: 'nav.settings', Icon: SettingsIcon },
];
/** Phone: five tabs. Everything else lives under "More", which stays active inside its sub-sections. */
const tabs = [
  { to: '/', label: 'nav.homeTab', Icon: HomeIcon, end: true },
  { to: '/rooms', label: 'nav.rooms', Icon: LayoutGrid },
  { to: '/garden', label: 'nav.garden', Icon: Droplets },
  { to: '/automations', label: 'nav.rules', Icon: Zap },
];
const MORE_PATHS = ['/more', '/climate', '/energy', '/appliances', '/security', '/settings'];
type Item = { to: string; label: string; Icon: typeof HomeIcon; end?: boolean };

const NavItem = ({ to, label, Icon, end }: Item) => {
  const { t } = useT();
  return <NavLink to={to} end={end}><Icon size={22} strokeWidth={1.6} /><span>{t(label)}</span></NavLink>;
};

function Shell() {
  const { t, lang } = useT();
  const { stale, savedAt, loading } = useHome();
  const { user } = useSession();
  useSettingsSync();
  useLiveStream();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  // The house is real: a signed-in user is always switched to real data when the server can serve it. There is no way back to the simulation in the UI.
  useEffect(() => { if (user && snapshot?.appMode === 'demo' && snapshot.liveAvailable) void api.setMode('live').then((s) => qc.setQueryData(['snapshot'], s)).catch(() => undefined); }, [user, snapshot?.appMode, snapshot?.liveAvailable, qc]);
  const perms = new Set(snapshot?.access.permissions ?? []);
  const allowed = (i: Item) => !needs[i.to] || needs[i.to]!.some((p) => perms.has(p));
  const nav = (items: Item[]) => items.filter(allowed).map((i) => <NavItem key={i.to} {...i} />);
  const { pathname } = useLocation();
  const moreActive = MORE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  /** Direct links get the same rule as the menu: a hidden row is also a closed route (the server still decides). */
  const canUsers = perms.has('users.view') || perms.has('users.manage');
  const gate = (ok: boolean | undefined, title: string, el: ReactElement) => (!snapshot || ok ? el : <NoAccess title={t(title)} />);
  const guard = (path: string, title: string, el: ReactElement) => (!snapshot || allowed({ to: path, label: '', Icon: HomeIcon }) ? el : <NoAccess title={t(title)} />);

  return (
    <div className="shell">
      <aside className="sidebar" aria-label={t('nav.main')}>
        <div className="brand"><span className="brand-mark" />Smart Home</div>
        <nav>{nav(side)}</nav>
        <div className="sidebar-user">{user && <NavLink to="/settings/profile">{user.name} · {t(`role.${user.role}`)}</NavLink>}</div>
      </aside>
      <div className="content">
        <div className="banners">
          {stale && !loading && (
            <div className="banner banner-stale" role="status"><WifiOff size={16} />{t('banner.stale', { time: fmtTime(new Date(savedAt).toISOString(), lang) })}</div>
          )}
        </div>
        <main>
          <PageBoundary key={pathname}><Routes>
            <Route path="/" element={<Home />} />
            <Route path="/rooms" element={<Rooms />} />
            <Route path="/rooms/:id" element={<Rooms />} />
            <Route path="/climate" element={guard('/climate', 'nav.climate', <Climate />)} />
            <Route path="/energy" element={guard('/energy', 'nav.energy', <Energy />)} />
            <Route path="/garden" element={guard('/garden', 'nav.garden', <Garden />)} />
            <Route path="/appliances" element={guard('/appliances', 'nav.appliances', <Appliances />)} />
            <Route path="/security" element={guard('/security', 'nav.security', <Security />)} />
            <Route path="/security/settings" element={guard('/security', 'nav.security', <SecuritySettings />)} />
            <Route path="/automations/*" element={guard('/automations', 'nav.automations', <Automations />)} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/profile" element={<Profile />} />
            <Route path="/settings/profile/rights" element={<MyRights />} />
            <Route path="/settings/profile/password" element={<Password />} />
            <Route path="/settings/members" element={gate(canUsers, 'members.title', <Members />)} />
            <Route path="/settings/members/invite" element={gate(perms.has('users.manage'), 'members.add', <Invite />)} />
            <Route path="/settings/members/:id" element={gate(canUsers, 'members.title', <MemberAccess />)} />
            <Route path="/settings/members/:id/edit" element={gate(perms.has('users.manage'), 'acc.edit', <MemberEdit />)} />
            <Route path="/settings/roles" element={gate(canUsers, 'roles.title', <RolesMatrix />)} />
            <Route path="/settings/sessions" element={<Sessions />} />
            <Route path="/settings/notifications" element={<Notifications />} />
            <Route path="/settings/invitations" element={gate(perms.has('users.manage'), 'invitations.title', <Invitations />)} />
            <Route path="/settings/integrations" element={gate(perms.has('integrations.view'), 'integrations.title', <Integrations />)} />
            <Route path="/settings/integrations/:id" element={gate(perms.has('integrations.view'), 'integrations.title', <IntegrationDetails />)} />
            <Route path="/settings/home" element={gate(snapshot?.appMode === 'live' && perms.has('irrigation.weather.view'), 'loc.title', <HomeLocationPage />)} />
            <Route path="/settings/access" element={<Navigate to="/settings/members" replace />} />
            <Route path="/settings/backup" element={gate(user?.role === 'owner', 'backup.title', <BackupPage />)} />
            <Route path="/settings/commands" element={gate(user?.role === 'owner' && snapshot?.appMode === 'live', 'set.commands', <CommandsPage />)} />
            <Route path="/settings/activity" element={gate(perms.has('audit.view'), 'activity.title', <ActivityLog />)} />
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/setup" element={<Navigate to="/" replace />} />
            <Route path="/accept" element={<TokenPassword kind="accept" />} />
            <Route path="/reset" element={<TokenPassword kind="reset" />} />
            <Route path="/more" element={<More />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes></PageBoundary>
        </main>
      </div>
      <nav className="tabbar" aria-label={t('nav.main')}>
        {nav(tabs)}
        <NavLink to="/more" className={moreActive ? 'active' : ''}><Ellipsis size={22} strokeWidth={1.6} /><span>{t('nav.more')}</span></NavLink>
      </nav>
    </div>
  );
}

/** The single Android Back handler (official @capacitor/app); in a browser nothing is registered, so the normal Back button is untouched. */
function useAndroidBack() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const cur = useRef({ navigate, pathname });
  cur.current = { navigate, pathname };
  useEffect(() => {
    const run = () => handleBack({ back: () => cur.current.navigate(-1), replace: (to) => cur.current.navigate(to, { replace: true }) }, cur.current.pathname, (history.state as { idx?: number } | null)?.idx ?? 0);
    // Also reachable as a DOM event so the browser checks can drive it without a phone.
    const onEvent = (e: Event) => { (e as CustomEvent<{ result?: string }>).detail.result = run(); };
    addEventListener('sh:back', onEvent);
    const handle = Capacitor.isNativePlatform() ? CapApp.addListener('backButton', () => { if (run() === 'exit') void CapApp.exitApp(); }) : undefined;
    const stopTaps = listenPushTaps((to) => cur.current.navigate(to)); // a tap on a notification opens the screen it names
    return () => { removeEventListener('sh:back', onEvent); void handle?.then((h) => h.remove()); stopTaps(); };
  }, []);
}

const PUBLIC = ['/login', '/setup', '/accept', '/reset'];

/** Nothing private renders (or is even requested) until the server confirms a session. */
export function App() {
  const { t } = useT();
  const { user, loading, failed, retry } = useSession();
  const { pathname } = useLocation();
  useAndroidBack();
  if (loading) return <div className="auth" role="status" aria-busy="true"><span className="brand-mark" aria-label={t('auth.checking')} /></div>;
  if (failed) return <div className="auth"><div className="card auth-card"><span className="brand-mark" /><h1>{t('auth.unreachable')}</h1><p className="muted">{t('auth.unreachableHint')}</p><button type="button" className="btn" onClick={retry}>{t('auth.retry')}</button></div></div>;
  if (user) return <Shell />;
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/setup" element={<Setup />} />
      <Route path="/accept" element={<TokenPassword kind="accept" />} />
      <Route path="/reset" element={<TokenPassword kind="reset" />} />
      <Route path="*" element={<Navigate to="/login" replace state={PUBLIC.includes(pathname) ? undefined : { from: pathname }} />} />
    </Routes>
  );
}
