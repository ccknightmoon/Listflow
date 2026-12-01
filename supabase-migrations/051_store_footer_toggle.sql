-- 051 (APPLIED to live Supabase on Dec 1, 2026 -- additive, idempotent).
-- Settings → Shipping & returns notes → "Include in listings" (fix/description-tighten).
--
-- * app_settings.store_footer_enabled  false = the notes stay saved but aren't added
--                                      to listings; null/true = included (as before).
--
-- Safe with the live code (main 0ad4ec4 / fix/title-quality): it never reads the
-- column, so listings keep including the notes exactly as today until the new
-- code ships and Sel turns the switch off.
--
-- Rollback:
--   alter table public.app_settings drop column if exists store_footer_enabled;

alter table public.app_settings add column if not exists store_footer_enabled boolean;
