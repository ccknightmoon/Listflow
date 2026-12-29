-- NOT APPLIED yet (waiting on the Supabase approval prompt).
-- Dec 18, 2026 (Sel): batches the seller took off the Batches list.
-- Additive. One row per saved key ("b:<server batch>", "s:<phone batch>",
-- "r:<listing run>"); the drafts and eBay listings are never touched by this.
-- "Put back" deletes the rows. Rollback: drop the table.
create table if not exists public.batch_hidden (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null check (char_length(key) between 3 and 80),
  hidden_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.batch_hidden enable row level security;
drop policy if exists "own hidden batches" on public.batch_hidden;
create policy "own hidden batches" on public.batch_hidden
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
