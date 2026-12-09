-- APPLIED to live 2026-12-09.
-- Plan item 23 (Dec 9, 2026): Best Offer auto-accept at a % of the price
-- (null = off). Additive; without it publishing skips auto-accept.
alter table public.app_settings add column if not exists offer_auto_accept_pct smallint;
do $$ begin
  alter table public.app_settings add constraint app_settings_offer_auto_accept_pct_check check (offer_auto_accept_pct is null or offer_auto_accept_pct between 70 and 98);
exception when duplicate_object then null; end $$;
-- Rollback: alter table public.app_settings drop column if exists offer_auto_accept_pct;
