import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../shared/api/client';
import { eventText, useSecurity } from '../entities/security/useSecurity';
import { useT } from '../shared/i18n';
import { fmtStamp } from '../shared/lib/format';

/** Security part of the notification centre: time, what happened, which device, why, mode, siren, read state. Opening it marks the events read for this user only. */
export function SecurityEvents({ onOpen }: { onOpen: () => void }) {
  const { t, lang } = useT();
  const { status } = useSecurity();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['security-events'], queryFn: () => api.securityEvents(30), enabled: !!status, retry: false });
  const items = q.data?.items ?? [];
  useEffect(() => { // mark read once the list is on screen; the "new" badges stay until it is closed
    if (q.data?.items.some((e) => !e.read) && !q.isFetching) void api.securityRead().then(() => qc.invalidateQueries({ queryKey: ['security'] }));
  }, [q.data, q.isFetching, qc]);
  if (!status) return null;
  return (
    <section className="stack" aria-label={t('ev.title')}>
      <h3>{t('ev.title')}</h3>
      {items.length === 0 ? <p className="muted">{t('ev.none')}</p> : (
        <div>{items.map((e) => (
          <div key={e.id} className="ev-row">
            <span className="muted">{fmtStamp(e.at, lang, status.serverTime)}{e.silent ? ` · ${t('ev.silent')}` : ''}{!e.read && <> · <span className="ev-new">{t('ev.unread')}</span></>}</span>
            <span>{e.deviceKey && e.kind !== 'siren_on' && e.kind !== 'siren_off' ? <Link to={`/security?device=${encodeURIComponent(e.deviceKey)}`} onClick={onOpen}>{eventText(e, t)}</Link> : eventText(e, t)}</span>
            {e.kind === 'alarm' && e.siren === 'not_triggered' && <span className="muted">{t('ev.sirenNot')}</span>}
          </div>))}</div>)}
    </section>
  );
}
