import { type Permission, effectivePermissions, type Role } from '@smart-home/shared';

export type PushCategory = 'security_alarm' | 'siren' | 'automation_error' | 'automation_missed' | 'automation_ok' | 'washer_done' | 'fridge' | 'connection';
/** Who may receive a category (the same permission that shows the data in the app), whether it is on by default, and the Android channel. */
export const CATEGORIES: Record<PushCategory, { perm: Permission; on: boolean; channel: 'security' | 'info' }> = {
  security_alarm: { perm: 'security.view', on: true, channel: 'security' }, siren: { perm: 'security.view', on: true, channel: 'security' },
  automation_error: { perm: 'irrigation.view', on: true, channel: 'info' }, automation_missed: { perm: 'irrigation.view', on: true, channel: 'info' }, automation_ok: { perm: 'irrigation.view', on: false, channel: 'info' },
  washer_done: { perm: 'appliances.view', on: true, channel: 'info' }, fridge: { perm: 'appliances.view', on: true, channel: 'info' },
  connection: { perm: 'integrations.view', on: true, channel: 'info' },
};
export interface PushMsg { category: PushCategory; title: string; body: string; link: string; key: string }
export interface Recipient { userId: string; role: Role; grants: string[]; denies: string[]; categories: Partial<Record<PushCategory, boolean>>; hideOnLock: boolean }

/** RBAC is checked on every send, so a changed role or revoked right applies at once; a switched-off category is never sent. */
export const wants = (r: Recipient, c: PushCategory) =>
  effectivePermissions({ role: r.role, grants: r.grants, denies: r.denies }).has(CATEGORIES[c].perm) && (r.categories[c] ?? CATEGORIES[c].on);
/** Lock screen text: with "hide details" on, only the category is visible there; the details open inside the app. */
export const lockText = (m: PushMsg, hide: boolean) => (hide ? { title: 'Smart Home', body: m.category === 'security_alarm' || m.category === 'siren' ? 'Событие безопасности' : 'Новое событие' } : { title: m.title, body: m.body });
