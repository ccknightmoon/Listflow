-- APPLIED to live 2026-12-11.
-- Notifications with a daily roundup: every alert is logged here. Right-away
-- alerts are written already sent (delivered='now', counts toward the daily
-- limit); roundup / quiet-hour / over-limit ones wait (sent_at null) until
-- the next flush. dedup stops the same offer/question/return alerting twice.
create table if not exists public.notification_queue (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  url text not null default '/todo',
  dedup text,
  via_roundup boolean not null default false,
  delivered text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index if not exists notification_queue_dedup on public.notification_queue (user_id, dedup) where dedup is not null;
create index if not exists notification_queue_pending on public.notification_queue (user_id, created_at) where sent_at is null;
create index if not exists notification_queue_user_time on public.notification_queue (user_id, created_at desc);
alter table public.notification_queue enable row level security;
create policy notification_queue_select_own on public.notification_queue for select using ((select auth.uid()) = user_id);
-- Rollback: drop table public.notification_queue;
