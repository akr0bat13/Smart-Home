import { z } from 'zod';

/** Seeded names/messages are i18n keys; user-entered names are free text. */
export type I18nParams = Record<string, string | number>;

export type DeviceType =
  | 'light' | 'ac' | 'door_sensor' | 'camera' | 'irrigation' | 'fridge' | 'washer' | 'siren';
export type StateAccuracy = 'confirmed' | 'assumed' | 'unknown';
export type ConnectionType = 'cloud' | 'local' | 'infrared' | 'demo';
export type Availability = 'online' | 'offline' | 'not_connected';
export type IntegrationId =
  | 'demo' | 'lifesmart' | 'tcl' | 'xiaomi' | 'tuya' | 'solarcloud' | 'homeassistant';
export type HomeMode = 'home' | 'away' | 'night';

export interface Device {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  deviceType: DeviceType;
  roomId: string;
  integrationId: IntegrationId;
  /** Ecosystem this device will use once live integrations exist. */
  plannedIntegrationId: IntegrationId;
  capabilities: string[];
  state: Record<string, unknown>;
  availability: Availability;
  lastSeen: string;
  stateAccuracy: StateAccuracy;
  connectionType: ConnectionType;
  isDemo: boolean;
  /** When the device itself last changed (not when we last looked). */
  /** Last time the gateway delivered data; the connection may be lost since (stale). */
  syncedAt?: string;
  stale?: boolean;
}

export interface Room { id: string; name: string }

export interface EnergySnapshot {
  generationKw: number;
  consumptionKw: number;
  importKw: number;
  exportKw: number;
  today: { generationKwh: number; consumptionKwh: number; importKwh: number; exportKwh: number };
  month: { generationKwh: number; consumptionKwh: number; costThb: number };
  hourly: { hour: number; generationKw: number | null; consumptionKw: number | null }[];
  daily: { date: string; generationKwh: number; consumptionKwh: number }[];
  /** Always null in v0.1: a battery is not confirmed for this home. */
  battery: null;
}

export interface WeatherSnapshot {
  current: { tempC: number; condition: string };
  forecast: { date: string; tempMaxC: number; tempMinC: number; rainPct: number; condition: string }[];
}

export interface Automation {
  id: string;
  name: string;
  trigger: string;
  conditions: string[];
  actions: string[];
  schedule: string | null;
  /** Comfort scenarios never touch the security system; security ones need security permissions. */
  category: 'comfort' | 'security';
  enabled: boolean;
  history: { at: string; result: string }[];
}

export interface Notification {
  id: string; kind: string; at: string; level: 'info' | 'warning'; key: string; params?: I18nParams; read: boolean;
}
export interface HomeEvent { id: string; at: string; kind: string; key: string; params?: I18nParams }

export interface IntegrationStatus {
  id: IntegrationId; name: string; status: 'demo' | 'not_connected' | 'connected' | 'error'; connectionType: ConnectionType;
  /** Last complete snapshot read from the gateway. */
  lastSyncAt?: string | null;
}

export type ProviderStatus = 'not_connected' | 'connecting' | 'connected' | 'auth_required' | 'error' | 'pending_approval';
/** One vendor account of the home. Credentials are never part of it. */
export interface ProviderConnection {
  id: Exclude<IntegrationId, 'demo'>; account: string; status: ProviderStatus;
  deviceCount: number; lastSyncAt: string | null; error: string | null; hasCredentials: boolean;
}

export interface SecurityState { armed: boolean; siren: boolean }

/** What the caller may see: fields are null or empty when the caller lacks the permission. */
export interface Snapshot {
  appMode: 'demo' | 'live';
  liveAvailable: boolean;
  serverTime: string;
  access: { role: string; permissions: string[] };
  homeMode: HomeMode;
  rooms: Room[];
  devices: Device[];
  energy: EnergySnapshot | null;
  weather: WeatherSnapshot | null;
  security: SecurityState | null;
  automations: Automation[];
  notifications: Notification[];
  events: HomeEvent[];
  integrations: IntegrationStatus[];
  /** Live mode only: groups of real commands the owner switched on. */
  liveCommands?: string[];
  /** Live mode, only with devices.manage: every room a device can be moved to. */
  roomOptions?: { id: string; name: string }[];
  /** Longest irrigation run the server accepts (IRRIGATION_MAX_MIN). */
  irrigationMaxMin?: number;
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('power'), on: z.boolean() }),
  z.object({ type: z.literal('brightness'), value: z.number().int().min(1).max(100) }),
  z.object({ type: z.literal('target_temp'), value: z.number().int().min(16).max(30) }),
  z.object({ type: z.literal('mode'), value: z.enum(['cool', 'dry', 'fan', 'auto', 'heat']) }),
  z.object({ type: z.literal('fan'), value: z.enum(['auto', 'low', 'medium', 'high']) }),
  z.object({ type: z.literal('swing'), on: z.boolean() }),
  z.object({ type: z.literal('schedule'), enabled: z.boolean(), on: hhmm, off: hhmm }),
  z.object({ type: z.literal('privacy'), on: z.boolean() }),
  z.object({ type: z.literal('simulate_door'), open: z.boolean() }),
  z.object({
    type: z.literal('fridge_temp'),
    fridge: z.number().int().min(1).max(8),
    freezer: z.number().int().min(-24).max(-14),
  }),
  z.object({ type: z.literal('fridge_mode'), value: z.enum(['normal', 'eco', 'vacation']) }),
  z.object({
    type: z.literal('washer_start'),
    program: z.enum(['cotton', 'quick', 'wash_dry']),
  }),
  z.object({ type: z.literal('washer_stop') }),
  z.object({
    type: z.literal('zone_run'),
    zoneId: z.string().min(1).max(40),
    minutes: z.number().int().min(1).max(60),
  }),
  z.object({ type: z.literal('zone_stop'), zoneId: z.string().min(1).max(40) }),
  z.object({
    type: z.literal('irrigation_schedule'),
    enabled: z.boolean(),
    time: hhmm,
    minutes: z.number().int().min(1).max(60),
  }),
]);
export type Command = z.infer<typeof commandSchema>;

export const roomNameSchema = z.object({ name: z.string().trim().min(1).max(40) });
export const deviceRoomSchema = z.object({ roomId: z.string().min(1).max(40) });
export const homeModeSchema = z.object({ mode: z.enum(['home', 'away', 'night']) });
export const quickActionSchema = z.enum(['lights_off', 'ac_off', 'home', 'away', 'night']);
export const appModeSchema = z.object({ mode: z.enum(['demo', 'live']) });
const roleAssignable = z.enum(['admin', 'family', 'guest', 'viewer']);
const ids = z.array(z.string().min(1).max(60)).max(100);
const accessFields = {
  grants: z.array(z.string().max(60)).max(60),
  denies: z.array(z.string().max(60)).max(60),
  roomIds: ids.nullable(),
  deviceAllow: ids,
  deviceDeny: ids,
  accessExpiresAt: z.string().datetime().nullable(),
};
export const inviteSchema = z.object({
  email: z.string().email().max(200), name: z.string().trim().min(1).max(80), role: roleAssignable,
  grants: accessFields.grants.default([]), denies: accessFields.denies.default([]), roomIds: accessFields.roomIds.default(null),
  deviceAllow: accessFields.deviceAllow.default([]), deviceDeny: accessFields.deviceDeny.default([]), accessExpiresAt: accessFields.accessExpiresAt.default(null),
});
// No defaults here: an omitted field must stay untouched.
export const memberUpdateSchema = z.object({ role: roleAssignable, ...accessFields }).partial().strict();
export const acceptInviteSchema = z.object({ token: z.string().min(10).max(200), password: z.string().min(1).max(128) });
export const resetPasswordSchema = z.object({ token: z.string().min(10).max(200), password: z.string().min(1).max(128) });
export const userSettingsSchema = z.object({
  lang: z.enum(['ru', 'en']).default('ru'),
  theme: z.enum(['light', 'dark', 'system']).default('system'),
  notify: z.boolean().default(true),
  favorites: z.array(z.string().max(60)).max(50).default([]),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;
export const sirenSchema = z.object({ on: z.boolean() });
export const enabledSchema = z.object({ enabled: z.boolean() });

export * from './access.js';
export * from './washer.js';
