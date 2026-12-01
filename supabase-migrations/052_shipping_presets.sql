-- 052 (APPLIED to live Supabase on Dec 1, 2026 -- additive, idempotent).
-- Shipping presets by item type (feat/next-improvements).
--
-- * app_settings.shipping_presets  {enabled, presets:[{key, weightOz, packageType,
--                                  lengthIn, widthIn, heightIn}]}; null = the
--                                  built-in defaults, ON (src/lib/shipping-presets.ts).
-- * drafts.package_override        the item's own package {weightOz, packageType,
--                                  lengthIn, widthIn, heightIn}; null = the old
--                                  estimate (src/lib/shipping.ts), exactly as today.
--
-- Safe with the live code (main 0ad4ec4 / fix/title-quality / fix/description-tighten): neither column is
-- read or written by it; the new code treats a missing column as "not set".
--
-- Rollback:
--   alter table public.app_settings drop column if exists shipping_presets;
--   alter table public.drafts drop column if exists package_override;

alter table public.app_settings add column if not exists shipping_presets jsonb;
alter table public.drafts add column if not exists package_override jsonb;
