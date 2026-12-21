import {
  ALL_PERMISSIONS, PERMISSIONS, ROLE_DEFAULTS, effectivePermissions, isSensitive, type Permission, type Role, type Room,
} from '@smart-home/shared';
import { Lock } from 'lucide-react';
import type { MemberInput } from '../shared/api/client';
import { useT } from '../shared/i18n';
import { Segmented } from '../shared/ui';

const ASSIGNABLE: MemberInput['role'][] = ['admin', 'family', 'guest', 'viewer'];
const GROUPS = ['lighting', 'climate', 'appliances', 'energy', 'irrigation', 'security', 'automations', 'home', 'admin'] as const;

const toLocal = (iso: string | null) => (iso ? iso.slice(0, 16) : '');

/**
 * Role + rooms + expiry + permission checkboxes. Checkboxes edit only the difference from the role defaults,
 * so nobody has to touch technical permission ids. Actors can only switch on what they hold themselves.
 */
export function PermissionEditor({ value, onChange, rooms, actorCan }: {
  value: MemberInput; onChange: (v: MemberInput) => void; rooms: Room[]; actorCan: Set<string>;
}) {
  const { t } = useT();
  const eff = effectivePermissions({ role: value.role, grants: value.grants, denies: value.denies });

  const toggle = (p: Permission) => {
    const isDefault = ROLE_DEFAULTS[value.role].includes(p);
    if (eff.has(p)) onChange({ ...value, grants: value.grants.filter((x) => x !== p), denies: isDefault ? [...value.denies, p] : value.denies });
    else onChange({ ...value, denies: value.denies.filter((x) => x !== p), grants: isDefault ? value.grants : [...value.grants, p] });
  };
  const toggleRoom = (id: string) => {
    const cur = value.roomIds ?? [];
    onChange({ ...value, roomIds: cur.includes(id) ? cur.filter((r) => r !== id) : [...cur, id] });
  };

  return (
    <div className="stack">
      <div className="ctl-row">
        <span className="ctl-label">{t('members.role')}</span>
        <Segmented<Role> label={t('members.role')} value={value.role} options={ASSIGNABLE.map((r) => ({ value: r, label: t(`role.${r}`) }))}
          onChange={(role) => onChange({ ...value, role: role as MemberInput['role'], grants: [], denies: [], roomIds: role === 'guest' || role === 'viewer' ? (value.roomIds ?? []) : value.roomIds })} />
      </div>
      <p className="muted">{t(`role.${value.role}.desc`)}</p>

      <fieldset className="fieldset">
        <legend>{t('members.rooms')}</legend>
        <label className="check"><input type="checkbox" checked={value.roomIds === null} onChange={(e) => onChange({ ...value, roomIds: e.target.checked ? null : [] })} />{t('members.allRooms')}</label>
        {value.roomIds !== null && (
          <div className="checks">{rooms.map((r) => (
            <label key={r.id} className="check"><input type="checkbox" checked={value.roomIds!.includes(r.id)} onChange={() => toggleRoom(r.id)} />{t(r.name)}</label>
          ))}</div>
        )}
      </fieldset>

      <label className="field"><span>{t('members.expires')}</span>
        <input type="datetime-local" value={toLocal(value.accessExpiresAt)} onChange={(e) => onChange({ ...value, accessExpiresAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        <small className="muted">{t('members.expiresHint')}</small></label>

      {GROUPS.map((g) => (
        <fieldset key={g} className="fieldset">
          <legend>{t(`permgroup.${g}`)}</legend>
          <div className="checks">{ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].group === g).map((p) => (
            <label key={p} className="check">
              <input type="checkbox" checked={eff.has(p)} disabled={!eff.has(p) && !actorCan.has(p)} onChange={() => toggle(p)} />
              {t(`perm.${p}`)}{isSensitive(p) && <Lock size={13} aria-label={t('members.sensitive')} />}
            </label>
          ))}</div>
        </fieldset>
      ))}
    </div>
  );
}
