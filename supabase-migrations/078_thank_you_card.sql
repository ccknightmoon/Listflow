-- APPLIED to live 2026-12-17 (Supabase MCP; additive).
-- Dec 17, 2026 (Sel): thank-you card printed on the 4x6 label printer.
-- Additive. Layout, note, logo (small data URL, black-and-white settings)
-- and on/off parts; null = the built-in recommended card. Kept out of
-- speed_settings because the logo is too big for a value the hourly crons read.
-- Rollback: drop the column.
alter table public.app_settings add column if not exists thank_you_card jsonb;
