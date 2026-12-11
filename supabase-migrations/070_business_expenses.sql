-- Year-end tax pack (round-3 upgrade 7): a simple log of business miles and
-- supplies/other expenses for the Taxes export. One row per entry, per user.
create table if not exists public.business_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  spent_on date not null,
  kind text not null check (kind in ('mileage', 'supplies', 'other')),
  miles numeric(8,1) check (miles is null or (miles > 0 and miles <= 5000)),
  amount numeric(10,2) check (amount is null or (amount > 0 and amount <= 100000)),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  constraint business_expenses_value check ((kind = 'mileage' and miles is not null) or (kind <> 'mileage' and amount is not null))
);
create index if not exists business_expenses_user_date_idx on public.business_expenses(user_id, spent_on);
alter table public.business_expenses enable row level security;
create policy business_expenses_select on public.business_expenses for select using ((select auth.uid()) = user_id);
create policy business_expenses_insert on public.business_expenses for insert with check ((select auth.uid()) = user_id);
create policy business_expenses_delete on public.business_expenses for delete using ((select auth.uid()) = user_id);
-- APPLIED to live 2026-12-11 (additive; Supabase project ctmkjrzqdlggfcjyjxbo).
-- Rollback: drop table public.business_expenses;
