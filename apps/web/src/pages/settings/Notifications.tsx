import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type PushCategory } from '../../shared/api/client';
import { useT } from '../../shared/i18n';
import { disablePush, enablePush, type PushState, pushState, pushSupported } from '../../shared/lib/push';
import { PageHeader, ToggleRow } from '../../shared/ui';

const ORDER: PushCategory[] = ['security_alarm', 'siren', 'automation_error', 'automation_missed', 'washer_done', 'fridge', 'connection', 'automation_ok'];

/** Which events may notify this person. The server also checks the person's rights on every send. */
export function Notifications() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['push-prefs'], queryFn: api.pushPrefs, retry: false });
  const [state, setState] = useState<PushState>('unsupported');
  const [err, setErr] = useState(false);
  useEffect(() => { void pushState().then(setState); }, []);
  const save = useMutation({ mutationFn: api.setPushPrefs, onSuccess: (d) => qc.setQueryData(['push-prefs'], d) });
  const p = q.data;
  const turn = async (on: boolean) => { setErr(false); try { if (on) setState(await enablePush()); else { await disablePush(); setState('off'); } } catch { setErr(true); } };
  return (
    <div className="stack">
      <PageHeader title={t('push.title')} />
      {!pushSupported() && <p className="note">{t('push.webOnly')}</p>}
      {p && !p.serverReady && <p className="note">{t('push.serverOff')}</p>}
      {pushSupported() && (
        <section className="card stack">
          <ToggleRow label={t('push.device')} hint={t(state === 'denied' ? 'push.denied' : 'push.deviceHint')} checked={state === 'on'} disabled={state === 'denied'} onChange={(v) => void turn(v)} />
          {err && <p className="sec-warn">{t('push.err')}</p>}
        </section>)}
      {p && (
        <section className="card stack">
          {ORDER.map((c) => <ToggleRow key={c} label={t(`push.cat.${c}`)} checked={p.categories[c]} onChange={(v) => save.mutate({ categories: { ...p.categories, [c]: v }, hideOnLock: p.hideOnLock })} />)}
          <ToggleRow label={t('push.hide')} hint={t('push.hideHint')} checked={p.hideOnLock} onChange={(v) => save.mutate({ categories: p.categories, hideOnLock: v })} />
        </section>)}
    </div>
  );
}
