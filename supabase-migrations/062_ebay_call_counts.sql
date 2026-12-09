-- APPLIED to live 2026-12-09. Item 38: count eBay Trading calls per seller
-- per day (the app key is shared, ~5,000 calls a day). Written only through
-- add_ebay_calls (service_role); each seller can read their own rows.
create table if not exists public.ebay_call_counts (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  call_name text not null,
  calls integer not null default 0,
  primary key (user_id, day, call_name)
);
alter table public.ebay_call_counts enable row level security;
drop policy if exists "ebay_call_counts_read_own" on public.ebay_call_counts;
create policy "ebay_call_counts_read_own" on public.ebay_call_counts for select to authenticated using ((select auth.uid()) = user_id);
create or replace function public.add_ebay_calls(p_user uuid, p_day date, p_call text, p_n integer)
returns void language sql security definer set search_path = public as $$
  insert into public.ebay_call_counts (user_id, day, call_name, calls) values (p_user, p_day, p_call, p_n)
  on conflict (user_id, day, call_name) do update set calls = public.ebay_call_counts.calls + excluded.calls;
$$;
revoke all on function public.add_ebay_calls(uuid, date, text, integer) from public, anon, authenticated;
grant execute on function public.add_ebay_calls(uuid, date, text, integer) to service_role;
-- Rollback: drop function public.add_ebay_calls(uuid, date, text, integer); drop table public.ebay_call_counts;
