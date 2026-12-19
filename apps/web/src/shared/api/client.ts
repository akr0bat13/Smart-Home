import type { Command, HomeMode, Snapshot } from '@smart-home/shared';

export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? 'error');
  return data as T;
}

export const api = {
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
  requestLive: () => request<unknown>('/mode', 'POST', { mode: 'live' }),
};
