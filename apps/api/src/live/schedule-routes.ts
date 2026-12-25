import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { HttpError } from '../routes.js';
import { MAX_RUN_MIN } from './commands.js';
import { type Schedule, type Scheduler, forecastNote, nextRun } from './schedule.js';
import type { WeatherNow } from './weather.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const base = z.object({
  name: z.string().trim().min(1).max(60),
  startTime: time,
  minutes: z.number().int().min(1).max(MAX_RUN_MIN),
  days: z.array(z.number().int().min(1).max(7)).max(7),
  onceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  weather: z.boolean(),
});
const createBody = base.partial({ days: true, onceDate: true, weather: true }).extend({ enabled: z.boolean().optional() }).refine((b) => !!b.onceDate || (b.days?.length ?? 0) > 0, { message: 'days or onceDate required' });
const patchBody = base.partial().extend({ enabled: z.boolean().optional() });
const settingsBody = z.object({
  past_enabled: z.boolean(), past_hours: z.number().int().min(1).max(72), past_mm: z.number().min(0).max(200),
  forecast_enabled: z.boolean(), forecast_hours: z.number().int().min(1).max(48), forecast_mm: z.number().min(0).max(200), forecast_prob: z.number().int().min(0).max(100),
  rain_stop_enabled: z.boolean(), weather_max_age_min: z.number().int().min(10).max(720), rain_now_enabled: z.boolean(), heavy_mm_h: z.number().min(0.5).max(100),
});

type Run = { schedule_id: string | null; schedule_name: string; planned_for: string; executed_at: string; result: string; detail: string | null; minutes: number | null; cycle_started: string | null; cycle_sec: number | null; cycle_liters: number | null };
const COLS = `id, name, start_time, minutes, days, to_char(once_date, 'YYYY-MM-DD') as once_date, weather, enabled, enabled_at`;

export function registerScheduleRoutes(app: FastifyInstance, d: {
  db: Db; scheduler: Scheduler; weather: (homeId: string) => Promise<WeatherNow>;
  needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string; userId: string };
  realUser: (req: FastifyRequest) => { homeId: string; mode: string; userId: string };
}) {
  const { db } = d;
  const live = (req: FastifyRequest, p: Permission) => { const u = d.needUser(req, p); if (u.mode !== 'live') throw new HttpError(409, 'not_live'); return u; };
  // An automation may not do what its author cannot do by hand.
  const mayStart = (req: FastifyRequest) => d.needUser(req, 'irrigation.start');
  const idOf = (req: FastifyRequest) => z.object({ id: z.string().uuid() }).parse(req.params).id;

  app.get('/api/live/irrigation/schedules', async (req) => {
    const u = live(req, 'irrigation.schedule.view');
    const schedules = (await db.query<Schedule>(`select ${COLS} from irrigation_schedules where home_id = $1 order by start_time, name`, [u.homeId]));
    const now = Date.now();
    const runs = await db.query(`select schedule_id, schedule_name, planned_for, result, detail, minutes from irrigation_schedule_runs where home_id = $1 order by planned_for desc limit 30`, [u.homeId]);
    const settings = await d.scheduler.settings(u.homeId);
    return {
      schedules: schedules.map((s) => ({ ...s, next: nextRun(s, now) ? new Date(nextRun(s, now)!).toISOString() : null, source: 'smart_home' })),
      runs, settings, maxMinutes: MAX_RUN_MIN, timezone: 'Asia/Bangkok',
    };
  });

  app.post('/api/live/irrigation/schedules', async (req) => {
    const u = live(req, 'irrigation.schedule.manage');
    mayStart(req);
    const b = createBody.parse(req.body);
    const id = randomUUID();
    // "Save switched off" is the default; "save and enable" is an explicit action of the author.
    const on = b.enabled === true;
    const days = b.onceDate ? [] : [...new Set(b.days ?? [])].sort();
    await db.query(`insert into irrigation_schedules (id, home_id, name, start_time, minutes, days, once_date, weather, enabled, enabled_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, u.homeId, b.name, b.startTime, b.minutes, days, b.onceDate ?? null, b.weather ?? true, on, on ? new Date().toISOString() : null, u.userId]);
    const [row] = await db.query<Schedule>(`select ${COLS} from irrigation_schedules where id = $1`, [id]);
    const next = row ? nextRun(row, Date.now()) : null;
    return { id, next: next ? new Date(next).toISOString() : null };
  });

  app.patch('/api/live/irrigation/schedules/:id', async (req) => {
    const u = live(req, 'irrigation.schedule.manage');
    mayStart(req);
    const b = patchBody.parse(req.body);
    const id = idOf(req);
    const [cur] = await db.query<Schedule>(`select ${COLS} from irrigation_schedules where id = $1 and home_id = $2`, [id, u.homeId]);
    if (!cur) throw new HttpError(404, 'not_found');
    const next = {
      name: b.name ?? cur.name, start_time: b.startTime ?? cur.start_time, minutes: b.minutes ?? cur.minutes,
      once_date: b.onceDate !== undefined ? b.onceDate : cur.once_date, weather: b.weather ?? cur.weather, enabled: b.enabled ?? cur.enabled,
      days: b.onceDate ? [] : b.days ? [...new Set(b.days)].sort() : cur.days,
    };
    if (!next.once_date && next.days.length === 0) throw new HttpError(400, 'days_required');
    // Turning a rule on stamps enabled_at: runs planned before that moment are neither executed nor reported as missed.
    await db.query(`update irrigation_schedules set name=$3, start_time=$4, minutes=$5, days=$6, once_date=$7, weather=$8, enabled=$9, enabled_at = case when $9 and (not $10 or $11) then now() else enabled_at end, updated_at = now() where id = $1 and home_id = $2`,
      [id, u.homeId, next.name, next.start_time, next.minutes, next.days, next.once_date, next.weather, next.enabled, cur.enabled, b.startTime !== undefined || b.days !== undefined || b.onceDate !== undefined]);
    return { ok: true };
  });

  app.delete('/api/live/irrigation/schedules/:id', async (req) => {
    const u = live(req, 'irrigation.schedule.manage');
    await db.query('delete from irrigation_schedules where id = $1 and home_id = $2', [idOf(req), u.homeId]);
    return { ok: true };
  });

  app.put('/api/live/irrigation/automation-settings', async (req) => {
    const u = live(req, 'irrigation.weather.manage');
    const s = settingsBody.parse(req.body);
    await db.query(`insert into irrigation_automation_settings (home_id, past_enabled, past_hours, past_mm, forecast_enabled, forecast_hours, forecast_mm, forecast_prob, rain_stop_enabled, weather_max_age_min, rain_now_enabled, heavy_mm_h) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      on conflict (home_id) do update set past_enabled=excluded.past_enabled, past_hours=excluded.past_hours, past_mm=excluded.past_mm, forecast_enabled=excluded.forecast_enabled, forecast_hours=excluded.forecast_hours, forecast_mm=excluded.forecast_mm, forecast_prob=excluded.forecast_prob, rain_stop_enabled=excluded.rain_stop_enabled, weather_max_age_min=excluded.weather_max_age_min, rain_now_enabled=excluded.rain_now_enabled, heavy_mm_h=excluded.heavy_mm_h`,
    [u.homeId, s.past_enabled, s.past_hours, s.past_mm, s.forecast_enabled, s.forecast_hours, s.forecast_mm, s.forecast_prob, s.rain_stop_enabled, s.weather_max_age_min, s.rain_now_enabled, s.heavy_mm_h]);
    return s;
  });

  // One list for the Automations section. Irrigation schedules are the only source for now (no second copy of them anywhere).
  app.get('/api/live/automations', async (req) => {
    const u = live(req, 'automations.view');
    let schedules: Schedule[] = [];
    try { d.needUser(req, 'irrigation.schedule.view'); schedules = await db.query<Schedule>(`select ${COLS} from irrigation_schedules where home_id = $1 order by start_time, name`, [u.homeId]); } catch { /* no right to see irrigation rules */ }
    const settings = await d.scheduler.settings(u.homeId);
    const lastRuns = await db.query<Run>(`select r.schedule_id, r.schedule_name, r.planned_for, r.created_at as executed_at, r.result, r.detail, r.minutes, r.trace,
        c.started_at as cycle_started, c.duration_sec as cycle_sec, c.liters::float as cycle_liters
      from irrigation_schedule_runs r left join lateral (select started_at, duration_sec, liters from irrigation_runs x where x.home_id = r.home_id and x.started_at >= r.planned_for and x.started_at < r.planned_for + interval '15 minutes' order by x.started_at limit 1) c on true
      where r.home_id = $1 order by r.planned_for desc limit 60`, [u.homeId]);
    const now = Date.now();
    const wx = settings.forecast_enabled ? await d.weather(u.homeId).catch(() => null) : null; // the shared 15-minute snapshot, no extra provider call
    const automations = schedules.map((s) => {
      const next = nextRun(s, now);
      const warn = wx?.available && next && s.weather ? forecastNote(wx.hourly, next, s.minutes, settings) : null; // informational: the run is not skipped
      return {
        id: s.id, kind: 'irrigation_schedule', category: 'garden', name: s.name, device: 'Sprinkler Controller', enabled: s.enabled, source: 'smart_home',
        trigger: s.once_date ? { type: 'once', date: s.once_date, time: s.start_time } : { type: 'time', days: s.days, time: s.start_time },
        conditions: s.weather ? [{ type: 'weather', past: settings.past_enabled ? { hours: settings.past_hours, mm: settings.past_mm } : null, forecast: settings.forecast_enabled ? { hours: settings.forecast_hours, mm: settings.forecast_mm, probability: settings.forecast_prob } : null, rainNow: settings.rain_now_enabled ? { mmPerHour: settings.heavy_mm_h } : null, rainStop: settings.rain_stop_enabled ? { mmPerHour: settings.heavy_mm_h } : null }] : [],
        action: { type: 'irrigation_start', minutes: s.minutes },
        next: next ? new Date(next).toISOString() : null, forecastWarning: warn,
        last: lastRuns.find((r) => r.schedule_id === s.id) ?? null,
      };
    });
    return { automations, history: lastRuns, categories: [{ id: 'garden', connected: true }, ...['climate', 'lighting', 'appliances', 'security', 'energy'].map((id) => ({ id, connected: false }))], maxMinutes: MAX_RUN_MIN };
  });
}
