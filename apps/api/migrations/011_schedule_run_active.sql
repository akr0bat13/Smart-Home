-- A cycle started by a schedule keeps its monitoring context in PostgreSQL, so rain watch survives a restart.
-- The controller's own countdown timer stays the independent protection against endless watering.
alter table irrigation_schedule_runs add column active_until timestamptz;
