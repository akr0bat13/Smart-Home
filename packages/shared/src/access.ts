import type { DeviceType } from './index.js';

/**
 * Permission = `<area>.<action>`. Anything not listed here is denied.
 * Actions: view, control (operate), configure (change settings), manage (add/remove).
 * `sensitive` permissions guard the security system and accounts; no role below Owner has them by default.
 */
export const PERMISSIONS = {
  'lighting.view': { group: 'lighting' }, 'lighting.control': { group: 'lighting' },
  'climate.view': { group: 'climate' }, 'climate.control': { group: 'climate' },
  'appliances.view': { group: 'appliances' }, 'appliances.control': { group: 'appliances' },
  'energy.view': { group: 'energy' },
  'irrigation.view': { group: 'irrigation' }, 'irrigation.control': { group: 'irrigation' }, 'irrigation.configure': { group: 'irrigation' },
  'irrigation.start': { group: 'irrigation' }, 'irrigation.duration': { group: 'irrigation' }, 'irrigation.weather': { group: 'irrigation' }, 'irrigation.analytics': { group: 'irrigation' }, 'irrigation.stop': { group: 'irrigation' }, 'irrigation.schedule': { group: 'irrigation' },
  'irrigation.schedule.view': { group: 'irrigation' }, 'irrigation.schedule.manage': { group: 'irrigation' }, 'irrigation.weather.view': { group: 'irrigation' }, 'irrigation.weather.manage': { group: 'irrigation' },
  'fridge.temperature': { group: 'appliances' }, 'fridge.mode': { group: 'appliances' },
  'washer.settings': { group: 'appliances' }, 'washer.stop': { group: 'appliances', sensitive: true }, 'washer.start': { group: 'appliances', sensitive: true }, 'washer.delay': { group: 'appliances', sensitive: true },
  'sensors.view': { group: 'security' },
  'cameras.view': { group: 'security', sensitive: true }, 'cameras.control': { group: 'security', sensitive: true },
  'security.view': { group: 'security', sensitive: true }, 'security.arm': { group: 'security', sensitive: true },
  'security.disarm': { group: 'security', sensitive: true }, 'security.configure': { group: 'security', sensitive: true },
  'siren.control': { group: 'security', sensitive: true },
  'automations.view': { group: 'automations' }, 'automations.execute': { group: 'automations' }, 'automations.manage': { group: 'automations' },
  'rooms.manage': { group: 'home' }, 'devices.manage': { group: 'home' }, 'settings.manage': { group: 'home' },
  'integrations.view': { group: 'admin' }, 'integrations.manage': { group: 'admin', sensitive: true },
  'users.view': { group: 'admin', sensitive: true }, 'users.manage': { group: 'admin', sensitive: true },
  'audit.view': { group: 'admin', sensitive: true },
} as const satisfies Record<string, { group: string; sensitive?: boolean }>;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
export const isPermission = (p: string): p is Permission => p in PERMISSIONS;
export const isSensitive = (p: Permission) => 'sensitive' in PERMISSIONS[p];

export type Role = 'owner' | 'admin' | 'family' | 'guest' | 'viewer';
export const ROLES: Role[] = ['owner', 'admin', 'family', 'guest', 'viewer'];
/** A user may only manage users of strictly lower rank. Guest and Viewer are peers. */
export const ROLE_RANK: Record<Role, number> = { owner: 4, admin: 3, family: 2, guest: 1, viewer: 1 };

const viewAll: Permission[] = ['lighting.view', 'climate.view', 'appliances.view', 'energy.view', 'irrigation.view', 'sensors.view'];
export const ROLE_DEFAULTS: Record<Role, Permission[]> = {
  owner: ALL_PERMISSIONS,
  admin: [
    ...viewAll, 'lighting.control', 'climate.control', 'appliances.control', 'irrigation.control', 'irrigation.configure',
    'irrigation.start', 'irrigation.stop', 'irrigation.duration', 'irrigation.schedule', 'irrigation.weather', 'irrigation.analytics', 'irrigation.schedule.view', 'irrigation.schedule.manage', 'irrigation.weather.view', 'irrigation.weather.manage', 'fridge.temperature', 'fridge.mode', 'washer.settings', 'washer.stop',
    'automations.view', 'automations.execute', 'automations.manage', 'rooms.manage', 'devices.manage', 'settings.manage',
    'integrations.view', 'integrations.manage',
  ],
  family: [...viewAll, 'irrigation.schedule.view', 'irrigation.weather.view', 'lighting.control', 'climate.control', 'appliances.control', 'irrigation.control', 'irrigation.stop', 'fridge.temperature', 'fridge.mode', 'automations.view', 'automations.execute'],
  guest: ['lighting.view', 'lighting.control', 'climate.view', 'climate.control'],
  viewer: viewAll,
};

export interface AccessProfile {
  role: Role;
  grants: string[];
  denies: string[];
  /** null = every room */
  roomIds: string[] | null;
  deviceAllow: string[];
  deviceDeny: string[];
}

/** (role defaults + individual grants) minus individual denies. Owner is never restricted. */
export function effectivePermissions(p: Pick<AccessProfile, 'role' | 'grants' | 'denies'>): Set<Permission> {
  if (p.role === 'owner') return new Set(ALL_PERMISSIONS);
  const set = new Set<Permission>([...ROLE_DEFAULTS[p.role], ...p.grants.filter(isPermission)]);
  p.denies.forEach((d) => set.delete(d as Permission));
  return set;
}

export const can = (p: AccessProfile, permission: Permission) => effectivePermissions(p).has(permission);

type DeviceRef = { id: string; deviceType: DeviceType; roomId: string };
const AREA: Record<DeviceType, [Permission, Permission]> = {
  light: ['lighting.view', 'lighting.control'],
  ac: ['climate.view', 'climate.control'],
  washer: ['appliances.view', 'appliances.control'],
  fridge: ['appliances.view', 'appliances.control'],
  irrigation: ['irrigation.view', 'irrigation.control'],
  camera: ['cameras.view', 'cameras.control'],
  door_sensor: ['sensors.view', 'security.configure'],
  siren: ['sensors.view', 'siren.control'], // viewing only for now; the control permission is the existing sensitive one
};
export const devicePermission = (type: DeviceType, action: 'view' | 'control') => AREA[type][action === 'view' ? 0 : 1];

/** Room scope and per-device overrides. Deny beats allow. */
export function inScope(p: AccessProfile, d: DeviceRef) {
  if (p.role === 'owner') return true;
  if (p.deviceDeny.includes(d.id)) return false;
  return p.roomIds === null || p.roomIds.includes(d.roomId) || p.deviceAllow.includes(d.id);
}
export const canSeeDevice = (p: AccessProfile, d: DeviceRef) => inScope(p, d) && can(p, devicePermission(d.deviceType, 'view'));
export const canControlDevice = (p: AccessProfile, d: DeviceRef) => canSeeDevice(p, d) && can(p, devicePermission(d.deviceType, 'control'));
