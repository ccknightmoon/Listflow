-- 045 (NOT APPLIED -- needs Sel's approval). Phase 2: aging-stock automation.
--
-- * Price drops for old listings (ladder, e.g. 30 d -10%, 45 d -15%, 60 d -20%)
--   either as a quiet price change or an eBay markdown sale.
-- * Promoted listings (cost-per-sale ad rate).
-- Everything defaults to OFF. Nothing runs unless the seller switches it on
-- in Settings AND the matching Vercel env switch is 1 (PRICE_DROPS_ENABLED,
-- MARKDOWN_SALES_ENABLED, PROMOTED_LISTINGS_ENABLED). Never below floor/cost.
--
-- Rollback:
--   drop table if exists public.price_drop_log;
--   alter table public.app_settings drop column if exists price_drops_enabled,
--     drop column if exists price_drop_mode, drop column if exists price_drop_steps,
--     drop column if exists promoted_enabled, drop column if exists promoted_ad_rate,
--     drop column if exists promoted_campaign_id;

alter table public.app_settings add column if not exists price_drops_enabled boolean not null default false;
alter table public.app_settings add column if not exists price_drop_mode text not null default 'price'
  check (price_drop_mode in ('price', 'sale'));
alter table public.app_settings add column if not exists price_drop_steps jsonb not null
  default '[{"days":30,"percent":10},{"days":45,"percent":15},{"days":60,"percent":20}]'::jsonb;
alter table public.app_settings add column if not exists promoted_enabled boolean not null default false;
alter table public.app_settings add column if not exists promoted_ad_rate numeric(4, 1) not null default 3.0
  check (promoted_ad_rate >= 2 and promoted_ad_rate <= 20);
alter table public.app_settings add column if not exists promoted_campaign_id text;

create table if not exists public.price_drop_log (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  ebay_listing_id text not null,
  draft_id        uuid,
  step_days       integer not null,
  percent         integer not null,
  base_price      numeric(10, 2) not null,
  from_price      numeric(10, 2) not null,
  to_price        numeric(10, 2) not null,
  mode            text not null check (mode in ('price', 'sale', 'promote')),
  status          text not null check (status in ('done', 'failed')),
  detail          text,
  created_at      timestamptz not null default now()
);
create index if not exists price_drop_log_user_listing_idx on public.price_drop_log (user_id, ebay_listing_id, created_at desc);

alter table public.price_drop_log enable row level security;
drop policy if exists "price_drop_log_select_own" on public.price_drop_log;
create policy "price_drop_log_select_own" on public.price_drop_log
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.price_drop_log from anon;
revoke insert, update, delete on public.price_drop_log from authenticated;
grant select on public.price_drop_log to authenticated;
