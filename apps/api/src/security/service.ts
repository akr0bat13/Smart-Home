import type { Device } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { cfgOf, configSchema, controlled, problemsOf, stateOf, triggers, type Problem, type SecConfig, type SecMode } from './rules.js';

export interface SecEvent { id: number; at: string; kind: string; deviceKey: string | null; deviceName: string | null; mode: SecMode | null; reason: string | null; actor: string | null; siren: string | null; silent: boolean; read: boolean }
interface Row { mode: SecMode; mode_at: Date; mode_by: string | null; config: Partial<SecConfig>; alarm_at: Date | null; alarm_device: string | null }
export class PreflightError extends Error { constructor(public problems: Problem[], public agentDown: boolean) { super('preflight'); } }

/**
 * Security modes for one home. The mode and rules live in PostgreSQL, so every device sees the same one and a restart changes nothing.
 * Entry-delay timers live in memory on purpose: a restart cancels a pending entry delay and never raises an alarm by itself (ponytail: persist them if that proves too weak).
 * The automatic siren is not wired here at all (stage 4).
 */
export class SecurityService {
  private entry = new Map<string, { until: number; timer: NodeJS.Timeout; deviceKey: string; deviceName: string; mode: SecMode }>();
  private wasOnline: boolean | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: Db, private o: { devices: () => Device[]; agentOnline: () => boolean; now?: () => number }) {}
  private now = () => (this.o.now ?? Date.now)();

  private async row(homeId: string): Promise<Row> {
    await this.db.query('insert into security_settings (home_id) values ($1) on conflict do nothing', [homeId]);
    return (await this.db.query<Row & Record<string, unknown>>('select mode, mode_at, mode_by, config, alarm_at, alarm_device from security_settings where home_id = $1', [homeId]))[0] as Row;
  }

  async log(homeId: string, e: { kind: string; deviceKey?: string | null; deviceName?: string | null; reason?: string | null; actor?: string | null; siren?: string | null; dedupe?: string | null; mode?: SecMode; silent?: boolean }) {
    const r = await this.row(homeId);
    const mode = e.mode ?? r.mode;
    const silent = e.silent ?? (mode !== 'home' && cfgOf(r.config, mode).notify === false && ['alarm', 'entry_delay', 'reconnect_open'].includes(e.kind));
    await this.db.query(`insert into security_events (home_id, kind, device_key, device_name, mode, reason, actor, siren, silent, dedupe_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
      [homeId, e.kind, e.deviceKey ?? null, e.deviceName ?? null, mode, e.reason ?? null, e.actor ?? null, e.siren ?? null, silent, e.dedupe ?? null]);
  }

  async view(homeId: string, userId: string) {
    const r = await this.row(homeId), now = this.now();
    const cfg = r.mode === 'home' ? null : cfgOf(r.config, r.mode);
    const devices = this.o.devices();
    const problems = cfg ? problemsOf(cfg, devices) : [];
    const entry = [...this.entry.values()].find((x) => x.until > now);
    const armedAt = r.mode_at.getTime() + (cfg?.exitDelay ?? 0) * 1000;
    const agentOnline = this.o.agentOnline();
    const unread = (await this.db.query<{ n: number }>(`select count(*)::int as n from security_events e where e.home_id = $1 and not e.silent and e.id > coalesce((select last_id from security_reads where user_id = $2), 0)`, [homeId, userId]))[0]!.n;
    return {
      mode: r.mode, modeAt: r.mode_at.toISOString(), modeBy: r.mode_by, serverTime: new Date(now).toISOString(),
      state: stateOf({ mode: r.mode, armedAt, now, alarm: !!r.alarm_at, entryUntil: entry?.until ?? null, agentOnline, problems }),
      armedAt: r.mode !== 'home' && now < armedAt ? new Date(armedAt).toISOString() : null,
      entryUntil: entry && entry.until > now ? new Date(entry.until).toISOString() : null,
      alarm: r.alarm_at ? { at: r.alarm_at.toISOString(), device: r.alarm_device } : null,
      problems, controlledCount: cfg ? controlled(cfg, devices).length : 0, agentOnline, unread,
      config: { away: cfgOf(r.config, 'away'), night: cfgOf(r.config, 'night') },
      sensors: devices.filter((d) => d.deviceType === 'door_sensor' && d.availability !== 'not_connected').map((d) => ({ id: d.id, name: d.name })),
    };
  }

  /** Preflight is checked against the target mode's own rules. `force` is the owner's conscious "arm with limited protection". */
  async setMode(homeId: string, actor: string, mode: SecMode, force = false) {
    const r = await this.row(homeId);
    if (r.mode === mode) return;
    if (mode !== 'home') {
      const problems = problemsOf(cfgOf(r.config, mode), this.o.devices()), agentDown = !this.o.agentOnline();
      if ((problems.length || agentDown) && !force) throw new PreflightError(problems, agentDown);
      if (problems.length || agentDown) await this.log(homeId, { kind: 'armed_limited', mode, actor, reason: agentDown ? 'agent' : 'sensors' });
    }
    for (const x of this.entry.values()) clearTimeout(x.timer);
    this.entry.clear();
    await this.db.query('update security_settings set mode = $2, mode_at = now(), mode_by = $3, alarm_at = null, alarm_device = null where home_id = $1', [homeId, mode, actor]);
    await this.log(homeId, { kind: 'mode_changed', mode, actor, reason: r.mode, silent: false }); // reason = the previous mode
  }

  async setConfig(homeId: string, actor: string, config: SecConfig) {
    configSchema.parse(config);
    await this.row(homeId);
    await this.db.query('update security_settings set config = $2 where home_id = $1', [homeId, JSON.stringify(config)]);
    await this.log(homeId, { kind: 'settings_changed', actor });
  }

  async clearAlarm(homeId: string, actor: string) {
    await this.row(homeId);
    for (const x of this.entry.values()) clearTimeout(x.timer);
    this.entry.clear();
    await this.db.query('update security_settings set alarm_at = null, alarm_device = null where home_id = $1', [homeId]);
    await this.log(homeId, { kind: 'alarm_cleared', actor, reason: 'manual' });
  }

  /** Called by the agent ingest with every real sensor change. The decision rules are pure (rules.ts). */
  async onChange(homeId: string, ch: { key: string; name: string; open: boolean; at: string; source: 'event' | 'snapshot'; eventKey: string | null }) {
    const r = await this.row(homeId), now = this.now();
    if (r.mode === 'home') return;
    const cfg = cfgOf(r.config, r.mode), id = `lifesmart:local:${ch.key}`;
    const t = triggers({ mode: r.mode, cfg, armedAt: r.mode_at.getTime() + cfg.exitDelay * 1000, now, id, open: ch.open, at: ch.at, source: ch.source, alarmActive: !!r.alarm_at });
    if (!t) return;
    const name = this.o.devices().find((x) => x.id === id)?.name ?? ch.name; // the name the household sees (their own rename included)
    const dev = { deviceKey: id, deviceName: name, mode: r.mode, reason: 'door_open' };
    if (t === 'reconnect') return this.log(homeId, { kind: 'reconnect_open', ...dev, reason: 'after_reconnect', dedupe: `rc:${id}:${ch.at}` });
    const dedupe = ch.eventKey ? `open:${ch.eventKey}` : null; // one event key = one alarm, however often it is resent
    if (dedupe && (await this.db.query('select 1 from security_events where home_id = $1 and dedupe_key = $2', [homeId, dedupe])).length) return;
    if (this.entry.size) return; // a sequence is already running
    if (cfg.entryDelay === 0) return this.raise(homeId, { ...dev, dedupe });
    const mode = r.mode;
    await this.log(homeId, { kind: 'entry_delay', ...dev, dedupe });
    const timer = setTimeout(() => { void this.raiseAfterDelay(homeId, id, name, mode); }, cfg.entryDelay * 1000); timer.unref();
    this.entry.set(id, { until: now + cfg.entryDelay * 1000, timer, deviceKey: id, deviceName: name, mode });
  }

  private async raiseAfterDelay(homeId: string, id: string, name: string, mode: SecMode) {
    this.entry.delete(id);
    const r = await this.row(homeId);
    if (r.mode !== mode || r.alarm_at) return; // disarmed or changed meanwhile
    await this.raise(homeId, { deviceKey: id, deviceName: name, mode, reason: 'door_open', dedupe: null });
  }

  private async raise(homeId: string, e: { deviceKey: string; deviceName: string; mode: SecMode; reason: string; dedupe: string | null }) {
    await this.db.query('update security_settings set alarm_at = now(), alarm_device = $2 where home_id = $1 and alarm_at is null', [homeId, e.deviceName]);
    // siren: 'not_triggered' is a fact, not a promise: automatic sounding is locked (stage 4)
    await this.log(homeId, { kind: 'alarm', ...e, siren: 'not_triggered', dedupe: e.dedupe ? `alarm:${e.dedupe}` : null });
  }

  /** Watches the agent link: while armed, losing or regaining it is an event of its own. */
  start(homeId: () => Promise<string | null>, everyMs = 30_000) {
    this.timer = setInterval(async () => {
      try {
        const on = this.o.agentOnline(), id = await homeId();
        if (this.wasOnline !== null && on !== this.wasOnline && id) {
          const r = await this.row(id);
          if (r.mode !== 'home') await this.log(id, { kind: on ? 'agent_restored' : 'agent_lost', reason: 'agent', dedupe: `agent:${Math.floor(this.now() / 1000)}` });
        }
        this.wasOnline = on;
      } catch { /* a failed check is retried on the next beat */ }
    }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); for (const x of this.entry.values()) clearTimeout(x.timer); }

  async events(homeId: string, userId: string, limit = 50): Promise<SecEvent[]> {
    const last = (await this.db.query<{ last_id: string }>('select last_id from security_reads where user_id = $1', [userId]))[0]?.last_id ?? '0';
    const rows = await this.db.query<Record<string, unknown>>('select id, at, kind, device_key, device_name, mode, reason, actor, siren, silent from security_events where home_id = $1 order by id desc limit $2', [homeId, limit]);
    return rows.map((x) => ({ id: Number(x.id), at: (x.at as Date).toISOString(), kind: x.kind as string, deviceKey: x.device_key as string | null, deviceName: x.device_name as string | null, mode: x.mode as SecMode | null, reason: x.reason as string | null, actor: x.actor as string | null, siren: x.siren as string | null, silent: x.silent as boolean, read: Number(x.id) <= Number(last) }));
  }
  async markRead(homeId: string, userId: string) {
    await this.db.query(`insert into security_reads (user_id, last_id) values ($1, coalesce((select max(id) from security_events where home_id = $2), 0)) on conflict (user_id) do update set last_id = excluded.last_id`, [userId, homeId]);
  }
}
