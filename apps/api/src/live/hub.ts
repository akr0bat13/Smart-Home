import { EventEmitter } from 'node:events';
import type { Device } from '@smart-home/shared';
import { DeviceMeta } from './device-meta.js';
import { LifeSmartStore } from './lifesmart-store.js';
import { HaClient, mapFridge, mapIrrigation, mapTclClimate, mapWasher, type HaEntity } from '../integrations/homeassistant.js';

export interface LiveEvent { id: string; at: string; kind: 'appliance' | 'irrigation'; key: string; level: 'info' | 'warning'; params: Record<string, string>; read: boolean }

/** What happened between two states of one device. Only real transitions; nothing is guessed (door code meaning is still unconfirmed, so only the code change is reported). */
export function diffEvents(prev: Device, cur: Device): Omit<LiveEvent, 'id' | 'at' | 'read'>[] {
  const out: Omit<LiveEvent, 'id' | 'at' | 'read'>[] = [];
  const params = (extra: Record<string, string> = {}) => ({ device: cur.name, ...extra });
  const a = prev.state as Record<string, unknown>, b = cur.state as Record<string, unknown>;
  const kind = cur.deviceType === 'irrigation' ? 'irrigation' : 'appliance';
  if (prev.stale !== cur.stale) out.push({ kind, key: cur.stale ? 'event.lost' : 'event.back', level: cur.stale ? 'warning' : 'info', params: params() });
  if (cur.deviceType === 'fridge' && a.doorStatusRaw != null && b.doorStatusRaw != null && a.doorStatusRaw !== b.doorStatusRaw)
    out.push({ kind, key: 'event.fridgeDoorCode', level: 'info', params: params({ from: String(a.doorStatusRaw), to: String(b.doorStatusRaw) }) });
  if (cur.deviceType === 'washer') {
    const done = (x: Record<string, unknown>) => x.statusRaw === 'Completed' || x.runStatus === 'Washing Completed';
    if (!done(a) && done(b)) out.push({ kind, key: 'event.washerDoneLive', level: 'info', params: params() });
    if ((a.fault === 'No Faults' || a.fault == null) && b.fault && b.fault !== 'No Faults') out.push({ kind, key: 'event.washerFault', level: 'warning', params: params({ fault: String(b.fault) }) });
  }
  if (cur.deviceType === 'irrigation') {
    const open = (d: Device) => (d.state.zones as { open: boolean | null }[])[0]?.open;
    if (open(prev) === false && open(cur) === true) out.push({ kind, key: 'event.valveOpen', level: 'info', params: params() });
    if (open(prev) === true && open(cur) === false) out.push({ kind, key: 'event.valveClosed', level: 'info', params: params() });
  }
  return out;
}

const OFFLINE_STATES = new Set(['unavailable', 'unknown']);
// Xiaomi fridge/washer, Tuya sprinkler, weather, and the TCL AC pair (its climate entity plus the TCL-only beep switch used to recognise it)
const OURS = /_(rd01j2|f35th)_|sprinkler_controller|^weather\.|^climate\.\w+_climate$|^switch\.\w+_beep_mode_switch$/;
type Socket = Pick<WebSocket, 'send' | 'close' | 'readyState'> & { onopen: unknown; onmessage: unknown; onclose: unknown; onerror: unknown };

/**
 * Last known state of the real home, kept fresh by one Home Assistant WebSocket (state_changed events).
 * Without the socket it falls back to rate-limited REST polling. A failure keeps the old state and flags it stale;
 * nothing is ever replaced by demo data. Emits 'change' with only the devices whose state really changed.
 */
export class LiveHub extends EventEmitter {
  /** Door sensors pushed by the home agent (LifeSmart local mode). */
  readonly lifesmart = new LifeSmartStore();
  readonly deviceMeta = new DeviceMeta();
  private entities = new Map<string, HaEntity>();
  private last = new Map<string, string>();
  private prev = new Map<string, Device>();
  events: LiveEvent[] = [];
  private seq = 0;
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

  /** Optional Tuya OpenAPI feed for the irrigation controller: timer, schedule, weather delay, water use that HA does not expose. */
  private tuya: Record<string, unknown> | null = null;
  tuyaError: string | null = null;
  /** The cycle in progress. startedAt/totalMin are known only when the start was observed; a cycle found already running has them null. */
  run: { startedAt: number | null; totalMin: number | null; waterStart: number | null } | null = null;
  /** Set by the command route when Smart Home starts a cycle; used to attribute the source only with proof. */
  lastStart: { at: number; userId: string | null } | null = null;
  /** Controller readings of the latest start (0/5/20/60 s) for the journal; no extra storage, no extra polling outside a start. */
  lastStartDiag = '';
  /** Set by the scheduler: remember when a started cycle must be closed by Smart Home itself (the controller's countdown was not armed). */
  armGuard: ((minutes: number) => Promise<void>) | null = null;
  startWindowMs = 60_000;
  armedWaitMs = 20_000;
  private tuyaTimer: NodeJS.Timeout | null = null;
  private tuyaBusy = false;
  constructor(private client: HaClient | null, private opts: { tuya?: { status(): Promise<{ code: string; value: unknown }[]>; send?(c: { code: string; value: unknown }[]): Promise<unknown> }; wsUrl?: string; token?: string; ttlMs?: number; now?: () => number; socket?: (url: string) => Socket } = {}) { super(); this.lifesmart.on('change', (d: Device[]) => this.emit('change', this.deviceMeta.apply(d), this.meta())); }
  get configured() { return !!this.client; }
  now = () => (this.opts.now ?? Date.now)();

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
    this.lifesmart.start();
    void this.pollTuya();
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
      // Not an error yet: REST polling takes over, and only a failed poll marks the data stale.
      this.emitChanges(true);
      if (!this.stopped) setTimeout(() => this.start(), this.backoff = Math.min(this.backoff * 2, 30_000)).unref();
    };
    ws.onclose = lost; ws.onerror = lost;
  }
  /** One status read; adaptive: 15 s while watering, 10 min otherwise. `poke()` reads at once (after a command or an HA event). */
  async pollTuya() {
    const src = this.opts.tuya;
    if (!src || this.tuyaBusy || this.stopped) return;
    this.tuyaBusy = true;
    try {
      this.tuya = Object.fromEntries((await src.status()).map((x) => [x.code, x.value]));
      this.tuyaError = null;
    } catch (e) { this.tuyaError = e instanceof Error ? e.message : 'failed'; this.tuya = null; }
    this.tuyaBusy = false;
    if (typeof this.tuya?.water_total === 'number') this.emit('meter', { at: this.now(), total: this.tuya.water_total / 1000, running: !!this.run });
    this.evaluateRun();
    const active = this.tuya?.switch_1 === true || Number(this.tuya?.countdown_left) > 0;
    if (this.tuyaTimer) clearTimeout(this.tuyaTimer);
    this.tuyaTimer = setTimeout(() => void this.pollTuya(), active ? 15_000 : 600_000);
    this.tuyaTimer.unref?.();
    this.emitChanges(false);
  }
  poke() { void this.pollTuya(); }

  /** Restores a cycle that was running when the backend stopped (from irrigation_active). */
  restoreRun(r: { startedAt: number | null; waterStart: number | null; totalMin: number | null }) { if (!this.run) this.run = { ...r }; }

  private lastOpen: boolean | null = null;

  /**
   * One cycle tracker for every source of watering (Smart Home, Tuya app, HA, native schedule, hand). The valve is open when either the gateway
   * or the controller says so; a cycle ends only when neither does, after the controller has been re-read. A start is "full" only if the
   * closed -> open transition was seen here; a valve found already open is "partial".
   */
  evaluateRun() {
    const valve = this.entityList.find((e) => /^valve\./.test(e.entity_id) && e.entity_id.includes('sprinkler_controller'));
    const ha = !valve || OFFLINE_STATES.has(valve.state) ? null : valve.state === 'open' || valve.state === 'on';
    const tu = typeof this.tuya?.switch_1 === 'boolean' ? this.tuya.switch_1 : null;
    const open = ha === true || tu === true ? true : ha === false || tu === false ? false : null;
    if (open === null) return;
    const seen = this.lastOpen === false;
    this.lastOpen = open;
    const now = this.tuya ?? {};
    if (open && !this.run) {
      const left = Number(now.countdown_left);
      this.run = { startedAt: seen ? this.now() : null, totalMin: seen && left > 0 ? left : null, waterStart: seen && typeof now.water_total === 'number' ? now.water_total / 1000 : null };
      this.emit('runStart', { ...this.run, userId: this.lastStart && seen && Math.abs(this.now() - this.lastStart.at) < 90_000 ? this.lastStart.userId : null });
      this.poke();
    } else if (!open && this.run) {
      const run = this.run;
      this.run = null;
      const proven = run.startedAt !== null && this.lastStart && Math.abs(run.startedAt - this.lastStart.at) < 90_000 ? this.lastStart : null;
      let prev: unknown = now.water_total;
      // Tuya reports the final counters after the valve closes: re-read every 4 s (up to 12 s) until two reads in a row agree.
      const finish = (tries: number) => {
        const t = setTimeout(() => void this.pollTuya().then(() => {
          const c = this.tuya ?? now;
          const stable = c.water_total === prev;
          prev = c.water_total;
          if (tries < 3 && !(tries >= 2 && stable)) return finish(tries + 1);
          const full = run.startedAt !== null;
          const end = typeof c.water_total === 'number' ? c.water_total / 1000 : null;
          const delta = end !== null && run.waterStart !== null && end >= run.waterStart ? Math.round((end - run.waterStart) * 1000) / 1000 : null; // end < start = counter reset
          const reported = typeof c.one_current === 'number' && c.one_current > 0 ? c.one_current / 1000 : null;
          const endedAt = this.now();
          this.emit('runEnd', {
            startedAt: run.startedAt, endedAt, observation: full ? 'full' : 'partial',
            durationSec: typeof c.use_time_1 === 'number' && c.use_time_1 > 0 ? c.use_time_1 : full ? Math.round((endedAt - run.startedAt!) / 1000) : null,
            liters: delta ?? reported, litersQuality: delta !== null ? 'measured' : reported !== null ? 'reported' : 'unknown',
            source: proven ? (proven.userId ? 'smart_home' : 'schedule') : 'unknown', userId: proven?.userId ?? null,
          });
        }), 4000);
        t.unref?.();
      };
      finish(1);
    }
  }
  get tuyaStatus() { return this.tuya; }
  get canTuyaWrite() { return !!this.opts.tuya?.send; }

  /** Sends data points, then re-reads the device until `ok` holds or `ms` pass. True only when the device itself reports the new state. */
  async tuyaCommand(cmds: { code: string; value: unknown }[], ok: (s: Record<string, unknown>) => boolean, ms: number): Promise<boolean> {
    const src = this.opts.tuya;
    if (!src?.send) throw new Error('tuya write not configured');
    await src.send(cmds);
    const end = this.now() + ms;
    while (this.now() < end) {
      await new Promise((r) => setTimeout(r, 1500));
      this.tuyaBusy = false;
      await this.pollTuya();
      if (this.tuya && ok(this.tuya)) return true;
    }
    return false;
  }

  stop() { this.stopped = true; this.lifesmart.stop(); if (this.tuyaTimer) clearTimeout(this.tuyaTimer); if (this.timer) clearInterval(this.timer); this.ws?.close(); }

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

  markRead() { this.events.forEach((e) => (e.read = true)); }

  meta() { return { syncedAt: this.syncedAt, fullSyncAt: this.fullSyncAt, error: this.error, socketUp: this.socketUp }; }

  devices(): Device[] {
    const all = [...this.entities.values()];
    const ha: Device[] = [mapFridge(all), mapWasher(all), mapTclClimate(all), mapIrrigation(all, this.tuya ? { ...this.tuya, __run: this.run } : null)].filter((d): d is Device => !!d)
      .map((d) => ({ ...d, syncedAt: this.syncedAt ?? undefined, stale: this.error !== null }));
    return this.deviceMeta.apply([...ha, ...this.lifesmart.devices()]);
  }

  /** After the owner renamed or moved a device: send every device again so open screens refresh. */
  pushAll() { this.emit('change', this.devices(), this.meta()); }

  /** Emits only devices whose visible state differs from the last emission (no repeats without change). */
  private emitChanges(all: boolean) {
    const changed = this.devices().filter((d) => {
      const key = JSON.stringify([d.state, d.availability, d.stale, d.lastSeen]);
      const same = this.last.get(d.id) === key;
      this.last.set(d.id, key);
      if (!same) {
        const before = this.prev.get(d.id); // first sight of a device is not an event
        const valve = (x?: Device) => (x?.state as { valveState?: unknown } | undefined)?.valveState;
        if (d.deviceType === 'irrigation' && before && valve(before) !== valve(d)) this.poke(); // valve moved: read timer and flow now
        if (before) for (const ev of diffEvents(before, d)) { const full = { ...ev, id: `ev${++this.seq}`, at: new Date(this.now()).toISOString(), read: false }; this.events.unshift(full); this.emit('liveEvent', full, d); }
        this.events.length = Math.min(this.events.length, 50);
        this.prev.set(d.id, d);
      }
      return !same;
    });
    this.evaluateRun();
    if (changed.length || all) this.emit('change', changed, this.meta());
  }
}
