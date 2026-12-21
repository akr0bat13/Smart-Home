-- Every real watering cycle seen on the controller, whoever started it. Source is stored only when proven.
create table irrigation_runs (
  id bigserial primary key,
  home_id uuid not null references homes(id) on delete cascade,
  started_at timestamptz,
  ended_at timestamptz not null,
  duration_sec int,
  liters numeric(10,3),
  source text not null default 'unknown' check (source in ('smart_home', 'unknown')),
  user_id uuid references users(id) on delete set null,
  stop_reason text,
  unique (home_id, ended_at)
);
create index irrigation_runs_home_time on irrigation_runs (home_id, ended_at desc);
