-- Provider connection management: richer status, sync info and several accounts per vendor.
alter table integrations drop constraint integrations_status_check;
alter table integrations add constraint integrations_status_check
  check (status in ('not_connected', 'connecting', 'connected', 'auth_required', 'error', 'pending_approval'));
alter table integrations
  add column account text not null default 'main',
  add column device_count int not null default 0,
  add column last_sync_at timestamptz,
  add column last_error text;
alter table integrations drop constraint integrations_pkey;
alter table integrations add primary key (home_id, id, account);
