import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { api, ApiError } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useSession } from '../shared/api/session';
import { type Lang, useT } from '../shared/i18n';
import { type Theme, useNotificationsEnabled, useTheme } from '../shared/lib/prefs';
import { BackupCard } from '../widgets/BackupCard';
import { HomeLocation } from '../widgets/HomeLocation';
import { Card, PageHeader, Pill, Segmented, Toggle } from '../shared/ui';

export function Settings() {
  const { snapshot, act, stale } = useHome();
  const { t, lang, setLang } = useT();
  const [theme, setTheme] = useTheme();
  const [notify, setNotify] = useNotificationsEnabled();
  const [liveMsg, setLiveMsg] = useState(false);
  const { user } = useSession();
  const qc = useQueryClient();
  const caps = useQuery({ queryKey: ['caps'], queryFn: api.capabilities, enabled: user?.role === 'owner' && snapshot?.appMode === 'live' });
  if (!snapshot) return null;
  const setMode = (m: 'demo' | 'live') => api.setMode(m).then((s) => qc.setQueryData(['snapshot'], s)).catch((e) => e instanceof ApiError && setLiveMsg(true));

  return (
    <>
      <PageHeader title={t('nav.settings')} />
      <div className="grid grid-2">
        <Card title={t('settings.profile')}>
          <dl className="kv"><dt>{t('settings.user')}</dt><dd>{user ? `${user.name} · ${t(`role.${user.role}`)}` : t('settings.demoUser')}</dd><dt>{t('settings.home')}</dt><dd>{t('settings.homeName')}</dd></dl>
          {!user && <Link to="/login" className="btn">{t('auth.signIn')}</Link>}
        </Card>
        {user && (
          <Card title={t('settings.access')}>
            <nav className="menu-inline">
              {[['profile', 'profile.title'], ['members', 'members.title'], ['roles', 'roles.title'], ['sessions', 'sessions.title'], ['invitations', 'invitations.title'], ['integrations', 'integrations.title'], ['activity', 'activity.title']].map(([to, k]) => (
                <Link key={to} to={`/settings/${to}`} className="menu-row"><span>{t(k as string)}</span><ChevronRight size={18} /></Link>
              ))}
            </nav>
          </Card>
        )}
        <Card title={t('settings.region')}>
          <dl className="kv"><dt>{t('settings.timezone')}</dt><dd>Asia/Bangkok (UTC+7)</dd><dt>{t('settings.currency')}</dt><dd>THB ฿</dd><dt>{t('settings.units')}</dt><dd>°C, kW, kWh</dd></dl>
        </Card>
        <Card title={t('settings.appearance')}>
          <div className="ctl-row"><span className="ctl-label">{t('settings.language')}</span>
            <Segmented<Lang> label={t('settings.language')} value={lang} onChange={setLang} options={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} /></div>
          <div className="ctl-row"><span className="ctl-label">{t('settings.theme')}</span>
            <Segmented<Theme> label={t('settings.theme')} value={theme} onChange={setTheme}
              options={[{ value: 'system', label: t('theme.system') }, { value: 'light', label: t('theme.light') }, { value: 'dark', label: t('theme.dark') }]} /></div>
          <div className="ctl-row"><span className="ctl-label">{t('settings.notifications')}</span>
            <Toggle label={t('settings.notifications')} checked={notify} onChange={setNotify} /></div>
        </Card>
        <Card title={t('settings.mode')}>
          <div className="ctl-row"><span className="ctl-label">{t('settings.dataMode')}</span>
            <Segmented label={t('settings.dataMode')} value={snapshot.appMode} disabled={stale || !user} onChange={(m) => void setMode(m)}
              options={[{ value: 'demo', label: 'Demo' }, { value: 'live', label: 'Live', disabled: !snapshot.liveAvailable }]} /></div>
          <p className="muted">{liveMsg ? t('settings.liveRefused') : snapshot.appMode === 'live' ? t('settings.liveOn') : t('settings.liveHint')}</p>
          {snapshot.appMode === 'demo' && <button type="button" className="btn btn-quiet" disabled={stale} onClick={() => void act(api.reset)}>{t('settings.reset')}</button>}
        </Card>
        {snapshot.appMode === 'live' && <HomeLocation />}
        {user?.role === 'owner' && <BackupCard />}
        {caps.data && (
          <Card title={t('cap.title')}>
            {caps.data.locked && <p className="muted">{t('cap.locked')}</p>}
            {caps.data.all.map((c) => (
              <div className="ctl-row" key={c}><span className="ctl-label">{t(`cap.${c}`)}</span>
                <Toggle label={t(`cap.${c}`)} checked={caps.data.enabled.includes(c)} disabled={caps.data.locked}
                  onChange={(on) => void api.setCapability(c, on).then((d) => qc.setQueryData(['caps'], d)).then(() => qc.invalidateQueries({ queryKey: ['snapshot'] }))} /></div>
            ))}
            <p className="muted">{t('cap.hint')}</p>
          </Card>
        )}
        <Card title={t('settings.ecosystems')} className="span-all">
          <ul className="list">
            {snapshot.integrations.map((i) => (
              <li key={i.id} className="list-row"><strong>{i.name}</strong>
                {i.status === 'demo' || i.status === 'connected' ? <Pill tone="good">{i.status === 'demo' ? t('settings.demoActive') : t('st.online')}</Pill> : <Pill tone="off">{i.status === 'error' ? t('st.offline') : t('state.notConnected')}</Pill>}</li>
            ))}
          </ul>
        </Card>
      </div>
      <p className="muted mt">Smart Home v0.1.0 · {t('settings.demoBuild')}</p>
    </>
  );
}
