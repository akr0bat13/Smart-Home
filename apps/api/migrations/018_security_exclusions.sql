-- Temporary exclusions (open windows left on purpose) last for the current arming period only; a pending entry delay is remembered so a restart can say it was cancelled.
alter table security_settings add column excluded jsonb not null default '[]';
alter table security_settings add column entry_until timestamptz;
alter table security_settings add column entry_device text;
alter table security_events add column details jsonb;
