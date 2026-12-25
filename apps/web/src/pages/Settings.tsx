import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bell, KeyRound, Database, History, Languages, LogIn, MapPin, Monitor, Moon, Plug, SlidersHorizontal, Sun, SunMoon, Users } from 'lucide-react';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useSession } from '../shared/api/session';
import { type Lang, useT } from '../shared/i18n';
import { type Theme, useTheme } from '../shared/lib/prefs';
import { BottomSheet, PageHeader } from '../shared/ui';
import { SettingsGroup, SettingsRow } from '../shared/ui/settings';

/** Settings is a menu: every row opens its own screen or a short choice sheet. Rows the server did not allow are not rendered. */
export function Settings() {
  const { snapshot } = useHome();
  const { t, lang, setLang } = useT();
  const [theme, setTheme] = useTheme();
  const { user } = useSession();
  const [sheet, setSheet] = useState<'theme' | 'lang' | null>(null);
  const perms = new Set(snapshot?.access.permissions ?? []);
  const live = snapshot?.appMode === 'live';
  const owner = user?.role === 'owner';
  const loc = useQuery({ queryKey: ['home-location'], queryFn: api.homeLocation, enabled: live && perms.has('irrigation.weather.view'), retry: false });
  if (!snapshot) return null;

  const themes: [Theme, string, typeof Sun][] = [['system', 'theme.system', Monitor], ['light', 'theme.light', Sun], ['dark', 'theme.dark', Moon]];
  const langs: [Lang, string][] = [['ru', 'Русский'], ['en', 'English']];
  return (
    <div className="settings-wrap">
      <PageHeader title={t('nav.settings')} />
      <SettingsGroup title={t('set.app')}>
        <SettingsRow key="theme" icon={SunMoon} title={t('settings.theme')} value={t(`theme.${theme}`)} onClick={() => setSheet('theme')} testId="row-theme" />
        <SettingsRow key="lang" icon={Languages} title={t('settings.language')} value={lang === 'ru' ? 'Русский' : 'English'} onClick={() => setSheet('lang')} testId="row-lang" />
        {user && live && <SettingsRow key="push" icon={Bell} title={t('push.title')} to="/settings/notifications" testId="row-notifications" />}
        {user && <SettingsRow key="sess" icon={KeyRound} title={t('sessions.title')} to="/settings/sessions" />}
        {!user && <SettingsRow key="in" icon={LogIn} title={t('auth.signIn')} to="/login" />}
      </SettingsGroup>
      <SettingsGroup title={t('set.home')}>
        {perms.has('integrations.view') && <SettingsRow key="int" icon={Plug} title={t('integrations.title')} to="/settings/integrations" testId="row-integrations" />}
        {live && perms.has('irrigation.weather.view') && <SettingsRow key="loc" icon={MapPin} title={t('loc.title')} sub={loc.data?.location?.timezone} to="/settings/home" testId="row-home" />}
        {(perms.has('users.view') || perms.has('users.manage')) && <SettingsRow key="acc" icon={Users} title={t('set.access')} to="/settings/members" testId="row-access" />}
      </SettingsGroup>
      <SettingsGroup title={t('set.admin')}>
        {owner && <SettingsRow key="bak" icon={Database} title={t('backup.title')} to="/settings/backup" testId="row-backup" />}
        {perms.has('audit.view') && <SettingsRow key="log" icon={History} title={t('activity.title')} to="/settings/activity" testId="row-activity" />}
        {owner && live && <SettingsRow key="cmd" icon={SlidersHorizontal} title={t('set.commands')} to="/settings/commands" testId="row-commands" />}
      </SettingsGroup>
      <p className="muted mt">Smart Home v0.1.0</p>
      {sheet === 'theme' && (
        <BottomSheet title={t('settings.theme')} onClose={() => setSheet(null)}>
          <div className="choice-list" role="radiogroup" aria-label={t('settings.theme')}>
            {themes.map(([v, k, Icon]) => <button key={v} type="button" role="radio" aria-checked={theme === v} className="choice" onClick={() => setTheme(v)}><Icon size={22} aria-hidden /><span>{t(k)}</span></button>)}
          </div>
        </BottomSheet>
      )}
      {sheet === 'lang' && (
        <BottomSheet title={t('settings.language')} onClose={() => setSheet(null)}>
          <div className="choice-list" role="radiogroup" aria-label={t('settings.language')}>
            {langs.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={lang === v} className="choice" onClick={() => setLang(v)}><Languages size={22} aria-hidden /><span>{label}</span></button>)}
          </div>
        </BottomSheet>
      )}
    </div>
  );
}
