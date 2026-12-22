-- Owner-chosen name, kind, room and order per physical device. Kept apart from vendor data so a new snapshot never overwrites it.
create table device_meta (
  home_id uuid not null references homes(id) on delete cascade,
  device_key text not null,                 -- Device.id, built from the vendor's stable id
  name text,
  kind text check (kind in ('door', 'window', 'unassigned')),
  room_id text,
  position int,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (home_id, device_key)
);
