-- Where the house is. Weather is requested for exactly these coordinates; nothing falls back to a "city centre".
create table home_location (
  home_id uuid primary key references homes(id) on delete cascade,
  name text not null,
  latitude numeric(9,6) not null,
  longitude numeric(9,6) not null,
  timezone text not null,
  source text not null default 'manual', -- manual | home_assistant (copied once from HA, owner can change it)
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
