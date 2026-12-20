-- Water use is stored only with how it was obtained; an active cycle survives a backend restart.
alter table irrigation_runs add column liters_quality text not null default 'unknown' check (liters_quality in ('measured', 'reported', 'unknown'));
update irrigation_runs set liters = null, liters_quality = 'unknown' where liters = 0; -- recorded before the fix: a missing reading was stored as 0
create table irrigation_active (
  home_id uuid primary key references homes(id) on delete cascade,
  started_at timestamptz,
  water_total_start numeric(12,3),
  total_min int,
  user_id uuid references users(id) on delete set null
);
