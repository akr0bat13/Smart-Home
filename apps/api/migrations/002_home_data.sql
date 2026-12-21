-- Live-mode data. Demo data never touches these tables: it lives in per-visitor memory sandboxes.
create table rooms (
  home_id uuid not null references homes(id) on delete cascade,
  id text not null,
  name text not null,
  primary key (home_id, id)
);

create table integrations (
  home_id uuid not null references homes(id) on delete cascade,
  id text not null check (id in ('lifesmart', 'tcl', 'xiaomi', 'tuya', 'solarcloud', 'homeassistant')),
  status text not null check (status in ('not_connected', 'connected', 'error')),
  -- vendor credentials, encrypted by the application before they reach this column
  credentials_enc text,
  connected_at timestamptz,
  primary key (home_id, id)
);

create table devices (
  home_id uuid not null references homes(id) on delete cascade,
  id text not null,
  integration_id text not null,
  external_id text not null,
  room_id text,
  name text not null,
  manufacturer text,
  model text,
  device_type text not null,
  capabilities text[] not null default '{}',
  state jsonb not null default '{}',
  availability text not null default 'offline',
  state_accuracy text not null default 'unknown',
  connection_type text not null,
  last_seen timestamptz,
  primary key (home_id, id),
  unique (home_id, integration_id, external_id)
);

create table user_settings (
  user_id uuid primary key references users(id) on delete cascade,
  settings jsonb not null default '{}'
);
