import type { Device, IntegrationId } from '@smart-home/shared';
import { AdapterError, type AdapterHealth, type CommandResult, type IntegrationAdapter } from './types.js';

/** Placeholder for ecosystems without a real integration yet. Never pretends to talk to a vendor. */
export class NotConnectedAdapter implements IntegrationAdapter {
  readonly rateLimit = null;
  constructor(
    readonly id: IntegrationId,
    readonly name: string,
    readonly connectionType: Device['connectionType'],
  ) {}

  private fail(): never {
    throw new AdapterError('not_connected', `${this.name} is not connected`);
  }
  authenticate = async () => this.fail();
  refreshToken = async () => this.fail();
  discoverDevices = async (): Promise<Device[]> => this.fail();
  getDeviceState = async (): Promise<Record<string, unknown>> => this.fail();
  refreshState = async (): Promise<Record<string, unknown>> => this.fail();
  executeCommand = async (): Promise<CommandResult> => this.fail();
  healthCheck = async (): Promise<AdapterHealth> => ({ ok: false, status: 'not_connected' });
}

export const futureAdapters = [
  new NotConnectedAdapter('lifesmart', 'LifeSmart', 'cloud'),
  new NotConnectedAdapter('tcl', 'TCL Home', 'cloud'),
  new NotConnectedAdapter('xiaomi', 'Xiaomi Home', 'cloud'),
  new NotConnectedAdapter('tuya', 'Tuya', 'cloud'),
  new NotConnectedAdapter('solarcloud', 'SolarCloud', 'cloud'),
  new NotConnectedAdapter('homeassistant', 'Home Assistant', 'local'),
];
