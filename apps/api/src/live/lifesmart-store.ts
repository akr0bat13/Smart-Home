import { EventEmitter } from 'node:events';
import type { Device } from '@smart-home/shared';
import { ioToDevices, toDevice, type DoorSensor, type IoDevice } from '../integrations/lifesmart-local.js';

export interface LsLink { lastContactAt: string | null; lastSnapshotAt: string | null; hub: 'up' | 'down' | 'auth'; version: string | null; session: string | null; lastSeq: number }
/** The agent sends a heartbeat every 60 s; two missed ones mean the MacBook (or the agent) is gone. */
export const AGENT_ALIVE_MS = 150_000;

/**
 * Door sensors as the home agent last reported them. Lives in memory (hydrated from the database at start), so reading it costs nothing.
 * ponytail: one home per deployment, like the Home Assistant hub; per-home maps if several homes are ever served.
 */
export class LifeSmartStore extends EventEmitter {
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
}
