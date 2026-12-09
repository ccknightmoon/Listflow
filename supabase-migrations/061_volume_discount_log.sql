-- APPLIED to live 2026-12-09.
-- Review item 21: record the store-wide "Buy 2, save" volume discount
-- Listflow creates on eBay (Marketing API item_promotion, VOLUME_DISCOUNT),
-- so Settings can show it and it is never created twice.
alter table public.automation_log drop constraint if exists automation_log_kind_check,
  add constraint automation_log_kind_check check (kind in ('smart_relist', 'bundle_offer', 'volume_discount'));

-- Review item 24: "mixed" = quiet price drops for younger stock, an eBay
-- sale (crossed-out "was" price) from 90 days.
alter table public.app_settings drop constraint if exists app_settings_price_drop_mode_check,
  add constraint app_settings_price_drop_mode_check check (price_drop_mode in ('price', 'sale', 'mixed'));

-- Rollback: delete from public.automation_log where kind = 'volume_discount'; then restore the check without it; set price_drop_mode = 'price' where 'mixed', then restore ('price','sale').
