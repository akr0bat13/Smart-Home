import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { useT } from '../i18n';
import { getPrefs, setPrefs, subscribePrefs } from '../lib/prefs';

export function useSession() {
  const q = useQuery({ queryKey: ['session'], queryFn: api.session, staleTime: 30_000, retry: 0 });
  return { session: q.data, user: q.data?.user ?? null, loading: q.isLoading, failed: q.isError && !q.data, retry: () => void q.refetch() };
}

/** After sign-in: pull saved settings from the server once, then push local changes back (debounced). */
export function useSettingsSync() {
  const { user } = useSession();
  const { lang, setLang } = useT();
  const loaded = useRef<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (!user || loaded.current === user.id) return;
    loaded.current = user.id;
    api.getSettings().then((s) => { setPrefs({ theme: s.theme, notify: s.notify, favorites: s.favorites }); setLang(s.lang); }).catch(() => {});
  }, [user]);

  const langRef = useRef(lang);
  langRef.current = lang;
  useEffect(() => {
    if (!user) return;
    let timer: ReturnType<typeof setTimeout>;
    const push = () => { clearTimeout(timer); timer = setTimeout(() => void api.putSettings({ ...getPrefs(), lang: langRef.current }).catch(() => {}), 800); };
    const off = subscribePrefs(push);
    return () => { off(); clearTimeout(timer); };
  }, [user, lang]);

  useEffect(() => { void qc.invalidateQueries({ queryKey: ['snapshot'] }); }, [user?.id, qc]);
}
