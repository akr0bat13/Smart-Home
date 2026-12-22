import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { PERMISSIONS, ROLE_DEFAULTS, effectivePermissions, isSensitive, type Permission } from '@smart-home/shared';
import type { MemberInput } from '../api/client';
import { useT } from '../i18n';
import { type Override, overrideOf, setOverride } from '../lib/access';
import { Pill } from '.';

export function UserAvatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  return <span className={`avatar${size === 'lg' ? ' big-avatar' : ''}`} aria-hidden>{(name.trim()[0] ?? '?').toUpperCase()}</span>;
}

export function UserRoleBadge({ role }: { role: string }) {
  const { t } = useT();
  return <Pill tone={role === 'owner' ? 'good' : 'neutral'}>{t(`role.${role}`)}</Pill>;
}

/** Avatar, name and a free second line. Used for the profile header and the access screen. */
export function UserCard({ name, sub }: { name: string; sub?: ReactNode }) {
  return <div className="card user-card"><UserAvatar name={name} size="lg" /><div className="user-card-text"><h2>{name}</h2>{sub && <p className="muted">{sub}</p>}</div></div>;
}

/** Plain-language status of one permission for a given member (view mode). */
export function permissionStatusKey(p: Permission, m: Pick<MemberInput, 'role' | 'grants' | 'denies'>) {
  const o = overrideOf(p, m), on = effectivePermissions(m).has(p);
  return o === 'allow' ? 'acc.allowed' : o === 'deny' ? 'acc.denied' : on ? 'acc.byRole.yes' : 'acc.byRole.no';
}

/** One permission: label with the lock for sensitive ones, then either its status or a three-way choice (by role / allow / deny). */
export function PermissionRow({ p, value, onChange, canGrant = true }: { p: Permission; value: MemberInput; onChange?: (v: MemberInput) => void; canGrant?: boolean }) {
  const { t } = useT();
  const o = overrideOf(p, value);
  const inRole = ROLE_DEFAULTS[value.role].includes(p);
  return (
    <div className="prow">
      <span className="prow-name">{t(`perm.${p}`)}{isSensitive(p) && <Lock size={13} aria-label={t('members.sensitive')} />}</span>
      {onChange ? (
        <select className="prow-select" aria-label={t(`perm.${p}`)} value={o} onChange={(e) => onChange(setOverride(value, p, e.target.value as Override))}>
          <option value="role">{t('acc.opt.role')} · {t(inRole ? 'acc.yes' : 'acc.no')}</option>
          <option value="allow" disabled={inRole || (!canGrant && o !== 'allow')}>{t('acc.opt.allow')}</option>
          <option value="deny" disabled={!inRole}>{t('acc.opt.deny')}</option>
        </select>
      ) : <span className={`prow-status${o === 'deny' ? ' is-deny' : ''}`}>{t(permissionStatusKey(p, value))}</span>}
    </div>
  );
}

export const permissionLabel = (p: string) => (p in PERMISSIONS ? `perm.${p}` : p);
