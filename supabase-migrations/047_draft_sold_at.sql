-- 047 (NOT APPLIED -- needs Sel's approval). When an item sold.
--
-- The background sync stamps drafts.sold_at the first time it sees a sale,
-- so the tax export can count cost of goods sold for the whole year (eBay
-- only gives Listflow ~90 days of item-level sales history). Empty for
-- sales before this is applied (the export says how many it couldn't match).
--
-- Rollback: alter table public.drafts drop column if exists sold_at;

alter table public.drafts add column if not exists sold_at timestamptz;
create index if not exists drafts_user_sold_idx on public.drafts (user_id, sold_at) where sold_at is not null;
