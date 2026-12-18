-- 079 "Use this SKU anyway" (Sel, Dec 17, 2026). NOT APPLIED until Sel OKs it.
--
-- When a SKU is already on a live eBay listing, Listflow now asks first
-- (src/lib/sku-live-core.ts). If the seller taps "Use it anyway", the draft
-- remembers that exact SKU in sku_live_ok, so the listing can go up with it
-- and the server doesn't ask again. Changing the SKU makes the old answer
-- not match, so a new number is checked again.
--
-- Two drafts can only share a SKU when the newer one was confirmed:
-- the per-seller unique rule skips rows whose sku_live_ok equals their SKU.
-- Also drops the GLOBAL drafts_custom_sku_unique index (LAUNCH-READINESS #2):
-- SKUs are per seller.
--
-- Rollback: alter table drafts drop column sku_live_ok;
--   (and re-create the constraint below if no duplicates exist)

alter table public.drafts add column if not exists sku_live_ok text;

drop index if exists public.drafts_custom_sku_unique;

alter table public.drafts drop constraint if exists drafts_user_id_custom_sku_key;
drop index if exists public.drafts_user_id_custom_sku_key;
create unique index if not exists drafts_user_id_custom_sku_key
  on public.drafts (user_id, custom_sku)
  where custom_sku is not null
    and (sku_live_ok is null or upper(btrim(sku_live_ok)) <> upper(btrim(custom_sku)));

comment on column public.drafts.sku_live_ok is
  'The SKU the seller confirmed "use anyway" although another live listing has it (Dec 17, 2026).';
