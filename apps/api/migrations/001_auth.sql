create table homes (
  id uuid primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key,
  email text not null,
  name text not null,
  photo_url text,
  password_hash text,
  status text not null check (status in ('active', 'blocked')),
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  -- reserved for TOTP; the secret is stored encrypted when MFA ships
  mfa_secret_enc text,
  created_at timestamptz not null default now()
);
create unique index users_email_key on users (lower(email));

-- Membership of a user in a home: role plus individual adjustments (see rbac).
create table memberships (
  user_id uuid not null references users(id) on delete cascade,
  home_id uuid not null references homes(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'family', 'guest', 'viewer')),
  grants text[] not null default '{}',
  denies text[] not null default '{}',
  -- null = all rooms
  room_ids text[],
  device_allow text[] not null default '{}',
  device_deny text[] not null default '{}',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, home_id)
);

create table sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  mode text not null default 'demo' check (mode in ('demo', 'live')),
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index sessions_user_idx on sessions (user_id);

create table invitations (
  id uuid primary key,
  home_id uuid not null references homes(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('admin', 'family', 'guest', 'viewer')),
  grants text[] not null default '{}',
  denies text[] not null default '{}',
  room_ids text[],
  device_allow text[] not null default '{}',
  device_deny text[] not null default '{}',
  -- when the future membership stops working (temporary access)
  access_expires_at timestamptz,
  token_hash text not null unique,
  invited_by uuid not null references users(id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table password_resets (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
