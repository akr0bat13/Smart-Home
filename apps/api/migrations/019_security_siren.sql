-- What happened to the siren for the current alarm (shown on the alarm card): starting | on | failed | unavailable_*
alter table security_settings add column alarm_siren text;
