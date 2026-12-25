-- Measured fridge temperatures, written only when a value changes (at most every 5 min), kept 72 h. HA's own history API is not enabled.
create table fridge_temps (
  home_id uuid not null references homes(id) on delete cascade,
  at timestamptz not null default now(),
  fridge_c real,
  freezer_c real
);
create index fridge_temps_home_at on fridge_temps (home_id, at desc);
