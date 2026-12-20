import type { Device } from '@smart-home/shared';
import { HaClient, mapFridge, mapWasher, type HaEntity } from '../integrations/homeassistant.js';

/** Last known state of the real home. A failed refresh keeps the old entities and flags them stale; nothing is ever replaced by demo data. */
export class LiveHub {
  private entities: HaEntity[] = [];
  private triedAt = 0;
  private inflight: Promise<void> | null = null;
  syncedAt: string | null = null;
  error: string | null = null;

  constructor(private client: HaClient | null, private ttlMs = 20_000, private now = () => Date.now()) {}
  get configured() { return !!this.client; }

  /** Coalesced, rate-limited pull. ponytail: polling until the WebSocket feed replaces it. */
  refresh(): Promise<void> {
    if (!this.client || this.now() - this.triedAt < this.ttlMs) return this.inflight ?? Promise.resolve();
    this.triedAt = this.now();
    this.inflight = this.client.states().then(
      (e) => { this.entities = e; this.syncedAt = new Date(this.now()).toISOString(); this.error = null; },
      (e: unknown) => { this.error = e instanceof Error ? e.message : 'error'; },
    ).finally(() => { this.inflight = null; });
    return this.inflight;
  }

  /** Test hook and WebSocket feed entry point. */
  setEntities(e: HaEntity[]) { this.entities = e; this.syncedAt = new Date(this.now()).toISOString(); this.error = null; }

  devices(): Device[] {
    return [mapFridge(this.entities), mapWasher(this.entities)].filter((d): d is Device => !!d)
      .map((d) => ({ ...d, syncedAt: this.syncedAt ?? undefined, stale: this.error !== null }));
  }
}
