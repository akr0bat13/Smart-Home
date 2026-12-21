import { ALL_PERMISSIONS, PERMISSIONS, ROLE_DEFAULTS, effectivePermissions, type Permission, type Role } from '@smart-home/shared';
import type { MemberInput } from '../api/client';

export const GROUPS = ['lighting', 'climate', 'appliances', 'energy', 'irrigation', 'security', 'automations', 'home', 'admin'] as const;
export type Group = (typeof GROUPS)[number];
export const permsOf = (g: string) => ALL_PERMISSIONS.filter((p) => PERMISSIONS[p].group === g);
export const RANK: Role[] = ['owner', 'admin', 'family', 'guest', 'viewer'];

type Prof = Pick<MemberInput, 'role' | 'grants' | 'denies'>;
export type Override = 'role' | 'allow' | 'deny';
/** Where a permission comes from. "allow" and "deny" exist only when they differ from the role, so inheriting is never mistaken for a decision. */
export const overrideOf = (p: Permission, m: Prof): Override => (m.denies.includes(p) && ROLE_DEFAULTS[m.role].includes(p) ? 'deny' : m.grants.includes(p) && !ROLE_DEFAULTS[m.role].includes(p) ? 'allow' : 'role');
export function setOverride(m: MemberInput, p: Permission, o: Override): MemberInput {
  const grants = m.grants.filter((x) => x !== p), denies = m.denies.filter((x) => x !== p);
  const inRole = ROLE_DEFAULTS[m.role].includes(p);
  if (o === 'allow' && !inRole) grants.push(p);
  if (o === 'deny' && inRole) denies.push(p);
  return { ...m, grants, denies };
}
export const allowed = (p: Permission, m: Prof) => effectivePermissions(m).has(p);

/** How much of a category the person can do: none, look only, or operate. */
export function levelOf(group: string, perms: Set<string>): 'none' | 'view' | 'control' {
  const mine = permsOf(group).filter((p) => perms.has(p));
  return mine.length === 0 ? 'none' : mine.every((p) => p.endsWith('.view') || p.endsWith('.schedule.view') || p.endsWith('.weather.view')) ? 'view' : 'control';
}

/** Short ids for the change summary shown before saving. */
export function diffAccess(a: MemberInput, b: MemberInput) {
  const before = effectivePermissions(a), after = effectivePermissions(b);
  return {
    roleChanged: a.role !== b.role,
    added: ALL_PERMISSIONS.filter((p) => after.has(p) && !before.has(p)),
    removed: ALL_PERMISSIONS.filter((p) => before.has(p) && !after.has(p)),
    rooms: JSON.stringify(a.roomIds) !== JSON.stringify(b.roomIds),
    devices: JSON.stringify([a.deviceAllow, a.deviceDeny]) !== JSON.stringify([b.deviceAllow, b.deviceDeny]),
    expiry: a.accessExpiresAt !== b.accessExpiresAt,
  };
}
export const isDirty = (a: MemberInput, b: MemberInput) => JSON.stringify(a) !== JSON.stringify(b);

const BROWSERS: [RegExp, string][] = [[/Edg\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari']];
const SYSTEMS: [RegExp, string][] = [[/Android/, 'Android'], [/iPhone|iPad|iOS/, 'iOS'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'macOS'], [/Linux/, 'Linux']];
/** Browser and system only when the user agent says so; otherwise null (never a guessed model or place). */
export function describeAgent(ua: string | null): { browser: string | null; system: string | null } {
  const hit = (list: [RegExp, string][]) => list.find(([re]) => re.test(ua ?? ''))?.[1] ?? null;
  return { browser: hit(BROWSERS), system: hit(SYSTEMS) };
}
