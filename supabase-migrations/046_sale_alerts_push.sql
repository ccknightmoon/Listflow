-- 046 (NOT APPLIED -- needs Sel's approval). Phase 2: phone alerts when
-- something sells (web push). OFF until the seller taps "Turn on sale
-- alerts" on a device (which stores that device's push subscription) and
-- the server has VAPID keys (env VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).
--
-- Rollback:
--   drop table if exists public.push_subscriptions;

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null check (char_length(endpoint) <= 1000),
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
-- One row per device per seller (two sellers can share a browser).
create unique index if not exists push_subscriptions_user_endpoint_idx on public.push_subscriptions (user_id, endpoint);

alter table public.push_subscriptions enable row level security;
drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "push_subscriptions_insert_own" on public.push_subscriptions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.push_subscriptions from anon;
grant select, insert, delete on public.push_subscriptions to authenticated;
