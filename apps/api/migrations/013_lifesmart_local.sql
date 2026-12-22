-- LifeSmart local mode: a small agent at home reads the hub and pushes changes here over outbound HTTPS.
-- The agent token is stored only as a SHA-256 hash; it can be replaced or revoked and only opens /api/agent/lifesmart.
create table agent_tokens (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  provider text not null,
  token_hash text not null unique,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index agent_tokens_home on agent_tokens (home_id, provider);

-- Last known state of each door sensor, so it survives a redeploy and an offline agent.
create table lifesmart_sensors (
  home_id uuid not null references homes(id) on delete cascade,
  device_key text not null,
  sensor jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (home_id, device_key)
);

-- One row per home: when the agent last spoke, the hub state it reported, and the last accepted event number of its session.
create table lifesmart_link (
  home_id uuid primary key references homes(id) on delete cascade,
  last_contact_at timestamptz,
  last_snapshot_at timestamptz,
  hub text not null default 'down' check (hub in ('up', 'down', 'auth')),
  agent_version text,
  session text,
  last_seq bigint not null default 0
);

-- Real state transitions only (no timestamp-only updates, no unchanged snapshots). Kept 90 days.
create table sensor_events (
  id bigserial primary key,
  home_id uuid not null references homes(id) on delete cascade,
  device_key text not null,
  name text not null,
  kind text not null check (kind in ('open', 'closed')),
  at timestamptz not null,
  source text not null default 'event' check (source in ('event', 'snapshot')),
  event_key text,
  unique (home_id, event_key)
);
create index sensor_events_home_at on sensor_events (home_id, at desc);
