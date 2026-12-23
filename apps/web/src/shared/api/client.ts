import type { Command, HomeMode, ProviderConnection, Role, Snapshot, UserSettings } from '@smart-home/shared';

export interface SessionInfo { authenticated: boolean; user: { id: string; name: string; email: string; role: Role; homeId: string } | null }
export interface Member {
  id: string; name: string; email: string; role: Role; status: 'active' | 'blocked'; lastLoginAt: string | null;
  roomIds: string[] | null; grants: string[]; denies: string[]; deviceAllow: string[]; deviceDeny: string[]; accessExpiresAt: string | null;
}
export interface MemberInput {
  role: Exclude<Role, 'owner'>; grants: string[]; denies: string[]; roomIds: string[] | null; deviceAllow: string[]; deviceDeny: string[]; accessExpiresAt: string | null;
}
export interface Invitation { id: string; email: string; name: string; role: Role; expiresAt: string; status: 'pending' | 'accepted' | 'revoked' | 'expired' }
export interface AuditRow { id: number; at: string; user_name: string | null; action: string; target: string | null; result: 'ok' | 'denied' | 'error'; mode: 'demo' | 'live'; meta: Record<string, unknown> }
export interface SessionRow { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string; current?: boolean }


/** Set by the app: called when a protected request answers 401 (session expired or revoked). */
export const authEvents = { onExpired: () => {} };

export class ApiError extends Error {
  constructor(public status: number, public code: string, public data?: unknown) { super(code); }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  // A truncated/aborted body must fail, not pass as `{}` (it used to poison the snapshot cache).
  const text = await res.text();
  let data: unknown = {};
  if (text) { try { data = JSON.parse(text); } catch { if (res.ok) throw new ApiError(res.status, 'bad_response'); } }
  if (res.status === 401 && !path.startsWith('/auth/')) authEvents.onExpired();
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? 'error', data);
  return data as T;
}

export interface LsAgent { token: { status: 'active' | 'revoked'; fingerprint: string; createdAt: string; revokedAt: string | null; lastUsedAt: string | null } | null; link: { online: boolean; hub: 'up' | 'down' | 'auth'; lastContactAt: string | null; lastSnapshotAt: string | null; version: string; deviceCount: number } | null; retentionDays: number }
export type SecMode = 'home' | 'away' | 'night';
export type SecState = 'disarmed' | 'arming' | 'armed' | 'entry_delay' | 'alarm' | 'limited' | 'agent_down';
export interface SecProblem { id: string; name: string; reason: 'open' | 'offline' | 'stale' | 'unknown' }
export interface SecModeCfg { sensors: string[] | null; exitDelay: number; entryDelay: number; notify: boolean; sirenAuto: boolean; sirenSeconds: number }
export interface SecStatus {
  mode: SecMode; modeAt: string; modeBy: string | null; serverTime: string; state: SecState; armedAt: string | null; entryUntil: string | null;
  alarm: { at: string; device: string | null; deviceKind: 'door' | 'window' | 'unassigned'; mode: SecMode; siren: string | null } | null; problems: SecProblem[]; controlledCount: number; excludedCount: number; siren: { confirmedS: number; autoUnlocked: boolean }; unavailableCount: number; excluded: { id: string; name: string }[]; agentOnline: boolean; unread: number;
  config: { away: SecModeCfg; night: SecModeCfg }; sensors: { id: string; name: string }[];
}
export interface SecEvent { id: number; at: string; kind: string; deviceKey: string | null; deviceName: string | null; deviceKind: 'door' | 'window' | 'unassigned' | null; mode: SecMode | null; reason: string | null; actor: string | null; siren: string | null; silent: boolean; read: boolean }
export type PushCategory = 'security_alarm' | 'siren' | 'automation_error' | 'automation_missed' | 'automation_ok' | 'washer_done' | 'fridge' | 'connection';
export type PushPrefs = { categories: Record<PushCategory, boolean>; hideOnLock: boolean; serverReady: boolean };
export const api = {
  renameRoom2: (id: string, name: string | null) => request<{ ok: true }>(`/live/rooms/${encodeURIComponent(id)}`, 'PATCH', { name }),
  fridgeHistory: () => request<{ points: { at: string; fridge: number | null; freezer: number | null }[] }>('/live/fridge/history'),
  pushPrefs: () => request<PushPrefs>('/me/push'),
  setPushPrefs: (p: { categories: Partial<Record<PushCategory, boolean>>; hideOnLock: boolean }) => request<PushPrefs>('/me/push', 'PUT', p),
  pushRegister: (token: string) => request<{ ok: true }>('/me/push/register', 'POST', { token, platform: 'android' }),
  pushUnregister: (token: string) => request<{ ok: true }>('/me/push/unregister', 'POST', { token }),
  security: () => request<SecStatus>('/live/security'),
  securityMode: (mode: SecMode, o: { force?: boolean; exclude?: string[] } = {}) => request<SecStatus>('/live/security/mode', 'POST', { mode, ...(o.force ? { force: true } : {}), ...(o.exclude?.length ? { exclude: o.exclude } : {}) }),
  securityConfig: (config: SecStatus['config']) => request<SecStatus>('/live/security/config', 'PUT', config),
  securityAlarmStop: () => request<SecStatus>('/live/security/alarm/stop', 'POST', {}),
  securityEvents: (limit = 50) => request<{ items: SecEvent[] }>(`/live/security/events?limit=${limit}`),
  securityRead: () => request<{ ok: true }>('/live/security/events/read', 'POST', {}),
  myAccess: () => request<{ expiresAt: string | null; rooms: { limited: boolean; count: number }; devices: { allowed: number; denied: number } }>('/me/access'),
  snapshot: () => request<Snapshot>('/snapshot'),
  command: (id: string, cmd: Command) => request<Snapshot>(`/devices/${id}/commands`, 'POST', cmd),
  moveDevice: (id: string, roomId: string) => request<Snapshot>(`/devices/${id}`, 'PATCH', { roomId }),
  addRoom: (name: string) => request<Snapshot>('/rooms', 'POST', { name }),
  renameRoom: (id: string, name: string) => request<Snapshot>(`/rooms/${id}`, 'PATCH', { name }),
  deleteRoom: (id: string) => request<Snapshot>(`/rooms/${id}`, 'DELETE'),
  homeMode: (mode: HomeMode) => request<Snapshot>('/home/mode', 'POST', { mode }),
  quickAction: (id: 'lights_off' | 'ac_off') => request<Snapshot>(`/quick-actions/${id}/run`, 'POST'),
  setAutomation: (id: string, enabled: boolean) => request<Snapshot>(`/automations/${id}`, 'PATCH', { enabled }),
  runAutomation: (id: string) => request<Snapshot>(`/automations/${id}/run`, 'POST'),
  readNotifications: () => request<Snapshot>('/notifications/read', 'POST'),
  reset: () => request<Snapshot>('/demo/reset', 'POST'),
  session: () => request<SessionInfo>('/auth/session'),
  login: (email: string, password: string) => request<unknown>('/auth/login', 'POST', { email, password }),
  logout: () => request<unknown>('/auth/logout', 'POST', {}),
  setup: (b: { setupToken: string; email: string; name: string; password: string }) => request<unknown>('/auth/setup', 'POST', b),
  acceptInvite: (token: string, password: string) => request<unknown>('/auth/accept-invite', 'POST', { token, password }),
  resetPassword: (token: string, password: string) => request<unknown>('/auth/reset-password', 'POST', { token, password }),
  changePassword: (oldPassword: string, newPassword: string) => request<unknown>('/auth/password', 'POST', { oldPassword, newPassword }),
  mySessions: () => request<SessionRow[]>('/auth/sessions'),
  revokeMySession: (id: string) => request<unknown>(`/auth/sessions/${id}`, 'DELETE'),
  getSettings: () => request<UserSettings>('/me/settings'),
  putSettings: (s: UserSettings) => request<UserSettings>('/me/settings', 'PUT', s),
  members: () => request<Member[]>('/members'),
  updateMember: (id: string, patch: Partial<MemberInput>) => request<unknown>(`/members/${id}`, 'PATCH', patch),
  blockMember: (id: string, blocked: boolean) => request<unknown>(`/members/${id}/${blocked ? 'block' : 'unblock'}`, 'POST', {}),
  revokeMember: (id: string) => request<unknown>(`/members/${id}`, 'DELETE'),
  memberResetLink: (id: string) => request<{ token: string; expiresInMinutes: number }>(`/members/${id}/reset-link`, 'POST', {}),
  memberSessions: (id: string) => request<SessionRow[]>(`/members/${id}/sessions`),
  integrations: () => request<{ encryptionReady: boolean; items: ProviderConnection[] }>('/integrations'),
  patchDeviceMeta: (id: string, b: { name?: string | null; kind?: 'door' | 'window' | 'unassigned' | null; roomId?: string | null }) => request<{ ok: true }>(`/live/devices/${encodeURIComponent(id)}/meta`, 'PATCH', b),
  lsAgent: () => request<LsAgent>('/integrations/lifesmart/agent'),
  lsAgentToken: () => request<{ token: string }>('/integrations/lifesmart/agent-token', 'POST', {}),
  lsAgentRevoke: () => request<unknown>('/integrations/lifesmart/agent-token', 'DELETE'),
  sensorEvents: (device: string) => request<{ items: { id: string; kind: 'open' | 'closed'; at: string; source: string }[] }>(`/live/sensor-events?device=${encodeURIComponent(device)}&limit=30`),
  disconnectIntegration: (id: string) => request<unknown>(`/integrations/${id}/credentials`, 'DELETE'),
  invitations: () => request<Invitation[]>('/invitations'),
  invite: (b: MemberInput & { email: string; name: string }) => request<{ token: string; expiresInDays: number }>('/invitations', 'POST', b),
  revokeInvitation: (id: string) => request<unknown>(`/invitations/${id}`, 'DELETE'),
  audit: (q: { before?: number; limit: number; result?: string }) => request<AuditRow[]>(`/audit?${new URLSearchParams({ limit: String(q.limit), ...(q.before ? { before: String(q.before) } : {}), ...(q.result ? { result: q.result } : {}) })}`),
  liveCommand: (id: string, cmd: object) => request<{ status: string }>(`/live/devices/${encodeURIComponent(id)}/commands`, 'POST', cmd),
  irrigationConsumption: () => request<{ days: { day: string; liters: number; coveredFrom: number; complete: boolean }[]; unattributed: { from: number; to: number; liters: number }[]; resets: number; firstAt: number | null; latest: { at: number; total: number } | null }>('/live/irrigation/consumption'),
  automations: () => request<AutomationsData>('/live/automations'),
  irrigationSchedules: () => request<SchedulesData>('/live/irrigation/schedules'),
  createSchedule: (b: ScheduleBody & { enabled?: boolean }) => request<{ id: string; next: string | null }>('/live/irrigation/schedules', 'POST', b),
  updateSchedule: (id: string, b: Partial<ScheduleBody> & { enabled?: boolean }) => request<{ ok: true }>(`/live/irrigation/schedules/${id}`, 'PATCH', b),
  deleteSchedule: (id: string) => request<{ ok: true }>(`/live/irrigation/schedules/${id}`, 'DELETE'),
  saveAutomationSettings: (b: AutoSettings) => request<AutoSettings>('/live/irrigation/automation-settings', 'PUT', b),
  irrigationHistory: () => request<{ runs: { started_at: string | null; ended_at: string; duration_sec: number | null; liters: number | null; liters_quality?: string; observation?: string; source: string }[]; days: { day: string; runs: number; liters: number; measured: number; seconds: number }[]; since: string | null }>('/live/irrigation/history'),
  liveWeather: () => request<{ available: boolean; reason?: 'no_location' | 'unavailable'; location?: HomeLocation; updatedAt?: string; forecastAt?: string | null; current?: { condition: string; temperature: number | null; humidity: number | null; windSpeed: number | null; unit: string; windUnit: string; precipitation?: number | null; intervalSec?: number | null; observedAt?: string | null };
    hourly: { datetime: string; temperature?: number; precipitation?: number; precipitation_probability?: number; condition?: string }[]; daily: { datetime: string; temperature?: number; templow?: number; precipitation?: number; precipitation_probability?: number; condition?: string }[] }>('/live/weather'),
  lastBackup: () => request<{ at: string | null }>('/admin/backup/last'),
  homeLocation: () => request<{ location: HomeLocation | null }>('/live/home-location'),
  checkHomeLocation: (b: Omit<HomeLocation, 'source'>) => request<{ ok: boolean; hours?: number; error?: string }>('/live/home-location/check', 'POST', b),
  saveHomeLocation: (b: Omit<HomeLocation, 'source'>) => request<{ location: HomeLocation }>('/live/home-location', 'PUT', b),
  capabilities: () => request<{ locked: boolean; all: string[]; enabled: string[] }>('/live/capabilities'),
  setCapability: (cap: string, enabled: boolean) => request<{ locked: boolean; all: string[]; enabled: string[] }>(`/live/capabilities/${cap}`, 'PUT', { enabled }),
  setMode: (mode: 'demo' | 'live') => request<Snapshot>('/mode', 'POST', { mode }),
};

export interface HomeLocation { name: string; latitude: number; longitude: number; timezone: string; source: string }
export interface ScheduleBody { name: string; startTime: string; minutes: number; days: number[]; onceDate: string | null; weather: boolean }
export interface AutoSettings { past_enabled: boolean; past_hours: number; past_mm: number; forecast_enabled: boolean; forecast_hours: number; forecast_mm: number; forecast_prob: number; rain_stop_enabled: boolean; weather_max_age_min: number; rain_now_enabled: boolean; heavy_mm_h: number }
export interface SchedulesData {
  schedules: { id: string; name: string; start_time: string; minutes: number; days: number[]; once_date: string | null; weather: boolean; enabled: boolean; next: string | null; source: string }[];
  runs: { schedule_id: string | null; schedule_name: string; planned_for: string; result: string; detail: string | null; minutes: number | null }[];
  settings: AutoSettings; maxMinutes: number; timezone: string;
}

export interface AutoRun { trace?: string[] | null; schedule_id: string | null; schedule_name: string; planned_for: string; executed_at: string; result: string; detail: string | null; minutes: number | null; cycle_started: string | null; cycle_sec: number | null; cycle_liters: number | null }
export interface AutomationsData {
  automations: { id: string; kind: string; category: string; name: string; device: string; enabled: boolean; source: string;
    trigger: { type: 'time'; days: number[]; time: string } | { type: 'once'; date: string; time: string };
    forecastWarning?: string | null;
    conditions: { type: 'weather'; past: { hours: number; mm: number } | null; forecast: { hours: number; mm: number; probability: number } | null; rainNow: { mmPerHour: number } | null; rainStop: { mmPerHour: number } | null }[];
    action: { type: 'irrigation_start'; minutes: number }; next: string | null; last: AutoRun | null }[];
  history: AutoRun[]; categories: { id: string; connected: boolean }[]; maxMinutes: number;
}
