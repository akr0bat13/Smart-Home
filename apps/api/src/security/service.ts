import type { Device } from '@smart-home/shared';
import type { PushMsg } from '../push/rules.js';
import { securityPush } from '../push/events.js';
import type { Db } from '../db/index.js';
import { autoSirenUnlocked, cfgOf, sirenAllowed, sirenConfirmedS, configSchema, controlled, problemsOf, stateOf, triggers, unavailableOf, type Problem, type SecConfig, type SecMode } from './rules.js';

export interface SecEvent { id: number; at: string; kind: string; deviceKey: string | null; deviceName: string | null; deviceKind: string | null; mode: SecMode | null; reason: string | null; actor: string | null; siren: string | null; silent: boolean; read: boolean }
interface Row { mode: SecMode; mode_at: Date; mode_by: string | null; config: Partial<SecConfig>; alarm_at: Date | null; alarm_device: string | null; alarm_siren: string | null; excluded: string[]; entry_until: Date | null; entry_device: string | null }
/** What a start attempt of the siren came to; anything but 'on' is shown to the owner with its reason. */
export type SirenResult = 'on' | 'failed' | 'unavailable_offline' | 'unavailable_disabled' | 'unavailable_locked' | 'unavailable_none';
export class PreflightError extends Error { constructor(public problems: Problem[], public agentDown: boolean) { super('preflight'); } }
const MAX_EXTRA_PER_10_MIN = 20; // protects the journal and the notification list from a flapping sensor

/**
 * Security modes for one home. The mode, rules and temporary exclusions live in PostgreSQL, so every device sees the same state and a restart changes nothing.
 * Entry-delay timers live in memory on purpose: a restart cancels a pending entry delay and never raises an alarm by itself (the cancellation is journaled at start-up).
 * The automatic siren is not wired here at all (stage 4): the alarm records "auto siren off" and nothing is ever sent to the siren from this class.
 */
export class SecurityService {
  private entry = new Map<string, { until: number; timer: NodeJS.Timeout }>();
  private wasOnline: boolean | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: Db, private o: { devices: () => Device[]; agentOnline: () => boolean; now?: () => number; notify?: (homeId: string, m: PushMsg) => void; sirenOn?: (seconds: number) => Promise<SirenResult>; sirenOff?: () => Promise<unknown> }) {}
  private now = () => (this.o.now ?? Date.now)();
  private nameOf = (id: string, fallback: string) => this.o.devices().find((x) => x.id === id)?.name ?? fallback; // the name the household sees, renames included
  private kindOfName = (name: string | null) => { const d = this.o.devices().find((x) => x.name === name); return d ? this.kindOf(d.id) : 'unassigned'; };
  private kindOf = (id: string) => { const k = (this.o.devices().find((x) => x.id === id)?.state as { userKind?: unknown } | undefined)?.userKind; return k === 'door' || k === 'window' ? k : 'unassigned'; };

  private async row(homeId: string): Promise<Row> {
    await this.db.query('insert into security_settings (home_id) values ($1) on conflict do nothing', [homeId]);
    return (await this.db.query<Row & Record<string, unknown>>('select mode, mode_at, mode_by, config, alarm_at, alarm_device, alarm_siren, excluded, entry_until, entry_device from security_settings where home_id = $1', [homeId]))[0] as Row;
  }

  async log(homeId: string, e: { kind: string; deviceKey?: string | null; deviceName?: string | null; reason?: string | null; actor?: string | null; siren?: string | null; dedupe?: string | null; mode?: SecMode; silent?: boolean; details?: object }) {
    const r = await this.row(homeId);
    const mode = e.mode ?? r.mode;
    const details = { ...(e.details ?? {}), ...(e.deviceKey ? { sensorKind: this.kindOf(e.deviceKey) } : {}) };
    const silent = e.silent ?? (mode !== 'home' && cfgOf(r.config, mode).notify === false && ['alarm', 'entry_delay', 'additional_open', 'reconnect_open'].includes(e.kind));
    const ins = await this.db.query<{ id: number }>(`insert into security_events (home_id, kind, device_key, device_name, mode, reason, actor, siren, silent, dedupe_key, details) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
      [homeId, e.kind, e.deviceKey ?? null, e.deviceName ?? null, mode, e.reason ?? null, e.actor ?? null, e.siren ?? null, silent, e.dedupe ?? null, JSON.stringify(details)]);
    if (ins.length && !silent && this.o.notify) { const m = securityPush({ id: ins[0]!.id, kind: e.kind, deviceName: e.deviceName, mode, reason: e.reason, siren: e.siren, sensorKind: (details as { sensorKind?: string }).sensorKind, dedupe: e.dedupe }); if (m) this.o.notify(homeId, m); }
  }

  async view(homeId: string, userId: string) {
    const r = await this.row(homeId), now = this.now();
    const cfg = r.mode === 'home' ? null : cfgOf(r.config, r.mode);
    const devices = this.o.devices();
    const problems = cfg ? problemsOf(cfg, devices, r.excluded) : [];
    const entry = [...this.entry.values()].find((x) => x.until > now);
    const armedAt = r.mode_at.getTime() + (cfg?.exitDelay ?? 0) * 1000;
    const agentOnline = this.o.agentOnline();
    const unread = (await this.db.query<{ n: number }>(`select count(*)::int as n from security_events e where e.home_id = $1 and not e.silent and e.id > coalesce((select last_id from security_reads where user_id = $2), 0)`, [homeId, userId]))[0]!.n;
    const all = cfg ? controlled(cfg, devices) : [];
    const excluded = all.filter((d) => r.excluded.includes(d.id));
    return {
      mode: r.mode, modeAt: r.mode_at.toISOString(), modeBy: r.mode_by, serverTime: new Date(now).toISOString(),
      state: stateOf({ mode: r.mode, armedAt, now, alarm: !!r.alarm_at, entryUntil: entry?.until ?? null, agentOnline, problems }),
      armedAt: r.mode !== 'home' && now < armedAt ? new Date(armedAt).toISOString() : null,
      entryUntil: entry && entry.until > now ? new Date(entry.until).toISOString() : null,
      alarm: r.alarm_at ? { at: r.alarm_at.toISOString(), device: r.alarm_device, deviceKind: this.kindOfName(r.alarm_device), mode: r.mode, siren: r.alarm_siren } : null,
      siren: { confirmedS: sirenConfirmedS(), autoUnlocked: autoSirenUnlocked() },
      problems, controlledCount: all.length, excludedCount: excluded.length, unavailableCount: unavailableOf(problems).length,
      excluded: excluded.map((d) => ({ id: d.id, name: d.name })), agentOnline, unread,
      config: { away: cfgOf(r.config, 'away'), night: cfgOf(r.config, 'night') },
      sensors: devices.filter((d) => d.deviceType === 'door_sensor' && d.availability !== 'not_connected').map((d) => ({ id: d.id, name: d.name })),
    };
  }

  /**
   * Preflight is checked against the target mode's own rules. `exclude` = open sensors the owner chose to leave out for this arming period only
   * (the saved list never changes); anything else that is open or unavailable still needs the explicit `force`.
   */
  async setMode(homeId: string, actor: string, mode: SecMode, o: { force?: boolean; exclude?: string[] } = {}) {
    const r = await this.row(homeId);
    if (r.mode === mode) return;
    const devices = this.o.devices();
    let exclude: string[] = [];
    if (mode !== 'home') {
      const cfg = cfgOf(r.config, mode);
      const openNow = problemsOf(cfg, devices).filter((p) => p.reason === 'open').map((p) => p.id);
      exclude = (o.exclude ?? []).filter((id) => openNow.includes(id)); // only sensors that really are open can be excluded
      const problems = problemsOf(cfg, devices, exclude), agentDown = !this.o.agentOnline();
      if ((problems.length || agentDown) && !o.force) throw new PreflightError(problems, agentDown);
      if (problems.length || agentDown) await this.log(homeId, { kind: 'armed_limited', mode, actor, reason: agentDown ? 'agent' : 'sensors', details: { problems: problems.map((p) => ({ name: p.name, reason: p.reason })) } });
    }
    for (const x of this.entry.values()) clearTimeout(x.timer);
    this.entry.clear();
    if (r.alarm_at || r.alarm_siren) void this.o.sirenOff?.().catch(() => undefined); // leaving the mode cancels a waiting start and stops a sounding siren if it can be reached
    await this.db.query('update security_settings set mode = $2, mode_at = now(), mode_by = $3, alarm_at = null, alarm_device = null, alarm_siren = null, excluded = $4, entry_until = null, entry_device = null where home_id = $1', [homeId, mode, actor, JSON.stringify(exclude)]);
    const cfg = mode === 'home' ? null : cfgOf(r.config, mode);
    await this.log(homeId, { kind: 'mode_changed', mode, actor, reason: r.mode, silent: false, details: cfg ? { watched: controlled(cfg, devices).filter((d) => !exclude.includes(d.id)).map((d) => d.name), excluded: exclude.map((id) => this.nameOf(id, id)), exitDelay: cfg.exitDelay, entryDelay: cfg.entryDelay } : {} }); // reason = the previous mode
    for (const id of exclude) await this.log(homeId, { kind: 'sensor_excluded', deviceKey: id, deviceName: this.nameOf(id, id), mode, actor, reason: 'open_at_arming', silent: false });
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
    void this.o.sirenOff?.().catch(() => undefined);
    await this.db.query('update security_settings set alarm_at = null, alarm_device = null, alarm_siren = null, entry_until = null, entry_device = null where home_id = $1', [homeId]);
    await this.log(homeId, { kind: 'alarm_cleared', actor, reason: 'manual' });
  }

  private async extraBudgetLeft(homeId: string) {
    const n = (await this.db.query<{ n: number }>(`select count(*)::int as n from security_events where home_id = $1 and kind = 'additional_open' and at > now() - interval '10 minutes'`, [homeId]))[0]!.n;
    return n < MAX_EXTRA_PER_10_MIN;
  }

  /** Called by the agent ingest with every real sensor change. The decision rules are pure (rules.ts). */
  async onChange(homeId: string, ch: { key: string; name: string; open: boolean; at: string; source: 'event' | 'snapshot'; eventKey: string | null }) {
    const r = await this.row(homeId), now = this.now();
    if (r.mode === 'home') return;
    const cfg = cfgOf(r.config, r.mode), id = `lifesmart:local:${ch.key}`, name = this.nameOf(id, ch.name);
    if (r.excluded.includes(id) && !ch.open) { // confirmed closed: back under guard, its next opening is an alarm
      await this.db.query('update security_settings set excluded = $2 where home_id = $1', [homeId, JSON.stringify(r.excluded.filter((x) => x !== id))]);
      return this.log(homeId, { kind: 'sensor_rearmed', deviceKey: id, deviceName: name, mode: r.mode, reason: 'closed', dedupe: `rearm:${id}:${ch.at}`, silent: false });
    }
    const t = triggers({ mode: r.mode, cfg, armedAt: r.mode_at.getTime() + cfg.exitDelay * 1000, now, id, open: ch.open, at: ch.at, source: ch.source, alarmActive: !!r.alarm_at, sequenceRunning: this.entry.size > 0, excluded: r.excluded });
    if (!t) return;
    const dev = { deviceKey: id, deviceName: name, mode: r.mode, reason: 'door_open' };
    if (t === 'reconnect') return this.log(homeId, { kind: 'reconnect_open', ...dev, reason: 'after_reconnect', dedupe: `rc:${id}:${ch.at}` });
    const dedupe = ch.eventKey ? `open:${ch.eventKey}` : null; // one event key = one journal entry, however often it is resent
    if (dedupe && (await this.db.query('select 1 from security_events where home_id = $1 and dedupe_key = $2', [homeId, dedupe])).length) return;
    if (t === 'additional') { // another sensor opens during an incident or an entry delay: kept in the journal, no second incident, no siren
      if (await this.extraBudgetLeft(homeId)) await this.log(homeId, { kind: 'additional_open', ...dev, dedupe });
      return;
    }
    if (cfg.entryDelay === 0) return this.raise(homeId, { ...dev, dedupe });
    const mode = r.mode, until = now + cfg.entryDelay * 1000;
    await this.log(homeId, { kind: 'entry_delay', ...dev, dedupe });
    await this.db.query('update security_settings set entry_until = $2, entry_device = $3 where home_id = $1', [homeId, new Date(until), name]);
    const timer = setTimeout(() => { void this.raiseAfterDelay(homeId, id, name, mode); }, cfg.entryDelay * 1000); timer.unref();
    this.entry.set(id, { until, timer });
  }

  private async raiseAfterDelay(homeId: string, id: string, name: string, mode: SecMode) {
    this.entry.delete(id);
    const r = await this.row(homeId);
    if (r.mode !== mode || r.alarm_at) return; // disarmed or changed meanwhile
    await this.raise(homeId, { deviceKey: id, deviceName: name, mode, reason: 'door_open', dedupe: null });
  }

  private async raise(homeId: string, e: { deviceKey: string; deviceName: string; mode: SecMode; reason: string; dedupe: string | null }) {
    const cfg = cfgOf((await this.row(homeId)).config, e.mode === 'home' ? 'away' : e.mode);
    const first = await this.db.query('update security_settings set alarm_at = now(), alarm_device = $2, alarm_siren = $3, entry_until = null, entry_device = null where home_id = $1 and alarm_at is null returning home_id', [homeId, e.deviceName, cfg.sirenAuto && autoSirenUnlocked() && sirenAllowed(cfg.sirenSeconds) && this.o.sirenOn ? 'starting' : 'auto_off']);
    const wantSiren = first.length > 0 && cfg.sirenAuto && autoSirenUnlocked() && sirenAllowed(cfg.sirenSeconds) && !!this.o.sirenOn && e.mode !== 'home'; // one start per incident, never in Home
    await this.log(homeId, { kind: 'alarm', ...e, siren: wantSiren ? 'starting' : 'auto_off', dedupe: e.dedupe ? `alarm:${e.dedupe}` : null });
    if (wantSiren) void this.startSiren(homeId, e.deviceKey, e.deviceName, e.mode, cfg.sirenSeconds); // not awaited: the agent's own request must not wait for the siren
  }

  private async startSiren(homeId: string, deviceKey: string, deviceName: string, mode: SecMode, seconds: number) {
    let res: SirenResult;
    try { res = await this.o.sirenOn!(seconds); } catch { res = 'failed'; }
    const still = (await this.row(homeId)).alarm_at; // the owner may have switched the guard off meanwhile: then the stop already went out
    await this.db.query("update security_events set siren = $2 where id = (select max(id) from security_events where home_id = $1 and kind = 'alarm')", [homeId, res]);
    if (still) await this.db.query('update security_settings set alarm_siren = $2 where home_id = $1', [homeId, res]);
    if (res === 'on') await this.log(homeId, { kind: 'siren_on', deviceKey, deviceName: 'siren', mode, reason: 'alarm', siren: 'on', details: { seconds } });
    else await this.log(homeId, { kind: 'siren_failed', mode, reason: res, siren: res });
  }

  /** At start-up: an entry delay that was pending when the process ended is cancelled, and says so. Then watches the agent link while armed. */
  start(homeId: () => Promise<string | null>, everyMs = 30_000) {
    void (async () => {
      try {
        const id = await homeId();
        if (!id) return;
        const r = await this.row(id);
        if (r.entry_until) {
          await this.db.query('update security_settings set entry_until = null, entry_device = null where home_id = $1', [id]);
          await this.log(id, { kind: 'entry_cancelled', deviceName: r.entry_device, reason: 'restart', dedupe: `restart:${r.entry_until.getTime()}` });
        }
      } catch { /* the journal note is best effort */ }
    })();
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
    const rows = await this.db.query<Record<string, unknown>>('select id, at, kind, device_key, device_name, mode, reason, actor, siren, silent, details from security_events where home_id = $1 order by id desc limit $2', [homeId, limit]);
    return rows.map((x) => ({ id: Number(x.id), at: (x.at as Date).toISOString(), kind: x.kind as string, deviceKey: x.device_key as string | null, deviceName: x.device_name as string | null, deviceKind: ((x.details as { sensorKind?: string } | null)?.sensorKind) ?? null, mode: x.mode as SecMode | null, reason: x.reason as string | null, actor: x.actor as string | null, siren: x.siren as string | null, silent: x.silent as boolean, read: Number(x.id) <= Number(last) }));
  }
  async markRead(homeId: string, userId: string) {
    await this.db.query(`insert into security_reads (user_id, last_id) values ($1, coalesce((select max(id) from security_events where home_id = $2), 0)) on conflict (user_id) do update set last_id = excluded.last_id`, [userId, homeId]);
  }
}
