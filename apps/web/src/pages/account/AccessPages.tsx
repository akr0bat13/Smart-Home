import { Fragment, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ALL_PERMISSIONS, PERMISSIONS, ROLES, ROLE_DEFAULTS, isSensitive } from '@smart-home/shared';
import { api } from '../../shared/api/client';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { Card, NoAccess, PageHeader, Pill } from '../../shared/ui';

const Back = ({ to = '/settings/access' }: { to?: string }) => {
  const { t } = useT();
  return <Link to={to} className="back"><ChevronLeft size={18} />{t(to === '/settings' ? 'nav.settings' : 'set.access')}</Link>;
};

/** Read-only matrix of the default permissions of every role. */
export function RolesMatrix() {
  const { t } = useT();
  let lastGroup = '';
  return (
    <>
      <Back />
      <PageHeader title={t('roles.title')} sub={t('roles.sub')} />
      <Card>
        <div className="table-scroll">
          <table className="table matrix">
            <thead><tr><th />{ROLES.map((r) => <th key={r}>{t(`role.${r}`)}</th>)}</tr></thead>
            <tbody>
              {ALL_PERMISSIONS.map((p) => {
                const head = lastGroup !== PERMISSIONS[p].group;
                lastGroup = PERMISSIONS[p].group;
                return (
                  <Fragment key={p}>
                    {head && <tr className="group-row"><th colSpan={ROLES.length + 1}>{t(`permgroup.${PERMISSIONS[p].group}`)}</th></tr>}
                    <tr><th>{t(`perm.${p}`)}{isSensitive(p) && ' 🔒'}</th>{ROLES.map((r) => <td key={r}>{ROLE_DEFAULTS[r].includes(p) ? '●' : '·'}</td>)}</tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted mt">{t('roles.legend')}</p>
      </Card>
    </>
  );
}

export function Sessions() {
  const { t, lang } = useT();
  const { user } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['my-sessions'], queryFn: api.mySessions, enabled: !!user, retry: 0 });
  const revoke = useMutation({ mutationFn: (id: string) => api.revokeMySession(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['my-sessions'] }) });
  if (!user) return <NoAccess title={t('sessions.title')} />;
  const now = new Date().toISOString();
  return (
    <>
      <Back to="/settings" />
      <PageHeader title={t('sessions.title')} sub={t('sessions.sub')} />
      <Card>
        <ul className="list">{(q.data ?? []).map((s) => (
          <li key={s.id} className="list-row">
            <div><strong>{(s.userAgent ?? '—').slice(0, 60)}</strong>
              <p className="muted">{t('sessions.last', { date: fmtStamp(s.lastSeenAt, lang, now) })}</p></div>
            {s.current ? <Pill tone="good">{t('sessions.current')}</Pill>
              : <button type="button" className="btn btn-quiet" onClick={() => revoke.mutate(s.id)}>{t('sessions.end')}</button>}
          </li>
        ))}</ul>
      </Card>
    </>
  );
}

export function Invitations() {
  const { t, lang } = useT();
  const { user } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['invitations'], queryFn: api.invitations, enabled: !!user, retry: 0 });
  const revoke = useMutation({ mutationFn: (id: string) => api.revokeInvitation(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['invitations'] }) });
  if (!user || q.isError) return <NoAccess title={t('invitations.title')} />;
  const now = new Date().toISOString();
  return (
    <>
      <Back />
      <PageHeader title={t('invitations.title')} sub={t('invitations.sub')} action={<Link className="btn" to="/settings/members">{t('members.add')}</Link>} />
      <Card>
        {(q.data ?? []).length === 0 ? <p className="muted">{t('invitations.empty')}</p> : (
          <ul className="list">{q.data!.map((i) => (
            <li key={i.id} className="list-row">
              <div><strong>{i.name}</strong><p className="muted">{i.email} · {t(`role.${i.role}`)} · {fmtStamp(i.expiresAt, lang, now)}</p></div>
              {i.status === 'pending'
                ? <button type="button" className="btn btn-quiet" onClick={() => revoke.mutate(i.id)}>{t('invitations.revoke')}</button>
                : <Pill tone={i.status === 'accepted' ? 'good' : 'off'}>{t(`invitations.${i.status}`)}</Pill>}
            </li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}

export function Profile() {
  const { t } = useT();
  const { user } = useSession();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [msg, setMsg] = useState<'ok' | 'err' | ''>('');
  if (!user) return <NoAccess title={t('profile.title')} />;
  const change = async () => {
    try { await api.changePassword(oldPw, newPw); setMsg('ok'); setOldPw(''); setNewPw(''); } catch { setMsg('err'); }
  };
  return (
    <>
      <Back to="/settings" />
      <PageHeader title={t('profile.title')} />
      <div className="grid grid-2">
        <Card>
          <div className="ac-head"><span className="avatar big-avatar" aria-hidden>{user.name.slice(0, 1).toUpperCase()}</span>
            <div className="ac-title"><h2>{user.name}</h2><p className="muted">{user.email}</p></div><Pill>{t(`role.${user.role}`)}</Pill></div>
          <button type="button" className="btn btn-quiet" onClick={async () => { await api.logout(); await qc.invalidateQueries(); nav('/'); }}>{t('auth.signOut')}</button>
        </Card>
        <Card title={t('profile.password')}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void change(); }}>
            <label className="field"><span>{t('profile.oldPassword')}</span><input type="password" autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} required /></label>
            <label className="field"><span>{t('auth.newPassword')}</span><input type="password" autoComplete="new-password" minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} required /></label>
            {msg === 'ok' && <p className="muted" role="status">{t('profile.changed')}</p>}
            {msg === 'err' && <p className="note" role="alert">{t('profile.changeFailed')}</p>}
            <button className="btn">{t('profile.change')}</button>
          </form>
        </Card>
      </div>
    </>
  );
}
