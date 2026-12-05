-- APPLIED to live 2026-12-06 (Sel's OK).
-- Bulk price changes on the server queue (Dec 2026): listing_jobs gets a
-- 'price' kind, so a 500-item price drop finishes with the app closed.
-- Additive: only widens the allowed kinds. Also an index for the
-- "skip listings already lowered in the last 24 hours" check.

alter table public.listing_jobs drop constraint if exists listing_jobs_kind_check;
alter table public.listing_jobs
  add constraint listing_jobs_kind_check check (kind in ('group', 'analyze', 'publish', 'price'));

create index if not exists listing_jobs_user_kind_item_idx
  on public.listing_jobs (user_id, kind, item_key, updated_at);

-- Rollback: alter the check back to (group, analyze, publish) after
-- deleting kind = price rows, and drop index listing_jobs_user_kind_item_idx.
