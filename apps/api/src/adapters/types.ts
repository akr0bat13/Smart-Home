import type { Command, Device, IntegrationId } from '@smart-home/shared';

export type AdapterErrorCode =
  | 'not_connected' | 'unsupported' | 'rate_limited' | 'auth_failed' | 'upstream_error' | 'invalid_state';

export class AdapterError extends Error {
  constructor(public code: AdapterErrorCode, message: string) {
    super(message);
  }
}

export interface AdapterHealth { ok: boolean; status: 'demo' | 'not_connected' | 'connected' | 'error' }
export interface CommandResult {
  statePatch: Record<string, unknown>;
  event?: { kind: string; key: string; params?: Record<string, string | number> };
}

/** Contract every ecosystem integration implements. */
export interface IntegrationAdapter {
  readonly id: IntegrationId;
  readonly name: string;
  readonly connectionType: Device['connectionType'];
  /** Requests allowed per window; null = no vendor limit known. */
  readonly rateLimit: { requests: number; perSeconds: number } | null;
  authenticate(): Promise<void>;
  refreshToken(): Promise<void>;
  discoverDevices(): Promise<Device[]>;
  getDeviceState(deviceId: string): Promise<Record<string, unknown>>;
  refreshState(deviceId: string): Promise<Record<string, unknown>>;
  executeCommand(device: Device, command: Command): Promise<CommandResult>;
  healthCheck(): Promise<AdapterHealth>;
}
