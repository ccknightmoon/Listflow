-- 049 (APPLIED to live Supabase on Nov 26, 2026 -- additive, idempotent).
-- Automatic import of listings made in the eBay app (src/lib/ebay-auto-import.ts).
--
-- * app_settings.auto_import_enabled    Settings switch, ON by default (read-only
--                                       bookkeeping: nothing is written to eBay).
-- * app_settings.ebay_import_state      progress, failures, "deleted in Listflow" list.
-- * app_settings.ebay_import_lease_until one import run at a time per seller.
-- * drafts.imported_from_ebay_at        set on items brought in from eBay
--                                       (Inventory "imported" filter, Home note).
-- * drafts.quantity                     eBay's quantity for imported multi-quantity
--                                       listings (null = 1, as before).
-- * UNIQUE (user_id, ebay_listing_id)   one Listflow item per eBay listing: two
--                                       overlapping syncs can never create a
--                                       duplicate (NULLs stay allowed: drafts).
--                                       Checked before applying: 0 duplicates live.
--
-- Safe with the code that was live when applied (main 6fd189c): it never reads
-- these columns; its only writes of ebay_listing_id check for an existing row
-- first (Edit in Listflow / reconcile), so the unique index only turns a rare
-- double-tap duplicate into an error instead of a second row.
--
-- Rollback:
--   drop index if exists public.drafts_user_listing_unique;
--   drop index if exists public.drafts_user_imported_idx;
--   alter table public.drafts drop column if exists imported_from_ebay_at;
--   alter table public.drafts drop column if exists quantity;
--   alter table public.app_settings drop column if exists auto_import_enabled;
--   alter table public.app_settings drop column if exists ebay_import_state;
--   alter table public.app_settings drop column if exists ebay_import_lease_until;

alter table public.app_settings add column if not exists auto_import_enabled boolean not null default true;
alter table public.app_settings add column if not exists ebay_import_state jsonb;
alter table public.app_settings add column if not exists ebay_import_lease_until timestamptz;

alter table public.drafts add column if not exists imported_from_ebay_at timestamptz;
alter table public.drafts add column if not exists quantity integer;

create unique index if not exists drafts_user_listing_unique on public.drafts (user_id, ebay_listing_id);
create index if not exists drafts_user_imported_idx on public.drafts (user_id, imported_from_ebay_at) where imported_from_ebay_at is not null;
