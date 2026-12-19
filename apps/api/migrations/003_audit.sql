create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  home_id uuid references homes(id) on delete cascade,
  -- kept as plain text so entries survive when an account is removed
  user_id uuid,
  user_name text,
  action text not null,
  target text,
  result text not null check (result in ('ok', 'denied', 'error')),
  mode text not null default 'demo' check (mode in ('demo', 'live')),
  -- allow-listed, non-sensitive details only (never passwords, tokens or secrets)
  meta jsonb not null default '{}'
);
create index audit_log_home_idx on audit_log (home_id, id desc);
