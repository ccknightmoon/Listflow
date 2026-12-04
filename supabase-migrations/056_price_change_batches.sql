-- 056 "Undo last price change" (Dec 2026, branch fix/stale-age-filter). NOT APPLIED yet -- additive, idempotent; the app works without it (undo copy stays on the device that made the change).
-- One row per bulk price drop: the previous + new price of every listing in
-- it (items jsonb: [{listingId, draftId, title, from, to}]). The app offers
-- Undo for 7 days; rows older than that are ignored (and can be deleted).
-- Until this is applied the app keeps the undo copy on the device only.
--
-- Rollback:
--   drop table if exists public.price_change_batches;

create table if not exists public.price_change_batches (
  id          uuid primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  items       jsonb not null,
  created_at  timestamptz not null default now(),
  undone_at   timestamptz
);
create index if not exists price_change_batches_user_created_idx
  on public.price_change_batches (user_id, created_at desc);

alter table public.price_change_batches enable row level security;
drop policy if exists price_change_batches_own_select on public.price_change_batches;
create policy price_change_batches_own_select on public.price_change_batches
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists price_change_batches_own_insert on public.price_change_batches;
create policy price_change_batches_own_insert on public.price_change_batches
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists price_change_batches_own_update on public.price_change_batches;
create policy price_change_batches_own_update on public.price_change_batches
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.price_change_batches from anon;
grant select, insert, update on public.price_change_batches to authenticated;
