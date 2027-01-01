-- 082 Sales history saved by the hourly eBay sync (Sel, Jan 1, 2027). NOT APPLIED until Sel OKs it.
--
-- own_sale_history (077) stayed empty because only the Offers page wrote it.
-- The hourly sync now saves every sale, and fetches the last two years once.
--
--   listed_at    when the item went live (days to sell)
--   asking_price what the seller was asking when it sold (share of asking buyers pay)
--   sold_format  FIXED_PRICE / AUCTION (clearance auctions aren't price advice)
--   app_settings.sale_history_state  where the saver left off
--
-- Additive only. No buyer details are stored.
-- Rollback: drop the three columns and app_settings.sale_history_state.
alter table public.own_sale_history add column if not exists listed_at timestamptz;
alter table public.own_sale_history add column if not exists asking_price numeric(10,2);
alter table public.own_sale_history add column if not exists sold_format text;
alter table public.app_settings add column if not exists sale_history_state jsonb;
