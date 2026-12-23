-- Step-by-step trace of one scheduled run (no secrets): what was read, decided and sent, and when.
alter table irrigation_schedule_runs add column trace jsonb;
