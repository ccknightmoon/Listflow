-- NOT APPLIED yet (Jan 1, 2027).
-- "Clean up listings" (Jan 1, 2027): one suggested fix per live listing.
-- Additive only. Nothing here changes a draft or a listing: a row is a
-- suggestion until the seller approves it, then the record used for Undo.
-- Without this table the Clean up screen says it isn't set up yet; nothing
-- else in the app reads it.
create table if not exists public.listing_fixes (
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  listing_id text not null,
  -- to_read | reading | ready | look | nothing | queued | sending | done | failed | undo_queued | undoing | undone | skipped
  status text not null default 'to_read',
  kind text,
  sure boolean not null default false,
  title text,
  sku text,
  thumbnail text,
  price numeric(10,2),
  -- What would change, the values on eBay now, and what was really there when it was sent.
  fix jsonb,
  before jsonb,
  undo jsonb,
  notes jsonb not null default '[]'::jsonb,
  tag_photo text,
  error text,
  attempts integer not null default 0,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, draft_id)
);
create index if not exists listing_fixes_due_idx on public.listing_fixes (status, run_after);
create index if not exists listing_fixes_draft_idx on public.listing_fixes (draft_id);
alter table public.listing_fixes enable row level security;
-- Sellers can read their own rows; only the server writes them.
drop policy if exists "Own listing fixes" on public.listing_fixes;
create policy "Own listing fixes" on public.listing_fixes for select to authenticated using ((select auth.uid()) = user_id);

-- Rollback: drop table public.listing_fixes;
