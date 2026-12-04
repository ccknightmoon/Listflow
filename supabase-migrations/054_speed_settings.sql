-- 054 Speed plan Phase 1 (APPLIED to live Supabase on Dec 4, 2026 -- additive, idempotent; verified: column present, 0 rows set).
-- * app_settings.speed_settings jsonb -- null = defaults (src/lib/speed-settings.ts):
--     skuCardMode "auto" (SKU-card split ON: first or last photo), skuCardStats (learned habit),
--     autoStart true, floorPercent 80, autoListReady false, defaultCosts {}.
--   One JSON column so later phases add keys without another migration.
--
-- Safe with the live code (main 254a6c5): nothing in it reads or writes this column
-- (settings reads list their columns by name; no select *).
--
-- Rollback:
--   alter table public.app_settings drop column if exists speed_settings;

alter table public.app_settings add column if not exists speed_settings jsonb;
