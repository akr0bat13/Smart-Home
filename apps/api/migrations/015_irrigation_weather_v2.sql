-- Cycles started by a schedule are recorded with source 'schedule' (the code always did; the old constraint refused those rows, so they were lost).
alter table irrigation_runs drop constraint irrigation_runs_source_check;
alter table irrigation_runs add constraint irrigation_runs_source_check check (source in ('smart_home', 'schedule', 'unknown'));
-- Heavy rain is judged by model intensity in mm/h, never by forecast probability. Both protections start switched off.
alter table irrigation_automation_settings
  add column rain_now_enabled boolean not null default false,
  add column heavy_mm_h numeric(5,2) not null default 4;
