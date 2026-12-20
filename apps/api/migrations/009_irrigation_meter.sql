-- Readings of the controller's cumulative water counter (litres). Consumption is the difference between readings, never the counter itself.
create table irrigation_meter (
  home_id uuid not null references homes(id) on delete cascade,
  read_at timestamptz not null,
  total_l numeric(12,3) not null,
  primary key (home_id, read_at)
);
