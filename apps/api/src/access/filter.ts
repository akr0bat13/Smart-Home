import { canSeeDevice, can, effectivePermissions, type AccessProfile, type Permission, type Snapshot } from '@smart-home/shared';
import type { Principal } from '../auth/service.js';

/** Visitors of the public demo get an Owner-like profile, but only inside their own throwaway sandbox. */
export const demoVisitor: Principal = {
  userId: 'demo', homeId: 'demo', sessionId: 'demo', email: '', name: 'Demo', role: 'owner',
  grants: [], denies: [], roomIds: null, deviceAllow: [], deviceDeny: [], mode: 'demo',
};

const EVENT_PERMISSION: Record<string, Permission[]> = {
  device: ['lighting.view', 'climate.view'], irrigation: ['irrigation.view'], appliance: ['appliances.view'],
  security: ['security.view'], automation: ['automations.view'], mode: ['automations.view'],
};
const canSeeKind = (p: AccessProfile, kind: string) => (EVENT_PERMISSION[kind] ?? []).some((perm) => can(p, perm));

/** Removes everything the caller may not see. Runs on every response that carries home state. */
export function filterSnapshot(full: Omit<Snapshot, 'access'>, p: Principal, isDemoVisitor: boolean): Snapshot {
  const devices = full.devices.filter((d) => canSeeDevice(p, d));
  const roomIds = new Set(devices.map((d) => d.roomId));
  if (p.role === 'owner' || p.roomIds === null) full.rooms.forEach((r) => (can(p, 'rooms.manage') ? roomIds.add(r.id) : undefined));
  return {
    ...full,
    access: { role: p.role, permissions: [...effectivePermissions(p)], isDemoVisitor },
    devices,
    rooms: full.rooms.filter((r) => roomIds.has(r.id)),
    energy: can(p, 'energy.view') ? full.energy : null,
    weather: can(p, 'irrigation.view') ? full.weather : null,
    security: can(p, 'security.view') ? full.security : null,
    automations: can(p, 'automations.view') ? full.automations.filter((a) => a.category !== 'security' || can(p, 'security.view')) : [],
    notifications: full.notifications.filter((n) => canSeeKind(p, n.kind)),
    events: full.events.filter((e) => canSeeKind(p, e.kind)),
    integrations: can(p, 'integrations.view') ? full.integrations : [],
  };
}
