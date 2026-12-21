import { Fragment, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Copy, Mail, Share2, ShieldCheck, UserPlus, Users, KeyRound, Laptop, Lock } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ALL_PERMISSIONS, PERMISSIONS, ROLES, ROLE_DEFAULTS, ROLE_RANK, effectivePermissions, isSensitive, type Permission, type Role } from '@smart-home/shared';
import { type Member, type MemberInput, api } from '../../shared/api/client';
import { clearPrivateCache, useHome } from '../../shared/api/home';
import { useSession } from '../../shared/api/session';
import { useT } from '../../shared/i18n';
import { fmtStamp } from '../../shared/lib/format';
import { GROUPS, RANK, describeAgent, diffAccess, isDirty, levelOf, permsOf } from '../../shared/lib/access';
import { BottomSheet, Card, EmptyState, NoAccess, Pill } from '../../shared/ui';
import { SettingsGroup, SettingsRow, SettingsSubpage } from '../../shared/ui/settings';
import { UserAvatar, UserCard, UserRoleBadge, PermissionRow } from '../../shared/ui/people';
import { UnsavedGuard } from '../../shared/ui/UnsavedGuard';
import { PermissionEditor } from '../../widgets/PermissionEditor';

const blank: MemberInput = { role: 'family', grants: [], denies: [], roomIds: null, deviceAllow: [], deviceDeny: [], accessExpiresAt: null };
const useNow = () => new Date().toISOString();
/** Confirmation used for every destructive or far-reaching action: one sheet, Cancel is the first button. */
function Confirm({ title, text, action, busy, onYes, onClose, error }: { title: string; text?: string; action: string; busy?: boolean; onYes: () => void; onClose: () => void; error?: boolean }) {
  const { t } = useT();
  return (
    <BottomSheet title={title} onClose={onClose}>
      {text && <p className="muted">{text}</p>}
      {error && <p className="intg-error" role="alert">{t('acc.failed')}</p>}
      <div className="sheet-actions"><button type="button" className="btn btn-lg" onClick={onClose}>{t('sched.cancel')}</button>
        <button type="button" className="btn btn-stop btn-lg" disabled={busy} onClick={onYes}>{action}</button></div>
    </BottomSheet>
  );
}

/** Invitation and reset links are shown once. Copy always works; Share appears only where the device offers it. */
function OneTimeLink({ path, token, hintKey }: { path: string; token: string; hintKey: string }) {
  const { t } = useT();
  const url = `${location.origin}${path}?token=${token}`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="note onetime">
      <p>{t(hintKey)}</p>
      <code>{url}</code>
      <div className="actions">
        <button type="button" className="btn btn-quiet" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))}><Copy size={16} />{copied ? t('acc.copied') : t('members.copy')}</button>
        {typeof navigator.share === 'function' && <button type="button" className="btn btn-quiet" onClick={() => void navigator.share({ url }).catch(() => undefined)}><Share2 size={16} />{t('acc.share')}</button>}
      </div>
    </div>
  );
}

// ---------- Profile ----------
export function Profile() {
  const { t } = useT();
  const { user } = useSession();
  const { snapshot } = useHome();
  const nav = useNavigate();
  const qc = useQueryClient();
  if (!user) return <NoAccess title={t('profile.title')} />;
  const perms = new Set(snapshot?.access.permissions ?? []);
  return (
    <SettingsSubpage title={t('profile.title')} backTo="/more" backLabel={t('nav.more')}>
      <UserCard name={user.name} sub={<><UserRoleBadge role={user.role} /> {user.email}</>} />
      <SettingsGroup title={t('acc.account')}>
        <SettingsRow key="r" icon={ShieldCheck} title={t('acc.myRights')} to="/settings/profile/rights" testId="row-rights" />
        <SettingsRow key="s" icon={Laptop} title={t('sessions.title')} to="/settings/sessions" testId="row-sessions" />
        <SettingsRow key="p" icon={KeyRound} title={t('profile.password')} to="/settings/profile/password" />
      </SettingsGroup>
      <SettingsGroup title={t('set.home')}>
        {(perms.has('users.view') || perms.has('users.manage')) && <SettingsRow key="m" icon={Users} title={t('set.access')} to="/settings/members" testId="row-members" />}
      </SettingsGroup>
      <button type="button" className="btn btn-stop btn-lg block" onClick={async () => { await api.logout().catch(() => undefined); clearPrivateCache(); qc.clear(); qc.setQueryData(['session'], { authenticated: false, user: null }); nav('/login', { replace: true }); }}>{t('auth.signOut')}</button>
    </SettingsSubpage>
  );
}

const LEVEL_KEY = { none: 'acc.lvl.none', view: 'acc.lvl.view', control: 'acc.lvl.control' } as const;
/** Read-only view of what the server granted this session. Rooms are those the server returned, nothing is inferred from the role name. */
export function MyRights() {
  const { t, lang } = useT();
  const { user } = useSession();
  const { snapshot } = useHome();
  const lim = useQuery({ queryKey: ['my-access'], queryFn: api.myAccess, retry: 0 });
  if (!user || !snapshot) return <NoAccess title={t('acc.myRights')} />;
  const perms = new Set(snapshot.access.permissions);
  const admin = ALL_PERMISSIONS.filter((p) => ['admin', 'home'].includes(PERMISSIONS[p].group) && perms.has(p));
  return (
    <SettingsSubpage title={t('acc.myRights')} backTo="/settings/profile" backLabel={t('profile.title')}>
      <Card><UserRoleBadge role={user.role} /><p className="muted">{t(`role.${user.role}.desc`)}</p></Card>
      <SettingsGroup title={t('acc.sections')}>
        {GROUPS.map((g) => { const l = levelOf(g, perms); return <SettingsRow key={g} title={t(`permgroup.${g}`)} value={t(LEVEL_KEY[l])} />; })}
      </SettingsGroup>
      <SettingsGroup title={t('members.rooms')}>
        {snapshot.rooms.length === 0 ? <p key="e" className="muted">{t('acc.noRooms')}</p> : snapshot.rooms.map((r) => <SettingsRow key={r.id} title={t(r.name)} />)}
      </SettingsGroup>
      {lim.data && (
        <SettingsGroup title={t('acc.limits')}>
          <SettingsRow title={t('acc.expiry')} value={lim.data.expiresAt ? fmtStamp(lim.data.expiresAt, lang, new Date().toISOString()) : t('acc.noExpiry')} />
          <SettingsRow title={t('acc.deviceLimits')} value={lim.data.devices.allowed + lim.data.devices.denied === 0 ? t('acc.noDeviceLimits') : t('acc.deviceCounts', { a: lim.data.devices.allowed, d: lim.data.devices.denied })} />
        </SettingsGroup>
      )}
      <Card title={t('acc.adminFns')}>{admin.length === 0 ? <p className="muted">{t('acc.none')}</p> : <ul className="plain-list">{admin.map((p) => <li key={p}>{t(`perm.${p}`)}{isSensitive(p) && <Lock size={13} aria-hidden />}</li>)}</ul>}</Card>
      <p className="muted">{t('acc.rightsNote')}</p>
    </SettingsSubpage>
  );
}

export function Password() {
  const { t } = useT();
  const { user } = useSession();
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [msg, setMsg] = useState<'ok' | 'err' | ''>('');
  if (!user) return <NoAccess title={t('profile.password')} />;
  const change = async () => { try { await api.changePassword(oldPw, newPw); setMsg('ok'); setOldPw(''); setNewPw(''); } catch { setMsg('err'); } };
  return (
    <SettingsSubpage title={t('profile.password')} backTo="/settings/profile" backLabel={t('profile.title')}>
      <Card><form className="stack" onSubmit={(e) => { e.preventDefault(); void change(); }}>
        <label className="field"><span>{t('profile.oldPassword')}</span><input type="password" autoComplete="current-password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} required /></label>
        <label className="field"><span>{t('auth.newPassword')}</span><input type="password" autoComplete="new-password" minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} required /></label>
        {msg === 'ok' && <p className="muted" role="status">{t('profile.changed')}</p>}
        {msg === 'err' && <p className="intg-error" role="alert">{t('profile.changeFailed')}</p>}
        <button className="btn btn-primary btn-lg">{t('profile.change')}</button>
      </form></Card>
    </SettingsSubpage>
  );
}

// ---------- Sessions ----------
export function Sessions() {
  const { t, lang } = useT();
  const { user } = useSession();
  const qc = useQueryClient();
  const now = useNow();
  const q = useQuery({ queryKey: ['my-sessions'], queryFn: api.mySessions, enabled: !!user, retry: 0 });
  const [ask, setAsk] = useState<{ id: string } | 'others' | null>(null);
  const done = () => { setAsk(null); return qc.invalidateQueries({ queryKey: ['my-sessions'] }); };
  const end = useMutation({ mutationFn: async (target: { id: string } | 'others') => {
    // The API ends one session at a time; "the others" never includes the current one.
    const ids = target === 'others' ? (q.data ?? []).filter((s) => !s.current).map((s) => s.id) : [target.id];
    for (const id of ids) await api.revokeMySession(id);
  }, onSuccess: done, onError: () => qc.invalidateQueries({ queryKey: ['my-sessions'] }) });
  if (!user) return <NoAccess title={t('sessions.title')} />;
  const rows = q.data ?? [];
  const others = rows.filter((s) => !s.current).length;
  return (
    <SettingsSubpage title={t('sessions.title')} sub={t('sessions.sub')} backTo="/settings/profile" backLabel={t('profile.title')}>
      <div className="stack">{rows.map((s) => {
        const a = describeAgent(s.userAgent);
        return (
          <Card key={s.id} className="session-card">
            <div className="session-head"><strong>{[a.browser, a.system].filter(Boolean).join(' · ') || t('acc.unknownDevice')}</strong>
              {s.current && <Pill tone="good">{t('sessions.current')}</Pill>}</div>
            <p className="muted">{t('acc.signedIn')}: {fmtStamp(s.createdAt, lang, now)} · {t('sessions.last', { date: fmtStamp(s.lastSeenAt, lang, now) })}</p>
            {!s.current && <button type="button" className="btn btn-quiet" onClick={() => setAsk({ id: s.id })}>{t('sessions.end')}</button>}
          </Card>
        );
      })}</div>
      {others > 0 && <button type="button" className="btn btn-stop btn-lg block" onClick={() => setAsk('others')}>{t('acc.endOthers')}</button>}
      {ask && <Confirm title={t(ask === 'others' ? 'acc.endOthers' : 'acc.endOne')} text={t('acc.endHint')} action={t('sessions.end')} busy={end.isPending} error={end.isError} onClose={() => setAsk(null)} onYes={() => end.mutate(ask)} />}
    </SettingsSubpage>
  );
}

// ---------- Members ----------
const useMembers = () => { const { user } = useSession(); return useQuery({ queryKey: ['members'], queryFn: api.members, enabled: !!user, retry: 0 }); };
const sortMembers = (list: Member[]) => [...list.map((m, i) => ({ m, i }))].sort((a, b) => RANK.indexOf(a.m.role) - RANK.indexOf(b.m.role) || a.i - b.i).map((x) => x.m);

export function Members() {
  const { t, lang } = useT();
  const { user } = useSession();
  const { snapshot } = useHome();
  const q = useMembers();
  const now = useNow();
  if (!user || q.isError) return <NoAccess title={t('members.title')} />;
  const perms = new Set(snapshot?.access.permissions ?? []);
  return (
    <SettingsSubpage title={t('members.title')} backTo="/settings" backLabel={t('nav.settings')}>
      {perms.has('users.manage') && <Link to="/settings/members/invite" className="btn btn-primary btn-lg block" data-testid="invite"><UserPlus size={18} />{t('members.add')}</Link>}
      <SettingsGroup title={t('set.members')}>
        {sortMembers(q.data ?? []).map((m) => (
          <SettingsRow key={m.id} lead={<UserAvatar name={m.name} />} title={m.name} testId={`member-${m.email}`}
            sub={[t(`role.${m.role}`), m.id === user.id ? t('acc.you') : '', m.status === 'blocked' ? t('members.blocked') : '', m.id !== user.id && m.lastLoginAt ? t('members.lastLogin', { date: fmtStamp(m.lastLoginAt, lang, now) }) : ''].filter(Boolean).join(' · ')}
            to={m.id === user.id ? '/settings/profile' : `/settings/members/${m.id}`} />
        ))}
      </SettingsGroup>
      <SettingsGroup title={t('acc.manage')}>
        {perms.has('users.manage') && <SettingsRow key="i" icon={Mail} title={t('invitations.title')} to="/settings/invitations" />}
        {perms.has('users.view') && <SettingsRow key="r" icon={ShieldCheck} title={t('roles.title')} to="/settings/roles" />}
      </SettingsGroup>
    </SettingsSubpage>
  );
}

const scopeSummary = (m: Member, rooms: number, t: (k: string, v?: Record<string, string | number>) => string) =>
  m.roomIds === null ? t('acc.scope.all') : t('acc.scope.n', { n: m.roomIds.length }) + (m.deviceAllow.length || m.deviceDeny.length ? ` · ${t('acc.scope.devs', { a: m.deviceAllow.length, d: m.deviceDeny.length })}` : '') + (rooms === 0 ? '' : '');

export function MemberAccess() {
  const { t, lang } = useT();
  const { id } = useParams();
  const { user } = useSession();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const q = useMembers();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<'block' | 'revoke' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const nav = useNavigate();
  const after = () => qc.invalidateQueries({ queryKey: ['members'] });
  const block = useMutation({ mutationFn: (m: Member) => api.blockMember(m.id, m.status === 'active'), onSuccess: () => { setAsk(null); return after(); } });
  const revoke = useMutation({ mutationFn: (m: Member) => api.revokeMember(m.id), onSuccess: async () => { await after(); nav('/settings/members'); } });
  const reset = useMutation({ mutationFn: (m: Member) => api.memberResetLink(m.id), onSuccess: (r) => setLink(r.token) });
  const m = q.data?.find((x) => x.id === id);
  if (!user || q.isError || (q.isSuccess && !m)) return <NoAccess title={t('members.title')} />;
  if (!m) return null;
  const perms = new Set(snapshot?.access.permissions ?? []);
  const editable = perms.has('users.manage') && m.id !== user.id && ROLE_RANK[m.role] < ROLE_RANK[user.role];
  const eff = effectivePermissions(m);
  const mem: MemberInput = { ...m, role: m.role as MemberInput['role'] };
  return (
    <SettingsSubpage title={t('acc.memberTitle')} backTo="/settings/members" backLabel={t('members.title')}>
      <UserCard name={m.name} sub={<><UserRoleBadge role={m.role} /> {m.status === 'blocked' && <Pill tone="warn">{t('members.blocked')}</Pill>}</>} />
      <SettingsGroup title={t('acc.access')}>
        <SettingsRow key="r" icon={Users} title={t('members.role')} value={t(`role.${m.role}`)} />
        <SettingsRow key="s" icon={Laptop} title={t('acc.roomsDevices')} value={scopeSummary(m, snapshot?.rooms.length ?? 0, t)} />
        {m.accessExpiresAt && <SettingsRow key="e" title={t('members.expires')} value={fmtStamp(m.accessExpiresAt, lang, now)} />}
      </SettingsGroup>
      <SettingsGroup title={t('acc.individual')}>
        {GROUPS.map((g) => {
          const all = permsOf(g), on = all.filter((p) => eff.has(p)).length;
          const changed = all.some((p) => eff.has(p) !== ROLE_DEFAULTS[m.role].includes(p));
          return <SettingsRow key={g} title={t(`permgroup.${g}`)} sub={changed ? t('acc.changed') : undefined} value={t('acc.nOfM', { n: on, m: all.length })} onClick={() => setOpen(g)} testId={`pg-${g}`} />;
        })}
      </SettingsGroup>
      {editable && <Link to={`/settings/members/${m.id}/edit`} className="btn btn-primary btn-lg block" data-testid="edit-access">{t('acc.edit')}</Link>}
      {!editable && <p className="muted">{t(m.id === user.id ? 'members.itsYou' : m.role === 'owner' ? 'members.ownerLocked' : 'acc.readOnly')}</p>}
      {editable && (
        <SettingsGroup title={t('acc.actions')}>
          <SettingsRow key="a" title={t(m.status === 'active' ? 'members.block' : 'members.unblock')} onClick={() => setAsk('block')} />
          <SettingsRow key="b" title={t('members.resetLink')} onClick={() => reset.mutate(m)} />
          <SettingsRow key="c" danger title={t('members.revoke')} onClick={() => setAsk('revoke')} />
        </SettingsGroup>
      )}
      {link && <OneTimeLink path="/reset" token={link} hintKey="members.resetHint" />}
      {open && (
        <BottomSheet title={t(`permgroup.${open}`)} onClose={() => setOpen(null)}>
          {permsOf(open).map((p: Permission) => <PermissionRow key={p} p={p} value={mem} />)}
        </BottomSheet>
      )}
      {ask === 'block' && <Confirm title={`${t(m.status === 'active' ? 'members.block' : 'members.unblock')}: ${m.name}?`} action={t(m.status === 'active' ? 'members.block' : 'members.unblock')} busy={block.isPending} error={block.isError} onClose={() => setAsk(null)} onYes={() => block.mutate(m)} />}
      {ask === 'revoke' && <Confirm title={`${t('members.revoke')}: ${m.name}?`} text={t('members.revokeConfirm')} action={t('members.revoke')} busy={revoke.isPending} error={revoke.isError} onClose={() => setAsk(null)} onYes={() => revoke.mutate(m)} />}
    </SettingsSubpage>
  );
}

/** Editor: nothing is sent until "Save" and the summary is confirmed. A failed save keeps the draft and says so. */
export function MemberEdit() {
  const { t } = useT();
  const { id } = useParams();
  const { user } = useSession();
  const { snapshot } = useHome();
  const q = useMembers();
  const qc = useQueryClient();
  const nav = useNavigate();
  const m = q.data?.find((x) => x.id === id);
  const [draft, setDraft] = useState<MemberInput | null>(null);
  const [summary, setSummary] = useState(false);
  const [saved, setSaved] = useState(false);
  const start: MemberInput | null = m ? { ...m, role: m.role as MemberInput['role'] } : null;
  const save = useMutation({ mutationFn: () => api.updateMember(m!.id, draft!), onSuccess: async () => { setSaved(true); await qc.invalidateQueries({ queryKey: ['members'] }); nav(`/settings/members/${m!.id}`); }, onError: () => setSummary(false) });
  if (!user || q.isError || (q.isSuccess && !m)) return <NoAccess title={t('acc.edit')} />;
  if (!m || !start || !snapshot) return null; // wait for the snapshot: a direct link must not be bounced before the permissions are known
  if (!(snapshot.access.permissions.includes('users.manage') && m.id !== user.id && ROLE_RANK[m.role] < ROLE_RANK[user.role])) return <Navigate to={`/settings/members/${m.id}`} replace />;
  const cur = draft ?? start;
  const dirty = isDirty(start, cur) && !saved;
  const d = diffAccess(start, cur);
  const actorCan = new Set(snapshot.access.permissions);
  return (
    <SettingsSubpage title={t('acc.edit')} sub={m.name} backTo={`/settings/members/${m.id}`} backLabel={t('acc.memberTitle')}>
      <UnsavedGuard dirty={dirty} />
      <PermissionEditor value={cur} onChange={setDraft} rooms={snapshot.rooms} devices={snapshot.devices} actorCan={actorCan} />
      {save.isError && <p className="intg-error" role="alert">{t('members.saveFailed')}</p>}
      <div className="rf-actions">
        <button type="button" className="btn btn-primary btn-lg" disabled={!dirty || save.isPending} onClick={() => setSummary(true)}>{t('members.save')}</button>
        <button type="button" className="btn btn-ghost btn-lg" onClick={() => nav(`/settings/members/${m.id}`)}>{t('sched.cancel')}</button>
      </div>
      {summary && (
        <BottomSheet title={t('acc.summary')} onClose={() => setSummary(false)}>
          <ul className="plain-list" data-testid="summary">
            {d.roleChanged && <li>{t('members.role')}: {t(`role.${start.role}`)} → {t(`role.${cur.role}`)}</li>}
            {d.added.map((p) => <li key={`a${p}`}>+ {t(`perm.${p}`)}</li>)}{d.removed.map((p) => <li key={`r${p}`}>− {t(`perm.${p}`)}</li>)}
            {d.rooms && <li>{t('acc.sum.rooms')}</li>}{d.devices && <li>{t('acc.sum.devices')}</li>}{d.expiry && <li>{t('acc.sum.expiry')}</li>}
          </ul>
          <div className="sheet-actions"><button type="button" className="btn btn-lg" onClick={() => setSummary(false)}>{t('sched.cancel')}</button>
            <button type="button" className="btn btn-primary btn-lg" disabled={save.isPending} onClick={() => save.mutate()}>{t('members.save')}</button></div>
        </BottomSheet>
      )}
    </SettingsSubpage>
  );
}

// ---------- Invitations ----------
export function Invite() {
  const { t } = useT();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<MemberInput>(blank);
  const [created, setCreated] = useState<string | null>(null);
  const invite = useMutation({ mutationFn: () => api.invite({ ...draft, email, name }), onSuccess: (r) => { setCreated(r.token); setEmail(''); setName(''); setDraft(blank); void qc.invalidateQueries({ queryKey: ['invitations'] }); } });
  if (!snapshot) return null;
  const dirty = !created && (email !== '' || name !== '' || isDirty(blank, draft));
  return (
    <SettingsSubpage title={t('members.add')} backTo="/settings/members" backLabel={t('members.title')}>
      <UnsavedGuard dirty={dirty} />
      {created ? <OneTimeLink path="/accept" token={created} hintKey="members.inviteHint" /> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
          <Card><label className="field"><span>{t('auth.name')}</span><input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
            <label className="field"><span>{t('auth.email')}</span><input type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required /></label></Card>
          <PermissionEditor value={draft} onChange={setDraft} rooms={snapshot.rooms} devices={snapshot.devices} actorCan={new Set(snapshot.access.permissions)} />
          {invite.isError && <p className="intg-error" role="alert">{t('members.inviteFailed')}</p>}
          <div className="rf-actions"><button className="btn btn-primary btn-lg" disabled={invite.isPending}>{t('members.createInvite')}</button></div>
        </form>
      )}
    </SettingsSubpage>
  );
}

const INV_TONE = { pending: 'good', accepted: 'neutral', revoked: 'off', expired: 'off' } as const;
export function Invitations() {
  const { t, lang } = useT();
  const { user } = useSession();
  const qc = useQueryClient();
  const now = useNow();
  const q = useQuery({ queryKey: ['invitations'], queryFn: api.invitations, enabled: !!user, retry: 0 });
  const [ask, setAsk] = useState<string | null>(null);
  const revoke = useMutation({ mutationFn: (id: string) => api.revokeInvitation(id), onSuccess: () => { setAsk(null); return qc.invalidateQueries({ queryKey: ['invitations'] }); } });
  if (!user || q.isError) return <NoAccess title={t('invitations.title')} />;
  const rows = q.data ?? [];
  return (
    <SettingsSubpage title={t('invitations.title')} sub={t('invitations.sub')} backTo="/settings/members" backLabel={t('members.title')}>
      <Link className="btn btn-primary btn-lg block" to="/settings/members/invite">{t('members.add')}</Link>
      {rows.length === 0 ? <EmptyState text={t('invitations.empty')} /> : <div className="stack">{rows.map((i) => (
        <Card key={i.id} className="inv-card">
          <div className="session-head"><strong>{i.name}</strong><Pill tone={INV_TONE[i.status]}>{t(i.status === 'pending' ? 'acc.inv.active' : `invitations.${i.status}`)}</Pill></div>
          <p className="muted">{i.email}</p>
          <p className="muted"><UserRoleBadge role={i.role} /> {t(i.status === 'pending' ? 'acc.inv.until' : 'acc.inv.was')}: {fmtStamp(i.expiresAt, lang, now)}</p>
          {i.status === 'pending' && <button type="button" className="btn btn-quiet" onClick={() => setAsk(i.id)}>{t('invitations.revoke')}</button>}
        </Card>
      ))}</div>}
      {ask && <Confirm title={t('invitations.revoke')} text={t('acc.inv.revokeHint')} action={t('invitations.revoke')} busy={revoke.isPending} error={revoke.isError} onClose={() => setAsk(null)} onYes={() => revoke.mutate(ask)} />}
    </SettingsSubpage>
  );
}

// ---------- Roles ----------
export function RolesMatrix() {
  const { t } = useT();
  let lastGroup = '';
  return (
    <SettingsSubpage title={t('roles.title')} sub={t('roles.sub')} backTo="/settings/members" backLabel={t('members.title')}>
      <Card>
        <div className="table-scroll"><table className="table matrix">
          <thead><tr><th />{ROLES.map((r: Role) => <th key={r}>{t(`role.${r}`)}</th>)}</tr></thead>
          <tbody>{ALL_PERMISSIONS.map((p) => {
            const head = lastGroup !== PERMISSIONS[p].group; lastGroup = PERMISSIONS[p].group;
            return (<Fragment key={p}>
              {head && <tr className="group-row"><th colSpan={ROLES.length + 1}>{t(`permgroup.${PERMISSIONS[p].group}`)}</th></tr>}
              <tr><th>{t(`perm.${p}`)}{isSensitive(p) && ' 🔒'}</th>{ROLES.map((r) => <td key={r}>{ROLE_DEFAULTS[r].includes(p) ? '●' : '·'}</td>)}</tr></Fragment>);
          })}</tbody></table></div>
        <p className="muted mt">{t('roles.legend')}</p>
      </Card>
    </SettingsSubpage>
  );
}
