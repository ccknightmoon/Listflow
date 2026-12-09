-- APPLIED to live 2026-12-09.
-- When each daily automation runs, per seller (Dec 9, 2026).
-- automation_schedule: {timeZone, morningHour, offersHour, bundlesHour};
--   null/missing = recommended (5 AM / 7 PM / 8 PM, America/New_York until
--   the seller's browser time zone is saved). src/lib/automation-schedule.ts
-- automation_last_runs: {morning, offers, bundles} = local date each part
--   last ran (written by the hourly cron so a part runs once a day).
alter table public.app_settings add column if not exists automation_schedule jsonb;
alter table public.app_settings add column if not exists automation_last_runs jsonb;

-- Rollback: alter table public.app_settings drop column automation_schedule, drop column automation_last_runs;
