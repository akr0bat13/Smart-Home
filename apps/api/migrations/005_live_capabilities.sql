-- Owner-approved real-device functions. A function is OFF until the owner enables it here (after a physical test).
create table live_capabilities (
  home_id text not null,
  capability text not null,
  enabled boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (home_id, capability)
);
