-- Planned stop of a cycle whose controller countdown was never armed (kept in the database so a restart cannot lose it).
create table irrigation_guard (
  home_id uuid primary key references homes(id) on delete cascade,
  stop_at timestamptz not null
);
