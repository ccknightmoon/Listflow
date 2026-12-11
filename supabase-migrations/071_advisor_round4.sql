-- APPLIED to live 2026-12-11.
-- Advisor round 4 (Dec 11, 2026, Sel: "do everything else"). Additive.
-- 1) Three new ask-first proposal kinds (always ask, no automatic mode):
--    list_drafts (daily "List these drafts?"), cover_photos (better first
--    photo on old listings), last_chance (7-day auction for year-old items).
alter table public.automation_proposals drop constraint if exists automation_proposals_kind_check;
alter table public.automation_proposals add constraint automation_proposals_kind_check
  check (kind in ('price_drops', 'promoted', 'watcher_offers', 'smart_relist', 'buyer_feedback', 'list_drafts', 'cover_photos', 'last_chance'));

-- 2) iPhone "Send to Listflow" shortcut: one private upload key per seller.
-- Only a SHA-256 hash is stored; the key itself is shown once in Settings.
create table if not exists public.upload_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.upload_keys enable row level security;
create policy upload_keys_own_read on public.upload_keys for select using ((select auth.uid()) = user_id);
-- Rollback: alter table public.automation_proposals drop constraint automation_proposals_kind_check; re-add it with the first five kinds (after closing any rows of the new kinds); drop table public.upload_keys;
