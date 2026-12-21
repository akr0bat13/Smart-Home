import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { Card, NoAccess, PageHeader, Pill, Segmented } from '../../shared/ui';

const PAGE = 30;

export function ActivityLog() {
  const { t, lang } = useT();
  const { user } = useSession();
  const { snapshot } = useHome();
  const [filter, setFilter] = useState<'all' | 'denied'>('all');
  const q = useInfiniteQuery({
    queryKey: ['audit', filter],
    queryFn: ({ pageParam }) => api.audit({ before: pageParam, limit: PAGE, result: filter === 'denied' ? 'denied' : undefined }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : undefined),
    enabled: !!user,
    retry: 0,
  });
  if (!user || q.isError) return <NoAccess title={t('activity.title')} />;

  const names = new Map((snapshot?.devices ?? []).map((d) => [d.id, d.name]));
  const now = new Date().toISOString();
  const rows = q.data?.pages.flat() ?? [];

  return (
    <>
      <Link to="/settings" className="back"><ChevronLeft size={18} />{t('nav.settings')}</Link>
      <PageHeader title={t('activity.title')} sub={t('activity.sub')} action={
        <Segmented label={t('activity.filter')} value={filter} onChange={setFilter}
          options={[{ value: 'all', label: t('activity.all') }, { value: 'denied', label: t('activity.denied') }]} />} />
      <Card>
        {rows.length === 0 ? <p className="muted">{t('events.empty')}</p> : (
          <ul className="list">{rows.map((r) => {
            const detail = [r.meta.type, r.meta.value !== undefined ? String(r.meta.value) : r.meta.on !== undefined ? (r.meta.on ? 'on' : 'off') : null].filter(Boolean).join(' ');
            return (
              <li key={r.id} className="list-row log-row">
                <div className="log-main">
                  <strong>{t(`audit.${r.action}`)}</strong>
                  <p className="muted">{r.user_name ?? '—'}{r.target ? ` · ${t(names.get(r.target) ?? r.target)}` : ''}{detail ? ` · ${detail}` : ''}</p>
                </div>
                <div className="log-side">
                  <Pill tone={r.result === 'ok' ? 'good' : r.result === 'denied' ? 'warn' : 'off'}>{t(`activity.${r.result}`)}</Pill>
                  <span className="muted">{fmtStamp(r.at, lang, now)}{r.mode === 'demo' ? ` · ${t('conn.demo')}` : ''}</span>
                </div>
              </li>
            );
          })}</ul>
        )}
        {q.hasNextPage && <button type="button" className="btn btn-quiet mt" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('activity.more')}</button>}
      </Card>
    </>
  );
}
