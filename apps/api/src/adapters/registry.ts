import type { Command, Device } from '@smart-home/shared';
import { AdapterError, type CommandResult, type IntegrationAdapter } from './types.js';
import { futureAdapters } from './not-connected.js';

/** Routes by device.integrationId. Only the demo adapter can ever execute commands in v0.1. */
export class AdapterRegistry {
  private readonly adapters = new Map<string, IntegrationAdapter>();
  constructor(demo: IntegrationAdapter) {
    [demo, ...futureAdapters].forEach((a) => this.adapters.set(a.id, a));
  }
  list() { return [...this.adapters.values()]; }
  execute(device: Device, cmd: Command): Promise<CommandResult> {
    const adapter = this.adapters.get(device.integrationId);
    if (!adapter) throw new AdapterError('not_connected', 'No adapter for device');
    return adapter.executeCommand(device, cmd);
  }
}
