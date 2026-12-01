-- 050 (APPLIED to live Supabase on Dec 1, 2026 -- additive, idempotent).
-- "Never miss an error again" (Dec 2026 bug hunt).
--
-- * public.app_events             plain-English error/warning log per seller:
--                                 client crashes, failed saves, sync/import
--                                 problems, what the daily self-check found and
--                                 fixed. Read by Settings -> App health. Works
--                                 even when Sentry has no DSN. Kept 30 days
--                                 (the daily cron removes older rows).
-- * app_settings.self_check_state last daily self-check: when, counts, repairs.
-- * Indexes for 3 foreign keys the Supabase performance advisor flagged.
--
-- Safe with the live code (main 688f3f3 / fix/listed-leaves-drafts): neither
-- reads these; the new code treats a missing table/column as "no log yet".
--
-- Rollback:
--   drop table if exists public.app_events;
--   alter table public.app_settings drop column if exists self_check_state;
--   drop index if exists public.batch_job_items_draft_id_idx;
--   drop index if exists public.batch_job_items_user_id_idx;
--   drop index if exists public.listing_jobs_draft_id_idx;

create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  source text not null check (source in ('client', 'server', 'cron', 'self-check')),
  level text not null default 'error' check (level in ('error', 'warning', 'info')),
  code text not null,
  message text not null,
  detail jsonb
);
create index if not exists app_events_user_created_idx on public.app_events (user_id, created_at desc);

alter table public.app_events enable row level security;
drop policy if exists "app_events own read" on public.app_events;
create policy "app_events own read" on public.app_events for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "app_events own insert" on public.app_events;
create policy "app_events own insert" on public.app_events for insert to authenticated with check ((select auth.uid()) = user_id);

alter table public.app_settings add column if not exists self_check_state jsonb;

create index if not exists batch_job_items_draft_id_idx on public.batch_job_items (draft_id);
create index if not exists batch_job_items_user_id_idx on public.batch_job_items (user_id);
create index if not exists listing_jobs_draft_id_idx on public.listing_jobs (draft_id);
