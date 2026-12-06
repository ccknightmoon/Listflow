-- 058 No work lost (Dec 2026): a server copy of each in-progress batch.
-- APPLIED to live 2026-12-07 (verified: table, 4 RLS policies, index). Additive, idempotent.
--
-- Until now an in-progress batch (photos, groups, AI answers, prices typed
-- on the review screen) lived only on the phone (IndexedDB). A dead phone,
-- a cleared browser or switching to the laptop lost it. The batch page now
-- writes the same copy here every few seconds (photo links instead of the
-- photo files), so the batch reopens on any device.
--
-- heartbeat_at: the page is alive. Analysis "backstop" jobs (listing_jobs
-- with input.backstop) wait while it is fresh and finish the items on the
-- server once it goes quiet (phone died / tab killed mid-analysis).
-- done_keys: items the page already finished (the backstop skips them).
--
-- Additive and idempotent: a new table only.

create table if not exists public.batch_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  done_keys text[] not null default '{}',
  step text,
  item_count integer not null default 0,
  saved_at timestamptz,
  heartbeat_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists batch_sessions_user_open_idx
  on public.batch_sessions (user_id, updated_at desc)
  where closed_at is null;

alter table public.batch_sessions enable row level security;

drop policy if exists "batch_sessions_select_own" on public.batch_sessions;
create policy "batch_sessions_select_own" on public.batch_sessions
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "batch_sessions_insert_own" on public.batch_sessions;
create policy "batch_sessions_insert_own" on public.batch_sessions
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "batch_sessions_update_own" on public.batch_sessions;
create policy "batch_sessions_update_own" on public.batch_sessions
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "batch_sessions_delete_own" on public.batch_sessions;
create policy "batch_sessions_delete_own" on public.batch_sessions
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.batch_sessions from anon;
grant select, insert, update, delete on public.batch_sessions to authenticated;

comment on table public.batch_sessions is
  'Server copy of an in-progress batch-upload session (photo links, groups, AI answers, typed edits) so it resumes on any device. See src/lib/batch-session.ts.';

-- Rollback: drop table public.batch_sessions;
