-- 053 (APPLIED to live Supabase on Dec 1, 2026 -- additive, idempotent).
-- release/v3 improvements. Every column is nullable with no default that
-- changes behaviour; null always means "as before" / "off" (except
-- photo_enhance, where null = ON for NEW uploads only -- existing photos are
-- never touched).
--
-- * app_settings.photo_enhance     {enabled} auto straighten/crop/brighten + cover pick (src/lib/photo-enhance.ts)
-- * app_settings.ai_history_enabled  feed the seller's own past titles/prices/fixes to AI fill (null = off)
-- * app_settings.smart_relist      {enabled, minDays, maxPerRun, skipWatchersAtOrAbove} (null = off)
-- * app_settings.bundle_offers     {enabled, percentOff, windowDays, maxPerRun} (null = off)
-- * app_settings.weekly_summary    {email, push, lastSentAt} (null = in-app only)
-- * drafts.photo_hash              64-bit difference hash (16 hex) of the cover photo, for the duplicate catcher
-- * drafts.photo_originals         {cleanedUrl: originalUrl} -- the untouched photo behind every auto-fixed one
-- * automation_log                 one row per smart relist / bundle offer actually sent (idempotency + history)
--
-- Safe with the live code (main 0ad4ec4): nothing in it reads or writes these.
--
-- Rollback:
--   drop table if exists public.automation_log;
--   alter table public.drafts drop column if exists photo_hash, drop column if exists photo_originals;
--   alter table public.app_settings drop column if exists photo_enhance, drop column if exists ai_history_enabled,
--     drop column if exists smart_relist, drop column if exists bundle_offers, drop column if exists weekly_summary;

alter table public.app_settings add column if not exists photo_enhance jsonb;
alter table public.app_settings add column if not exists ai_history_enabled boolean;
alter table public.app_settings add column if not exists smart_relist jsonb;
alter table public.app_settings add column if not exists bundle_offers jsonb;
alter table public.app_settings add column if not exists weekly_summary jsonb;
alter table public.drafts add column if not exists photo_hash text;
alter table public.drafts add column if not exists photo_originals jsonb;

create table if not exists public.automation_log (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('smart_relist', 'bundle_offer')),
  ebay_listing_id text,
  buyer text,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index if not exists automation_log_user_kind_idx on public.automation_log (user_id, kind, created_at desc);
alter table public.automation_log enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'automation_log' and policyname = 'automation_log_own_read') then
    create policy automation_log_own_read on public.automation_log for select using ((select auth.uid()) = user_id);
  end if;
end $$;
create index if not exists drafts_user_photo_hash_idx on public.drafts (user_id) where photo_hash is not null;
