-- Dec 17, 2026: offer advisor (thread "Add an offer advisor to Listflow").
-- Additive. NOT APPLIED YET (needs Sel's OK). Rollback: drop both tables.
-- The app works without it: history and answer logging just stay off.
--
-- own_sale_history: the seller's OWN past sales (real sold prices) kept past
-- eBay's 90-day GetSellerTransactions window, so offers can be compared with
-- up to 12 months of the seller's own sales. Filled from the cached sales
-- feed; never other sellers' data. Rows go with the account (on delete cascade).
create table if not exists public.own_sale_history (
  user_id uuid not null references auth.users(id) on delete cascade,
  sale_key text not null,
  listing_id text,
  order_id text,
  title text not null default '',
  brand text,
  item_type text,
  size text,
  condition text,
  price numeric(10,2) not null,
  qty integer not null default 1,
  sold_at timestamptz not null,
  refunded boolean not null default false,
  is_lot boolean not null default false,
  thumbnail text,
  updated_at timestamptz not null default now(),
  primary key (user_id, sale_key)
);
create index if not exists own_sale_history_user_sold on public.own_sale_history (user_id, sold_at desc);
alter table public.own_sale_history enable row level security;
drop policy if exists "own_sale_history own rows" on public.own_sale_history;
create policy "own_sale_history own rows" on public.own_sale_history
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- offer_answers: every Best Offer answer sent from Listflow, with what the
-- advisor suggested at the time, so its advice can be checked later against
-- what the seller chose and what the item finally sold for.
create table if not exists public.offer_answers (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  best_offer_id text not null,
  item_id text not null,
  offer numeric(10,2),
  asking numeric(10,2),
  action text not null check (action in ('accept', 'decline', 'counter')),
  counter_price numeric(10,2),
  suggested_action text,
  suggested_counter numeric(10,2),
  verdict text,
  comps_tier text,
  comps_confidence text,
  comps_median numeric(10,2),
  comps_count integer,
  answered_at timestamptz not null default now()
);
create index if not exists offer_answers_user_time on public.offer_answers (user_id, answered_at desc);
alter table public.offer_answers enable row level security;
drop policy if exists "offer_answers own rows" on public.offer_answers;
create policy "offer_answers own rows" on public.offer_answers
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
