import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Device } from '@smart-home/shared';
import { ioToDevices, toDevice, type DoorSensor, type IoDevice } from '../integrations/lifesmart-local.js';

export interface LsLink { lastContactAt: string | null; lastSnapshotAt: string | null; hub: 'up' | 'down' | 'auth'; version: string | null; session: string | null; lastSeq: number }
/** The agent sends a heartbeat every 60 s; two missed ones mean the MacBook (or the agent) is gone. */
export const AGENT_ALIVE_MS = 150_000;

/**
 * Door sensors as the home agent last reported them. Lives in memory (hydrated from the database at start), so reading it costs nothing.
 * ponytail: one home per deployment, like the Home Assistant hub; per-home maps if several homes are ever served.
 */
/** A light command waiting for the home agent. Lives in memory only and never longer than its 30 s: nothing is replayed after a restart or a reconnect. */
export interface LsCmd { id: string; dev: string; ch: string; on: boolean; sec?: number; expiresAt: number; session: string | null; status: 'pending' | 'sent' | 'confirmed' | 'failed' | 'expired' }
export const CMD_TTL_MS = 30_000, CMD_WAIT_MS = 12_000;

export class LifeSmartStore extends EventEmitter {
  private cmds = new Map<string, LsCmd>();
  sensors: DoorSensor[] = [];
  io: IoDevice[] = [];
  link: LsLink | null = null;
  private wasOnline: boolean | null = null;
  private timer: NodeJS.Timeout | null = null;

  set(sensors: DoorSensor[], link: LsLink, io: IoDevice[] = this.io) { this.sensors = sensors; this.io = io; this.link = link; this.wasOnline = this.online(); this.emit('change', this.devices()); }

  /** Agent alive AND it reports the hub reachable. Anything else means the last known state is only a memory. */
  online(now = Date.now()) { return !!this.link?.lastContactAt && this.link.hub === 'up' && now - Date.parse(this.link.lastContactAt) < AGENT_ALIVE_MS; }

  devices(nowMs = Date.now()): Device[] {
    const now = new Date(nowMs).toISOString(), online = this.online(nowMs);
    // fixed order: the vendor's technical name (1CUBE, 2CUBE, ...) read as a number, never state or user title
    return [...this.sensors].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }) || a.id.localeCompare(b.id))
      .map((s) => toDevice(s, { online, lastContactAt: this.link?.lastContactAt ?? null }, now))
      .concat([...this.io].sort((a, b) => a.cls.localeCompare(b.cls) || a.id.localeCompare(b.id)).flatMap((x) => ioToDevices(x, { online, lastContactAt: this.link?.lastContactAt ?? null }, now)));
  }

  /** Silence from the agent is itself a change: push the offline state to open apps without any request. */
  start(everyMs = 30_000) {
    this.timer = setInterval(() => { const on = this.online(); if (this.link && on !== this.wasOnline) { this.wasOnline = on; this.emit('change', this.devices()); } }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); }

  /** Queue one channel command for the agent that is connected now and wait for its confirmation (the hub's own new value). */
  async sendLight(dev: string, ch: string, on: boolean, waitMs = CMD_WAIT_MS, sec?: number, force = false): Promise<'confirmed' | 'failed' | 'timeout'> {
    if (!this.online()) throw new Error('agent offline');
    const open = [...this.cmds.values()].filter((c) => c.dev === dev && c.ch === ch && (c.status === 'pending' || c.status === 'sent'));
    if (open.length && !force) throw new Error('a command for this channel is already running');
    for (const o of open) o.status = 'expired'; // a stop replaces whatever was waiting for this channel
    const c: LsCmd = { id: randomUUID(), dev, ch, on, ...(sec ? { sec } : {}), expiresAt: Date.now() + CMD_TTL_MS, session: this.link?.session ?? null, status: 'pending' };
    this.cmds.set(c.id, c); this.emit('cmd');
    const end = Date.now() + waitMs;
    while (c.status === 'pending' || c.status === 'sent') { if (Date.now() >= end) { c.status = 'expired'; break; } await new Promise((r) => setTimeout(r, 150)); }
    setTimeout(() => this.cmds.delete(c.id), 60_000).unref();
    return c.status === 'confirmed' ? 'confirmed' : c.status === 'failed' ? 'failed' : 'timeout';
  }

  /** Long poll for the agent: pending commands for its own session, delivered once; empty after waitMs. */
  async take(session: string, waitMs: number): Promise<{ id: string; dev: string; ch: string; on: boolean; sec?: number; expiresAt: number }[]> {
    const now = () => Date.now();
    const ready = () => {
      const out: LsCmd[] = [];
      for (const c of this.cmds.values()) {
        if (c.status !== 'pending') continue;
        if (c.expiresAt <= now() || c.session !== this.link?.session) { c.status = 'expired'; continue; } // the agent reconnected since: a stale command is never executed
        if (c.session !== session) continue; // meant for another connection
        c.status = 'sent'; out.push(c);
      }
      return out;
    };
    let got = ready();
    if (!got.length && waitMs > 0) {
      await new Promise<void>((res) => { const t = setTimeout(() => done(), waitMs); const done = () => { clearTimeout(t); this.off('cmd', done); res(); }; this.once('cmd', done); }); // the listener is removed on timeout too: a long poll every 50 s used to leave one behind
      got = ready();
    }
    return got.map(({ id, dev, ch, on, sec, expiresAt }) => ({ id, dev, ch, on, ...(sec ? { sec } : {}), expiresAt }));
  }

  report(id: string, status: 'confirmed' | 'failed') { const c = this.cmds.get(id); if (c && c.status === 'sent') c.status = status; }
}
