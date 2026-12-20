-- How completely a cycle was observed, and since when history is collected.
alter table irrigation_runs add column observation text not null default 'full' check (observation in ('full', 'partial'));
update irrigation_runs set observation = 'partial' where started_at is null;
create table irrigation_meta (
  home_id uuid primary key references homes(id) on delete cascade,
  collecting_since timestamptz not null default now()
);
