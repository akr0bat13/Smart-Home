-- Security modes of the home, per-mode rules, the alarm journal and per-user read marks.
create table security_settings (
  home_id uuid primary key references homes(id) on delete cascade,
  mode text not null default 'home' check (mode in ('home', 'away', 'night')),
  mode_at timestamptz not null default now(),
  mode_by text,
  config jsonb not null default '{}',
  alarm_at timestamptz,            -- set while an alarm is active; cleared by a mode change or an explicit stop
  alarm_device text
);
create table security_events (
  id bigserial primary key,
  home_id uuid not null references homes(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null,              -- mode_changed | alarm | entry_delay | entry_cancelled | reconnect_open | agent_lost | agent_restored | siren_on | siren_off | settings_changed | armed_limited
  device_key text,
  device_name text,
  mode text,
  reason text,                     -- i18n key suffix, e.g. door_open, manual, agent
  actor text,                      -- who did it, for manual actions
  siren text,                      -- on | off | not_triggered, when a siren is involved
  silent boolean not null default false,  -- journal only: the mode has notifications switched off
  dedupe_key text
);
create unique index security_events_dedupe on security_events (home_id, dedupe_key) where dedupe_key is not null;
create index security_events_home_id on security_events (home_id, id desc);
create table security_reads (user_id uuid primary key references users(id) on delete cascade, last_id bigint not null default 0);
