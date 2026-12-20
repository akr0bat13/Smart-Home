-- Smart Home irrigation schedules (the backend starts the valve; the controller's own countdown timer ends the cycle).
create table irrigation_schedules (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  name text not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), -- Asia/Bangkok wall clock
  minutes int not null check (minutes between 1 and 240),
  days int[] not null default '{}',          -- ISO weekdays 1=Mon..7=Sun; empty when once_date is set
  once_date date,                             -- one-off run on this Bangkok date
  weather boolean not null default true,
  enabled boolean not null default false,     -- new rules start disabled; the owner enables them
  enabled_at timestamptz,                     -- runs planned before this moment are never executed or reported as missed
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One row per planned run: the unique key is what prevents a double start after a restart or a parallel tick.
create table irrigation_schedule_runs (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  schedule_id uuid references irrigation_schedules(id) on delete set null,
  schedule_name text not null,
  planned_for timestamptz not null,
  result text not null,   -- done | skipped_recent_rain | skipped_forecast | skipped_device_offline | skipped_no_weather | skipped_busy | skipped_owner_off | skipped_unavailable | stopped_rain | error
  detail text,
  minutes int,
  created_at timestamptz not null default now(),
  unique (schedule_id, planned_for)
);
create index irrigation_schedule_runs_home on irrigation_schedule_runs (home_id, planned_for desc);
create table irrigation_automation_settings (
  home_id uuid primary key references homes(id) on delete cascade,
  past_enabled boolean not null default true,  past_hours int not null default 12, past_mm numeric(6,2) not null default 3,
  forecast_enabled boolean not null default true, forecast_hours int not null default 3, forecast_mm numeric(6,2) not null default 1, forecast_prob int not null default 60,
  rain_stop_enabled boolean not null default false,
  weather_max_age_min int not null default 90
);
-- Hourly precipitation as the weather model reported it (Open-Meteo via Home Assistant). A model estimate, not a gauge at the house.
create table weather_hours (
  home_id uuid not null references homes(id) on delete cascade,
  hour_start timestamptz not null,
  precipitation numeric(6,2),
  probability int,
  condition text,
  sampled_at timestamptz not null default now(),
  primary key (home_id, hour_start)
);
