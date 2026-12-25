import { randomUUID } from 'node:crypto';
import type { PushMsg } from '../push/rules.js';
import { automationPush } from '../push/events.js';
import { type Device, type Role, effectivePermissions } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { type Hour, type WeatherNow, pastRain, storeHours } from './weather.js';
import { MAX_RUN_MIN, enabledCapabilities, globalLock, runLiveCommand } from './commands.js';
import type { LiveHub } from './hub.js';

const BKK = 7 * 3_600_000; // Asia/Bangkok has no DST
/** The device's own timer closes the valve at the planned minutes; our protective stop follows after this margin, and is kept this long (also across a restart). */
export const GUARD_AFTER_MS = 2 * 60_000, GUARD_KEEP_MS = 30 * 60_000;
export const GRACE_MS = 3 * 60_000; // a planned run later than this (backend was down) is reported as missed, never executed
const RAIN = new Set(['rainy', 'pouring', 'lightning-rainy', 'snowy-rainy', 'hail']);
export const isRaining = (condition?: string) => !!condition && RAIN.has(condition);
/** Model says rain now: a rain weather code, or measurable precipitation in the latest interval. Never from probability alone. */
export const isRainingNow = (w: Pick<WeatherNow, 'current'>) => isRaining(w.current?.condition) || (w.current?.precipitation ?? 0) > 0;
/** Model rain intensity now in mm/h (precipitation of the latest interval divided by its length). null = the provider did not say; never read as 0. */
export const rainIntensity = (w: Pick<WeatherNow, 'current'>): number | null => {
  const p = w.current?.precipitation, sec = w.current?.intervalSec;
  return typeof p === 'number' && typeof sec === 'number' && sec > 0 ? (p * 3600) / sec : null;
};
/** Forecast rain over the run and `hours` after it. Informational only: it never decides to skip or stop. */
export function forecastNote(hourly: Hour[], planned: number, minutes: number, set: Settings): string | null {
  const to = planned + minutes * 60_000 + set.forecast_hours * 3_600_000;
  const hrs = hourly.filter((h) => { const t = Date.parse(h.datetime); return t + 3_600_000 > planned && t < to; });
  const mm = hrs.reduce((a, h) => a + (h.precipitation ?? 0), 0);
  const prob = Math.max(0, ...hrs.map((h) => h.precipitation_probability ?? 0));
  return hrs.length && (mm >= set.forecast_mm || (set.forecast_prob > 0 && prob >= set.forecast_prob)) ? `forecast ${mm.toFixed(1)} mm, ${prob}%` : null;
}

export type Schedule = { id: string; name: string; start_time: string; minutes: number; days: number[]; once_date: string | null; weather: boolean; enabled: boolean; enabled_at: string | null; created_by?: string | null };
export type Settings = { past_enabled: boolean; past_hours: number; past_mm: number; forecast_enabled: boolean; forecast_hours: number; forecast_mm: number; forecast_prob: number; rain_stop_enabled: boolean; weather_max_age_min: number; rain_now_enabled: boolean; heavy_mm_h: number };
export const DEFAULT_SETTINGS: Settings = { past_enabled: true, past_hours: 12, past_mm: 3, forecast_enabled: true, forecast_hours: 3, forecast_mm: 1, forecast_prob: 60, rain_stop_enabled: false, weather_max_age_min: 90, rain_now_enabled: false, heavy_mm_h: 4 };

const bkkDate = (ms: number) => new Date(ms + BKK).toISOString().slice(0, 10);
const isoWeekday = (ms: number) => new Date(ms + BKK).getUTCDay() || 7;
export const plannedAt = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+07:00`);

/** The planned moment on Bangkok day `date`, or null when the schedule does not run that day. */
export function plannedOn(s: Schedule, date: string): number | null {
  const t = plannedAt(date, s.start_time);
  if (s.once_date) return s.once_date === date ? t : null;
  return s.days.includes(isoWeekday(t)) ? t : null;
}

/** Next planned run strictly after `now` (looks a week and a day ahead). */
export function nextRun(s: Schedule, now: number): number | null {
  if (!s.enabled) return null;
  for (let d = 0; d <= 8; d++) {
    const t = plannedOn(s, bkkDate(now + d * 864e5));
    if (t !== null && t > now) return t;
  }
  return null;
}

export type Result = 'done' | 'skipped_recent_rain' | 'skipped_forecast' | 'skipped_device_offline' | 'skipped_no_weather' | 'skipped_rain_now' | 'skipped_busy' | 'skipped_owner_off' | 'skipped_unavailable' | 'skipped_no_permission' | 'stopped_rain' | 'error';
export interface Ctx {
  s: Schedule; set: Settings; planned: number; now: number;
  ownerAuto: boolean; startEnabled: boolean; locked: boolean; creatorMayStart: boolean;
  device: { online: boolean; valve: boolean | null; conflict: boolean } | null;
  weather: { fresh: boolean; hourly: Hour[]; intensity?: number | null } | null;
  past: { mm: number | null; hours: number };
}

/** Pure decision for one planned run. Order matters: owner switches, device, other cycles, then weather. */
export function decide(c: Ctx): { result: Result | 'start'; detail?: string } {
  if (!c.ownerAuto || !c.startEnabled || c.locked) return { result: 'skipped_owner_off', detail: 'auto-run switched off by the owner' };
  if (!c.creatorMayStart) return { result: 'skipped_no_permission', detail: 'the rule owner no longer has the right to start irrigation' };
  if (c.s.minutes > MAX_RUN_MIN) return { result: 'error', detail: `longer than the ${MAX_RUN_MIN} min limit` };
  if (!c.device || !c.device.online || c.device.valve === null || c.device.conflict) return { result: 'skipped_device_offline' };
  if (c.device.valve) return { result: 'skipped_busy', detail: 'valve already open (manual or Tuya cycle)' };
  if (c.s.weather) {
    if (!c.weather || !c.weather.fresh) return { result: 'skipped_no_weather' };
    // Heavy rain right now (model intensity, mm/h): only when the owner switched this protection on. Probability is never used.
    if (c.set.rain_now_enabled && c.weather.intensity != null && c.weather.intensity >= c.set.heavy_mm_h) return { result: 'skipped_rain_now', detail: `${c.weather.intensity.toFixed(1)} mm/h now, limit ${c.set.heavy_mm_h} (model)` };
    if (c.set.past_enabled && c.past.mm !== null && c.past.mm >= c.set.past_mm) return { result: 'skipped_recent_rain', detail: `${c.past.mm.toFixed(1)} mm in ${c.set.past_hours} h (model, ${c.past.hours} h of data)` };
    const notes = [c.set.past_enabled && c.past.mm === null ? 'past rain not evaluated (incomplete data)' : null, c.set.rain_now_enabled && c.weather.intensity == null ? 'rain intensity not available' : null,
      c.set.forecast_enabled ? forecastNote(c.weather.hourly, c.planned, c.s.minutes, c.set) : null].filter(Boolean);
    return { result: 'start', detail: notes.join('; ') || undefined };
  }
  return { result: 'start' };
}

export class Scheduler {
  private busy = false;
  private sampledAt = 0;
  private timer: NodeJS.Timeout | null = null;
  /** Cycle started by a schedule: only such a cycle may be stopped automatically because of rain. */
  active: { runId: string; homeId: string; until: number; name: string; lastStop?: number; byUs?: boolean } | null = null;
  tuyaRetryMs = 5_000;
  notify: ((homeId: string, m: PushMsg) => void) | null = null;
  constructor(private db: Db, private hub: LiveHub, private weather: (homeId: string, maxAgeMs?: number) => Promise<WeatherNow>, private now = () => Date.now()) { hub.armGuard = (m) => this.arm(m); }

  /** Remember the planned stop of a cycle the controller will not close itself. */
  async arm(minutes: number) {
    const [home] = await this.db.query<{ id: string }>('select id from homes limit 1');
    if (!home) return;
    await this.db.query('insert into irrigation_guard (home_id, stop_at) values ($1,$2) on conflict (home_id) do update set stop_at = excluded.stop_at', [home.id, new Date(this.now() + minutes * 60_000).toISOString()]);
    const t = setTimeout(() => void this.tick().catch(() => undefined), minutes * 60_000 + 1500); // on the minute, not up to 30 s late
    t.unref();
  }

  /** Closes a valve that is still open past the planned stop (manual or scheduled start); retried every 2 min, kept across restarts. */
  private guardLastTry = 0;
  private async guardCheck(homeId: string, now: number) {
    const [g] = await this.db.query<{ stop_at: string }>('select stop_at from irrigation_guard where home_id = $1', [homeId]);
    if (!g || now < Date.parse(g.stop_at)) return;
    const d = this.hub.devices().find((x) => x.deviceType === 'irrigation');
    const open = (d?.state as { zones?: { open: boolean | null }[] } | undefined)?.zones?.[0]?.open;
    if (open === false || now > Date.parse(g.stop_at) + GUARD_KEEP_MS) { await this.db.query('delete from irrigation_guard where home_id = $1', [homeId]); return; }
    if (open !== true || !d || now - this.guardLastTry < 120_000) return; // unknown state: wait until it is known
    this.guardLastTry = now;
    let status = 'failed';
    try { status = await runLiveCommand(this.hub, d, { type: 'irrigation_stop' }); } catch { /* reported below */ }
    await this.audit(homeId, 'Smart Home', status === 'confirmed' ? 'done' : 'error', status === 'confirmed' ? 'полив закрыт Smart Home в плановое время (таймер контроллера не взведён)' : `плановое закрытие не подтверждено (${status})`);
  }

  start(everyMs = 30_000) { this.timer = setInterval(() => void this.tick().catch(() => undefined), everyMs); this.timer.unref(); }
  stop() { if (this.timer) clearInterval(this.timer); }

  private device(): Device | undefined { return this.hub.devices().find((d) => d.deviceType === 'irrigation'); }

  async settings(homeId: string): Promise<Settings> {
    const [r] = await this.db.query<Settings>('select past_enabled, past_hours, past_mm::float as past_mm, forecast_enabled, forecast_hours, forecast_mm::float as forecast_mm, forecast_prob, rain_stop_enabled, weather_max_age_min, rain_now_enabled, heavy_mm_h::float as heavy_mm_h from irrigation_automation_settings where home_id = $1', [homeId]);
    return r ?? DEFAULT_SETTINGS;
  }

  /** A rule may only run what its creator may still do by hand: the account must exist, be active, not expired, and hold irrigation.start. */
  async creatorMayStart(homeId: string, userId?: string | null): Promise<boolean> {
    if (!userId) return false;
    const [m] = await this.db.query<{ role: Role; grants: string[]; denies: string[] }>(`select m.role, m.grants, m.denies from memberships m join users u on u.id = m.user_id
      where m.user_id = $1 and m.home_id = $2 and u.status = 'active' and (m.expires_at is null or m.expires_at > now())`, [userId, homeId]);
    return !!m && effectivePermissions(m).has('irrigation.start');
  }

  private restored = false;
  /** After a restart, a cycle that a schedule started and that may still be running keeps its rain watch and its protective stop. */
  private async restore(homeId: string, now: number) {
    this.restored = true;
    const [r] = await this.db.query<{ id: string; schedule_name: string; active_until: string }>(`select id, schedule_name, active_until from irrigation_schedule_runs where home_id = $1 and result = 'done' and active_until > $2 order by planned_for desc limit 1`, [homeId, new Date(now - GUARD_KEEP_MS).toISOString()]); // an expired limit is restored too: a restart after the limit must still close a valve that is open
    if (r) this.active = { runId: r.id, homeId, until: Date.parse(r.active_until), name: r.schedule_name };
  }

  async tick(): Promise<void> {
    if (this.busy) return; // one execution at a time
    this.busy = true;
    try {
      const [home] = await this.db.query<{ id: string }>('select id from homes limit 1');
      if (!home) return;
      const now = this.now();
      if (!this.restored) await this.restore(home.id, now);
      let wx: WeatherNow | null = null;
      const getWx = async () => (wx ??= await this.weather(home.id).catch(() => ({ available: false, hourly: [], daily: [] }) as WeatherNow));
      await this.rainWatch(home.id, now);
      await this.guardCheck(home.id, now);
      if (now - this.sampledAt > 600_000) { this.sampledAt = now; const w = await getWx(); if (w.available) await storeHours(this.db, home.id, [...(w.past ?? []), ...w.hourly], w.current?.condition); } // keeps hourly history for "rain in the last X hours"
      const list = await this.db.query<Schedule>(`select id, name, start_time, minutes, days, to_char(once_date, 'YYYY-MM-DD') as once_date, weather, enabled, enabled_at, created_by from irrigation_schedules where home_id = $1 and enabled`, [home.id]);
      for (const s of list) {
        const planned = plannedOn(s, bkkDate(now));
        if (planned === null || now < planned) continue;
        if (s.enabled_at && Date.parse(s.enabled_at) > planned) continue; // enabled after its planned time: not late, not missed
        const late = now - planned > GRACE_MS;
        const id = randomUUID();
        const claimed = await this.db.query(`insert into irrigation_schedule_runs (id, home_id, schedule_id, schedule_name, planned_for, result, minutes, detail) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`,
          [id, home.id, s.id, s.name, new Date(planned).toISOString(), late ? 'skipped_unavailable' : 'error', s.minutes, late ? null : 'прервано: перезапуск сервера или сбой до завершения запуска']); // overwritten when the run ends; if it stays, the process died mid-run
        if (!claimed.length || late) continue; // already handled (restart, parallel tick) or missed: never run late
        const t0 = this.now(), trace: string[] = [];
        const T = (m: string) => trace.push(`+${this.now() - t0}ms ${m}`);
        T(`run ${id} schedule ${s.id} planned ${new Date(planned).toISOString()} started ${new Date(t0).toISOString()} trigger=schedule (late by ${Math.round((now - planned) / 1000)} s)`);
        const { result, detail } = await this.execute(home.id, s, planned, now, getWx, T);
        T(`result ${result}${detail ? `: ${detail}` : ''}`);
        await this.db.query('update irrigation_schedule_runs set result = $2, detail = $3, trace = $4 where id = $1', [id, result, detail ?? null, JSON.stringify(trace)]);
        if (result === 'done') {
          const byUs = /NOT proven/.test(detail ?? ''); // the controller's own countdown was never seen: Smart Home closes at the planned minute itself, as the normal way
          this.active = { runId: id, homeId: home.id, until: now + s.minutes * 60_000 + (byUs ? 0 : GUARD_AFTER_MS), name: s.name, byUs };
          await this.db.query('update irrigation_schedule_runs set active_until = $2 where id = $1', [id, new Date(this.active.until).toISOString()]);
        }
        if (s.once_date) await this.db.query('update irrigation_schedules set enabled = false, updated_at = now() where id = $1', [s.id]);
        await this.audit(home.id, s.name, result, detail);
      }
    } finally { this.busy = false; }
  }

  private async execute(homeId: string, s: Schedule, planned: number, now: number, getWx: () => Promise<WeatherNow>, T: (m: string) => void = () => undefined): Promise<{ result: Result; detail?: string }> {
    const set = await this.settings(homeId);
    const caps = await enabledCapabilities(this.db, homeId);
    const dev = this.device();
    await this.hub.refresh().catch(() => undefined);
    for (let i = 0; i < 2 && !this.hub.tuyaStatus; i++) { await new Promise((r) => setTimeout(r, this.tuyaRetryMs)); await this.hub.pollTuya(); } // a short Tuya glitch must not cost the cycle
    const st = (this.hub.devices().find((d) => d.deviceType === 'irrigation') ?? dev)?.state as { zones?: { open: boolean | null }[]; conflict?: boolean } | undefined;
    const d = this.hub.devices().find((x) => x.deviceType === 'irrigation');
    const device = d ? { online: d.availability === 'online' && !d.stale, valve: st?.zones?.[0]?.open ?? null, conflict: !!st?.conflict } : null;
    const ts = this.hub.tuyaStatus as Record<string, unknown> | null;
    T(`valve(HA entity)=${String(st?.zones?.[0]?.open)} conflict=${!!st?.conflict} online=${device?.online} stale=${d?.stale}; tuya ${ts ? `switch_1=${String(ts.switch_1)} countdown_left=${String(ts.countdown_left)} countdown_1=${String(ts.countdown_1)} water_current=${String(ts.water_current)}` : `none (${this.hub.tuyaError ?? 'no data'})`}`);
    let weather: Ctx['weather'] = null;
    let past: Ctx['past'] = { mm: null, hours: 0 };
    if (s.weather) {
      const w = await getWx();
      const age = w.forecastAt ? (now - Date.parse(w.forecastAt)) / 60_000 : Infinity;
      weather = w.available && w.hourly.length && age <= set.weather_max_age_min ? { fresh: true, hourly: w.hourly, intensity: rainIntensity(w) } : null;
      if (weather) { await storeHours(this.db, homeId, [...(w.past ?? []), ...w.hourly], w.current?.condition); past = await pastRain(this.db, homeId, now - set.past_hours * 3_600_000, now); }
    }
    const verdict = decide({ s, set, planned, now, ownerAuto: caps.includes('irrigation.auto'), startEnabled: caps.includes('irrigation.start'), locked: globalLock(), creatorMayStart: await this.creatorMayStart(homeId, s.created_by), device, weather, past });
    T(`weather ${weather ? `fresh, rain ${String(weather.intensity)} mm/h, past ${past.mm ?? '?'} mm/${past.hours} h` : s.weather ? 'unavailable or stale' : 'not checked'}; decision ${verdict.result}${verdict.detail ? ` (${verdict.detail})` : ''}`);
    if (verdict.result !== 'start') return { result: verdict.result, detail: verdict.detail };
    if (!d) return { result: 'skipped_device_offline' };
    try {
      const at = this.now();
      this.hub.lastStart = { at, userId: null };
      T(`sending irrigation_start ${s.minutes} min (state re-read, countdown_1 written first, then valve)`);
      const status = await runLiveCommand(this.hub, d, { type: 'irrigation_start', minutes: s.minutes });
      T(`start status ${status}; ${this.hub.lastStartDiag}`);
      if (status === 'confirmed') return { result: 'done', detail: [`${s.minutes} min`, verdict.detail, this.hub.lastStartDiag].filter(Boolean).join('; ') };
      return { result: 'error', detail: this.hub.lastStartDiag || `start ${status}, ${this.now() - at} ms` }; // the readings at 0/5/20/60 s are the evidence
    } catch (e) {
      const m = e instanceof Error ? e.message : 'failed';
      T(`start refused/failed: ${m.slice(0, 200)}`);
      // someone else (the controller's own schedule, the Tuya app) was faster: not a failure of ours, and never a second cycle on top
      if (/already running/.test(m)) return { result: 'skipped_busy', detail: `внешний запуск, источник неизвестен: уже выполняется полив по данным контроллера Tuya (${m.replace(/^.*\((.*)\)$/, '$1')})` };
      if (/tuya_unavailable/.test(m)) return { result: 'skipped_device_offline', detail: `состояние контроллера не получено, запуск не выполнялся (${m.replace('tuya_unavailable: ', '')})` };
      if (/state_conflict/.test(m)) return { result: 'error', detail: `расхождение источников, запуск не подтверждён (${m.replace('state_conflict: ', '')})` };
      return { result: 'error', detail: (this.hub.lastStartDiag || m).slice(0, 240) };
    }
  }

  /** Scenario C: rain begins during a cycle this scheduler started. Stop through the normal safe path, confirm, record the reason. */
  private async rainWatch(homeId: string, now: number) {
    const a = this.active;
    if (!a) return;
    const d = this.hub.devices().find((x) => x.deviceType === 'irrigation');
    const open = (d?.state as { zones?: { open: boolean | null }[] } | undefined)?.zones?.[0]?.open;
    if (now > a.until && open === true && d && now - (a.lastStop ?? 0) > 120_000) { // the device timer should have closed it: close it and say so, never silently; retried every 2 min while it stays open
      a.lastStop = now;
      let status = 'failed';
      try { status = await runLiveCommand(this.hub, d, { type: 'irrigation_stop' }); } catch { /* reported below */ }
      const detail = status === 'confirmed' ? 'клапан был открыт после лимита цикла, закрыт защитной остановкой' : `клапан открыт после лимита цикла, закрытие не подтверждено (${status})`;
      if (a.byUs && status === 'confirmed') { // the planned end, closed by Smart Home because the controller never armed its countdown: the cycle is a success, with the true reason
        await this.db.query(`update irrigation_schedule_runs set detail = coalesce(detail, '') || '; закрыт Smart Home в плановое время (таймер контроллера не взведён)' where id = $1`, [a.runId]);
      } else {
        await this.db.query('update irrigation_schedule_runs set result = $2, detail = $3 where id = $1', [a.runId, 'error', detail]);
        await this.audit(homeId, a.name, 'error', detail);
      }
    }
    if (open === false || now > a.until + GUARD_KEEP_MS) { this.active = null; await this.db.query('update irrigation_schedule_runs set active_until = null where id = $1', [a.runId]); return; } // an unknown valve state after the limit keeps the guard until it is known
    if (now > a.until) return;
    const set = await this.settings(homeId);
    if (!set.rain_stop_enabled || !d) return;
    // During a cycle the shared cache window shrinks to 5 min (at most ~12 extra provider calls per cycle, still one per home, not per user).
    const w = await this.weather(homeId, 5 * 60_000).catch(() => null);
    // Stale data never stops a cycle: an old "rain" answer says nothing about now.
    const age = w?.forecastAt ? (now - Date.parse(w.forecastAt)) / 60_000 : Infinity;
    const heavy = w ? rainIntensity(w) : null;
    if (!w || !w.available || age > set.weather_max_age_min || heavy === null || heavy < set.heavy_mm_h) return; // forecast and probability never stop a cycle
    let status = 'failed';
    try { status = await runLiveCommand(this.hub, d, { type: 'irrigation_stop' }); } catch { /* reported below */ }
    const result: Result = status === 'confirmed' ? 'stopped_rain' : 'error';
    const detail = status === 'confirmed' ? `${heavy.toFixed(1)} mm/h, limit ${set.heavy_mm_h} (weather model, not a rain gauge)` : `stop ${status}`;
    await this.db.query('update irrigation_schedule_runs set result = $2, detail = $3 where id = $1', [a.runId, result, detail]);
    await this.audit(homeId, a.name, result, detail);
    if (status === 'confirmed') { this.active = null; await this.db.query('update irrigation_schedule_runs set active_until = null where id = $1', [a.runId]); } // never resumed automatically
  }

  private audit(homeId: string, name: string, result: string, detail?: string) {
    this.notify?.(homeId, automationPush(name, result, detail, this.now()));
    return this.db.query(`insert into audit_log (home_id, user_name, action, target, result, mode, meta) values ($1,'Smart Home','irrigation.auto',$2,$3,'live',$4)`,
      [homeId, name, result === 'done' ? 'ok' : result.startsWith('skipped') ? 'denied' : 'error', JSON.stringify({ result, detail: detail ?? null })]);
  }
}
