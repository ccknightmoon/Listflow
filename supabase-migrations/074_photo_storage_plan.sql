-- APPLIED to live 2026-12-13 (Supabase MCP, with Sel's OK on the plan).
-- Photo storage plan (Dec 13, 2026; Sel chose "Storage plan + send photos
-- to eBay"). Additive except the relaxed check below.
--
-- 1) photo_cleanup_days may be 0 = "about an hour after listing" (the code
--    always waits at least an hour). New default 0. (Sel's own setting was
--    moved from 3 to 0 by hand when this was applied on Dec 13, 2026, with
--    Sel's OK; this file changes no rows.)
-- 2) photo_ebay_copies: each private photo the app already sent to eBay
--    Picture Services (Media API createImageFromFile) at upload time, so a
--    listing uses eBay's copy and eBay never downloads ours (Supabase
--    download quota). Server-only (service role); RLS on, no policies.
-- 3) photo_traffic_daily + add_photo_traffic(): a running tally of photo
--    bytes the app serves (eBay proxy /api/ep, AI reads) for the download
--    warning. Supabase's own usage numbers aren't readable from the app.
-- 4) storage_usage_bytes(): total bytes in Storage, for the storage warning.
--
-- Rollback: drop function public.storage_usage_bytes(); drop function
-- public.add_photo_traffic(text, bigint, integer); drop table
-- public.photo_traffic_daily; drop table public.photo_ebay_copies; and put
-- back the 1-90 check + default 3 on app_settings.photo_cleanup_days (after
-- setting any 0 back to 3). Nothing else depends on these.

alter table public.app_settings drop constraint if exists app_settings_photo_cleanup_days_check;
alter table public.app_settings
  add constraint app_settings_photo_cleanup_days_check check (photo_cleanup_days between 0 and 90);
alter table public.app_settings alter column photo_cleanup_days set default 0;

create table if not exists public.photo_ebay_copies (
  user_id uuid not null references auth.users(id) on delete cascade,
  path text not null,              -- "userId/file.jpg" in photos-private
  ebay_url text not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, path)
);
alter table public.photo_ebay_copies enable row level security;
revoke all on public.photo_ebay_copies from anon, authenticated;

create table if not exists public.photo_traffic_daily (
  day date not null,
  kind text not null check (kind in ('ebay_proxy', 'ai', 'ebay_upload')),
  bytes bigint not null default 0,
  files integer not null default 0,
  primary key (day, kind)
);
alter table public.photo_traffic_daily enable row level security;
revoke all on public.photo_traffic_daily from anon, authenticated;

create or replace function public.add_photo_traffic(p_kind text, p_bytes bigint, p_files integer default 1)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.photo_traffic_daily (day, kind, bytes, files)
  values ((now() at time zone 'utc')::date, p_kind, greatest(p_bytes, 0), greatest(p_files, 0))
  on conflict (day, kind) do update
    set bytes = photo_traffic_daily.bytes + excluded.bytes,
        files = photo_traffic_daily.files + excluded.files;
$$;
revoke all on function public.add_photo_traffic(text, bigint, integer) from public, anon, authenticated;
grant execute on function public.add_photo_traffic(text, bigint, integer) to service_role;

create or replace function public.storage_usage_bytes()
returns table (bucket_id text, bytes bigint, files bigint)
language sql
security definer
set search_path = storage, public
stable
as $$
  select o.bucket_id::text, coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint, count(*)::bigint
  from storage.objects o
  group by o.bucket_id;
$$;
revoke all on function public.storage_usage_bytes() from public, anon, authenticated;
grant execute on function public.storage_usage_bytes() to service_role;
