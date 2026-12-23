-- Android push (FCM). A token belongs to a user and to the session it was registered from: logout or revoking the session silences it.
create table push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  token text not null,
  platform text not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index push_devices_token_key on push_devices (token);
create index push_devices_user_idx on push_devices (user_id);
create table push_prefs (
  user_id uuid primary key references users(id) on delete cascade,
  categories jsonb not null default '{}',
  hide_on_lock boolean not null default true
);
-- one push per event and user, even after a restart or a repeated event
create table push_sent (
  user_id uuid not null references users(id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
