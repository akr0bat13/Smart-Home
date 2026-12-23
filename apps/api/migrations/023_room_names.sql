-- Owner-chosen room names in live mode (the room list itself comes from the home template).
create table room_names (
  home_id uuid not null references homes(id) on delete cascade,
  room_id text not null,
  name text not null,
  primary key (home_id, room_id)
);
