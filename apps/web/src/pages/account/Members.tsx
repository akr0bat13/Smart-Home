import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, Copy, UserPlus } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ROLE_DEFAULTS } from '@smart-home/shared';
import { type Member, type MemberInput, api } from '../../shared/api/client';
import { useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { Card, NoAccess, PageHeader, Pill } from '../../shared/ui';
import { PermissionEditor } from '../../widgets/PermissionEditor';

const blank: MemberInput = { role: 'family', grants: [], denies: [], roomIds: null, deviceAllow: [], deviceDeny: [], accessExpiresAt: null };

function OneTimeLink({ path, token, hintKey }: { path: string; token: string; hintKey: string }) {
  const { t } = useT();
  const url = `${location.origin}${path}?token=${token}`;
  return (
    <div className="note onetime">
      <p>{t(hintKey)}</p>
      <code>{url}</code>
      <button type="button" className="btn btn-quiet" onClick={() => void navigator.clipboard?.writeText(url)}><Copy size={16} />{t('members.copy')}</button>
    </div>
  );
}

function MemberCard({ m, mine }: { m: Member; mine: boolean }) {
  const { t, lang } = useT();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<MemberInput>({ ...m, role: m.role as MemberInput['role'] });
  const [link, setLink] = useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['members'] });
  const save = useMutation({ mutationFn: () => api.updateMember(m.id, draft), onSuccess: done });
  const block = useMutation({ mutationFn: () => api.blockMember(m.id, m.status === 'active'), onSuccess: done });
  const revoke = useMutation({ mutationFn: () => api.revokeMember(m.id), onSuccess: done });
  const reset = useMutation({ mutationFn: () => api.memberResetLink(m.id), onSuccess: (r) => setLink(r.token) });
  const actorCan = new Set(snapshot?.access.permissions ?? []);
  const editable = !mine && m.role !== 'owner';
  const now = snapshot?.serverTime ?? new Date().toISOString();

  return (
    <Card>
      <button type="button" className="member-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="avatar" aria-hidden>{m.name.slice(0, 1).toUpperCase()}</span>
        <span className="member-id"><strong>{m.name}</strong><span className="muted">{m.email}</span></span>
        <span className="member-pills">
          <Pill tone={m.role === 'owner' ? 'good' : 'neutral'}>{t(`role.${m.role}`)}</Pill>
          {m.status === 'blocked' && <Pill tone="warn">{t('members.blocked')}</Pill>}
          {m.accessExpiresAt && <Pill tone="warn">{t('members.until', { date: fmtStamp(m.accessExpiresAt, lang, now) })}</Pill>}
        </span>
      </button>
      <p className="muted">{m.lastLoginAt ? t('members.lastLogin', { date: fmtStamp(m.lastLoginAt, lang, now) }) : t('members.neverLogged')}</p>

      {open && (editable ? (
        <div className="stack mt">
          <PermissionEditor value={draft} onChange={setDraft} rooms={snapshot?.rooms ?? []} actorCan={actorCan} />
          {save.isError && <p className="note" role="alert">{t('members.saveFailed')}</p>}
          <div className="actions">
            <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate()}>{t('members.save')}</button>
            <button type="button" className="btn btn-quiet" onClick={() => reset.mutate()}>{t('members.resetLink')}</button>
            <button type="button" className="btn btn-quiet" onClick={() => block.mutate()}>{m.status === 'active' ? t('members.block') : t('members.unblock')}</button>
            <button type="button" className="btn btn-quiet" onClick={() => confirm(t('members.revokeConfirm')) && revoke.mutate()}>{t('members.revoke')}</button>
          </div>
          {link && <OneTimeLink path="/reset" token={link} hintKey="members.resetHint" />}
        </div>
      ) : (
        <p className="muted mt">{t(mine ? 'members.itsYou' : 'members.ownerLocked')}</p>
      ))}
      {open && !editable && <p className="muted">{t('members.defaults', { n: ROLE_DEFAULTS[m.role].length })}</p>}
    </Card>
  );
}

export function Members() {
  const { t } = useT();
  const { user } = useSession();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['members'], queryFn: api.members, enabled: !!user, retry: 0 });
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<MemberInput>(blank);
  const [created, setCreated] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () => api.invite({ ...draft, email, name }),
    onSuccess: (r) => { setCreated(r.token); setEmail(''); setName(''); setDraft(blank); void qc.invalidateQueries({ queryKey: ['invitations'] }); },
  });

  if (!user || q.isError) return <NoAccess title={t('members.title')} />;
  const actorCan = new Set(snapshot?.access.permissions ?? []);

  return (
    <>
      <Link to="/settings/access" className="back"><ChevronLeft size={18} />{t('set.access')}</Link>
      <PageHeader title={t('members.title')} sub={t('members.sub')} action={
        actorCan.has('users.manage') && <button type="button" className="btn" onClick={() => setAdding(!adding)}><UserPlus size={18} />{t('members.add')}</button>} />

      {adding && (
        <Card title={t('members.add')} className="mb">
          <form className="stack" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
            <label className="field"><span>{t('auth.name')}</span><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
            <label className="field"><span>{t('auth.email')}</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <PermissionEditor value={draft} onChange={setDraft} rooms={snapshot?.rooms ?? []} actorCan={actorCan} />
            {invite.isError && <p className="note" role="alert">{t('members.inviteFailed')}</p>}
            <button className="btn" disabled={invite.isPending}>{t('members.createInvite')}</button>
          </form>
          {created && <OneTimeLink path="/accept" token={created} hintKey="members.inviteHint" />}
        </Card>
      )}

      <div className="stack">{(q.data ?? []).map((m) => <MemberCard key={m.id} m={m} mine={m.id === user.id} />)}</div>
    </>
  );
}
