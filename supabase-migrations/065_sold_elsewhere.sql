-- APPLIED to live 2026-12-09.
-- Plan item 24 (Dec 9, 2026): "Sold on another site". The eBay listing is
-- ended and the draft is stamped sold_at plus where and for how much, for
-- the books. Also lets an item be marked as listed on Etsy.
-- Additive; drafts without the columns still save (OPTIONAL_DRAFT_COLUMNS).
alter table public.drafts add column if not exists sold_elsewhere_platform text;
alter table public.drafts add column if not exists sold_elsewhere_price numeric(10,2);
alter table public.drafts drop constraint if exists drafts_crosslisted_on_check;
alter table public.drafts add constraint drafts_crosslisted_on_check check (crosslisted_on <@ array['poshmark','mercari','depop','etsy']::text[]);
-- Rollback: alter table public.drafts drop column if exists sold_elsewhere_platform, drop column if exists sold_elsewhere_price; (constraint: back to poshmark/mercari/depop after clearing 'etsy')
