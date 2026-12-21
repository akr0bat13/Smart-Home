import { ROLE_DEFAULTS, effectivePermissions, type Permission, type Role, type Room, type Device } from '@smart-home/shared';
import type { MemberInput } from '../shared/api/client';
import { useT } from '../shared/i18n';
import { GROUPS, permsOf } from '../shared/lib/access';
import { Segmented } from '../shared/ui';
import { PermissionRow } from '../shared/ui/people';

const ASSIGNABLE: MemberInput['role'][] = ['admin', 'family', 'guest', 'viewer'];
const toLocal = (iso: string | null) => (iso ? iso.slice(0, 16) : '');

/** Which rooms and devices the person may use: everything, chosen rooms, plus single devices allowed or denied (deny beats allow). */
export function AccessScopeSelector({ value, onChange, rooms, devices }: { value: MemberInput; onChange: (v: MemberInput) => void; rooms: Room[]; devices: Device[] }) {
  const { t } = useT();
  const all = value.roomIds === null;
  const toggleRoom = (id: string) => { const cur = value.roomIds ?? []; onChange({ ...value, roomIds: cur.includes(id) ? cur.filter((r) => r !== id) : [...cur, id] }); };
  const state = (id: string) => (value.deviceDeny.includes(id) ? 'deny' : value.deviceAllow.includes(id) ? 'allow' : 'room');
  const setDevice = (id: string, s: string) => onChange({ ...value, deviceAllow: [...value.deviceAllow.filter((x) => x !== id), ...(s === 'allow' ? [id] : [])], deviceDeny: [...value.deviceDeny.filter((x) => x !== id), ...(s === 'deny' ? [id] : [])] });
  return (
    <div className="stack">
      <Segmented<'all' | 'some'> label={t('members.rooms')} value={all ? 'all' : 'some'} options={[{ value: 'all', label: t('acc.scope.all') }, { value: 'some', label: t('acc.scope.some') }]}
        onChange={(v) => onChange({ ...value, roomIds: v === 'all' ? null : [] })} />
      <p className="muted">{t(all ? 'acc.scope.allHint' : 'acc.scope.someHint')}</p>
      {rooms.map((r) => {
        const own = devices.filter((d) => d.roomId === r.id);
        return (
          <details key={r.id} className="scope-room">
            <summary>
              {!all && <input type="checkbox" aria-label={t(r.name)} checked={value.roomIds!.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleRoom(r.id)} />}
              <span>{t(r.name)}</span><span className="muted">{own.length}</span>
            </summary>
            {own.map((d) => (
              <div key={d.id} className="prow"><span className="prow-name">{t(d.name)}</span>
                <select className="prow-select" aria-label={t(d.name)} value={state(d.id)} onChange={(e) => setDevice(d.id, e.target.value)}>
                  <option value="room">{t('acc.dev.room')}</option><option value="allow">{t('acc.opt.allow')}</option><option value="deny">{t('acc.opt.deny')}</option>
                </select></div>
            ))}
          </details>
        );
      })}
    </div>
  );
}

/** Role, rooms and devices, expiry, and permissions by category. Permissions edit only the difference from the role, so no technical ids appear. */
export function PermissionEditor({ value, onChange, rooms, devices, actorCan }: { value: MemberInput; onChange: (v: MemberInput) => void; rooms: Room[]; devices: Device[]; actorCan: Set<string> }) {
  const { t } = useT();
  const eff = effectivePermissions(value);
  return (
    <div className="stack">
      <section className="card"><h2 className="sub-title">{t('members.role')}</h2>
        <Segmented<Role> label={t('members.role')} value={value.role} options={ASSIGNABLE.map((r) => ({ value: r, label: t(`role.${r}`) }))}
          onChange={(role) => onChange({ ...value, role: role as MemberInput['role'], grants: [], denies: [], roomIds: role === 'guest' || role === 'viewer' ? (value.roomIds ?? []) : value.roomIds })} />
        <p className="muted">{t(`role.${value.role}.desc`)}</p></section>
      <section className="card"><h2 className="sub-title">{t('acc.roomsDevices')}</h2>
        <AccessScopeSelector value={value} onChange={onChange} rooms={rooms} devices={devices} />
        <label className="field"><span>{t('members.expires')}</span>
          <input type="datetime-local" value={toLocal(value.accessExpiresAt)} onChange={(e) => onChange({ ...value, accessExpiresAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
          <small className="muted">{t('members.expiresHint')}</small></label></section>
      <section className="card"><h2 className="sub-title">{t('acc.individual')}</h2><p className="muted">{t('acc.individualHint')}</p>
        {GROUPS.map((g) => (
          <details key={g} className="pgroup" open={permsOf(g).some((p) => eff.has(p) !== ROLE_DEFAULTS[value.role].includes(p))}>
            <summary>{t(`permgroup.${g}`)}</summary>
            {permsOf(g).map((p: Permission) => <PermissionRow key={p} p={p} value={value} onChange={onChange} canGrant={actorCan.has(p)} />)}
          </details>
        ))}</section>
    </div>
  );
}
