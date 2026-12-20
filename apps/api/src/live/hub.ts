import { EventEmitter } from 'node:events';
import type { Device } from '@smart-home/shared';
import { HaClient, mapFridge, mapWasher, type HaEntity } from '../integrations/homeassistant.js';

const OURS = /_(rd01j2|f35th)_/;
type Socket = Pick<WebSocket, 'send' | 'close' | 'readyState'> & { onopen: unknown; onmessage: unknown; onclose: unknown; onerror: unknown };

/**
 * Last known state of the real home, kept fresh by one Home Assistant WebSocket (state_changed events).
 * Without the socket it falls back to rate-limited REST polling. A failure keeps the old state and flags it stale;
 * nothing is ever replaced by demo data. Emits 'change' with only the devices whose state really changed.
 */
export class LiveHub extends EventEmitter {
  private entities = new Map<string, HaEntity>();
  private last = new Map<string, string>();
  private triedAt = 0;
  private inflight: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private ws: Socket | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private backoff = 1000;
  private lastPong = 0;
  private stopped = false;
  /** Last time any data arrived from the gateway (event or snapshot). */
  syncedAt: string | null = null;
  /** Last time a complete state snapshot was read. */
  fullSyncAt: string | null = null;
  error: string | null = null;
  socketUp = false;

  constructor(private client: HaClient | null, private opts: { wsUrl?: string; token?: string; ttlMs?: number; now?: () => number; socket?: (url: string) => Socket } = {}) { super(); }
  get configured() { return !!this.client; }
  private now = () => (this.opts.now ?? Date.now)();

  // --- REST: first load and fallback ---
  /** Coalesced, rate-limited pull; skipped while the socket delivers events. */
  refresh(): Promise<void> {
    if (!this.client || this.socketUp || this.now() - this.triedAt < (this.opts.ttlMs ?? 20_000)) return this.inflight ?? Promise.resolve();
    this.triedAt = this.now();
    this.inflight = this.client.states().then((e) => this.load(e), (e: unknown) => this.fail(e)).finally(() => { this.inflight = null; });
    return this.inflight;
  }
  private load(all: HaEntity[]) {
    this.entities = new Map(all.filter((e) => OURS.test(e.entity_id)).map((e) => [e.entity_id, e]));
    this.syncedAt = this.fullSyncAt = new Date(this.now()).toISOString();
    this.error = null;
    this.emitChanges(true);
  }
  private fail(e: unknown) {
    this.error = e instanceof Error ? e.message : 'error';
    this.emitChanges(true); // devices turn stale, last known values stay
  }
  /** Test hook. */
  setEntities(e: HaEntity[]) { this.load(e); }

  // --- WebSocket feed ---
  start() {
    if (!this.opts.wsUrl || this.stopped) return;
    const ws = (this.opts.socket ?? ((u: string) => new WebSocket(u) as unknown as Socket))(this.opts.wsUrl);
    this.ws = ws;
    let id = 0;
    const send = (m: Record<string, unknown>) => ws.send(JSON.stringify(m));
    ws.onmessage = (ev: unknown) => {
      const m = JSON.parse(String((ev as { data: unknown }).data)) as { type: string; id?: number; success?: boolean; result?: HaEntity[]; event?: { data: { new_state: HaEntity | null; entity_id: string } } };
      if (m.type === 'auth_required') send({ type: 'auth', access_token: this.opts.token });
      else if (m.type === 'auth_invalid') { this.error = 'auth_failed'; this.emitChanges(true); ws.close(); }
      else if (m.type === 'auth_ok') {
        this.lastPong = this.now();
        send({ id: ++id, type: 'subscribe_events', event_type: 'state_changed' });
        send({ id: ++id, type: 'get_states' }); // subscribe first so no change falls between the two
      } else if (m.type === 'result' && m.id === 2 && m.success && m.result) { this.socketUp = true; this.backoff = 1000; this.load(m.result); }
      else if (m.type === 'pong') this.lastPong = this.now();
      else if (m.type === 'event' && m.event) {
        const { entity_id, new_state } = m.event.data;
        if (!OURS.test(entity_id) || !new_state) return;
        this.entities.set(entity_id, new_state);
        this.syncedAt = new Date(this.now()).toISOString();
        this.error = null;
        // Coalesce bursts: one notification per 300 ms.
        this.flushTimer ??= setTimeout(() => { this.flushTimer = null; this.emitChanges(false); }, 300);
      }
    };
    // Heartbeat: a silent socket is treated as lost.
    this.timer = setInterval(() => {
      if (!this.socketUp) return;
      if (this.now() - this.lastPong > 45_000) { ws.close(); return; }
      send({ id: ++id, type: 'ping' });
    }, 15_000);
    const lost = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.socketUp = false;
      if (this.timer) clearInterval(this.timer);
      this.error ??= 'gateway_connection_lost';
      this.emitChanges(true);
      if (!this.stopped) setTimeout(() => this.start(), this.backoff = Math.min(this.backoff * 2, 30_000)).unref();
    };
    ws.onclose = lost; ws.onerror = lost;
  }
  stop() { this.stopped = true; if (this.timer) clearInterval(this.timer); this.ws?.close(); }

  get entityList() { return [...this.entities.values()]; }
  get haClient() { return this.client; }

  /** Resolves true once the gateway reports a state satisfying `ok`; false on timeout. Uses the event feed, or REST every 2 s while it is down. */
  async waitFor(entityId: string, ok: (e: HaEntity) => boolean, ms: number): Promise<boolean> {
    const end = this.now() + ms;
    let rest = 0;
    while (this.now() < end) {
      const e = this.entities.get(entityId);
      if (e && ok(e)) return true;
      if (!this.socketUp && this.client && this.now() - rest > 2000) { rest = this.now(); await this.client.states().then((all) => this.load(all), () => undefined); }
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  }

  meta() { return { syncedAt: this.syncedAt, fullSyncAt: this.fullSyncAt, error: this.error, socketUp: this.socketUp }; }

  devices(): Device[] {
    const all = [...this.entities.values()];
    return [mapFridge(all), mapWasher(all)].filter((d): d is Device => !!d)
      .map((d) => ({ ...d, syncedAt: this.syncedAt ?? undefined, stale: this.error !== null }));
  }

  /** Emits only devices whose visible state differs from the last emission (no repeats without change). */
  private emitChanges(all: boolean) {
    const changed = this.devices().filter((d) => {
      const key = JSON.stringify([d.state, d.availability, d.stale, d.lastSeen]);
      const same = this.last.get(d.id) === key;
      this.last.set(d.id, key);
      return !same;
    });
    if (changed.length || all) this.emit('change', changed, this.meta());
  }
}
