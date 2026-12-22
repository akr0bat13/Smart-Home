-- Switch channels and the siren as the home agent last reported them (read-only; no history).
create table lifesmart_io (
  home_id uuid not null references homes(id) on delete cascade,
  device_key text not null,
  device jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (home_id, device_key)
);
