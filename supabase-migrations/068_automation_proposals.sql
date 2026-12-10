-- APPLIED to live 2026-12-10.
-- Ask-first automations (Dec 10, 2026, Sel): before Listflow changes a
-- listing by itself (price drops, eBay sales, Promoted listings, offers to
-- watchers, smart relist, buyer feedback) it writes a PROPOSAL the seller
-- approves (all or item by item) or skips. In "auto" mode the run happens as
-- before and is recorded here as auto_done ("what Listflow did today").
-- Additive only. The seller reads their own rows; all writes go through the
-- server (service role), which re-checks ownership.
create table if not exists public.automation_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('price_drops', 'promoted', 'watcher_offers', 'smart_relist', 'buyer_feedback')),
  status text not null default 'open' check (status in ('open', 'done', 'expired', 'superseded', 'auto_done')),
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  decided_at timestamptz
);
create index if not exists automation_proposals_user_status on public.automation_proposals (user_id, status, created_at desc);
-- One open proposal per kind: a new run supersedes the old one first.
create unique index if not exists automation_proposals_one_open on public.automation_proposals (user_id, kind) where status = 'open';

create table if not exists public.automation_proposal_items (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.automation_proposals(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  ebay_listing_id text,
  draft_id uuid,
  title text,
  action jsonb not null default '{}'::jsonb,
  reason text,
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'skipped')),
  exec_status text check (exec_status in ('executing', 'done', 'failed', 'stale')),
  error text,
  decided_at timestamptz,
  executed_at timestamptz
);
create index if not exists automation_proposal_items_proposal on public.automation_proposal_items (proposal_id);
create index if not exists automation_proposal_items_user_listing on public.automation_proposal_items (user_id, ebay_listing_id, decided_at desc);

alter table public.automation_proposals enable row level security;
alter table public.automation_proposal_items enable row level security;
create policy automation_proposals_own_read on public.automation_proposals for select using ((select auth.uid()) = user_id);
create policy automation_proposal_items_own_read on public.automation_proposal_items for select using ((select auth.uid()) = user_id);

-- Rollback: drop table public.automation_proposal_items; drop table public.automation_proposals;
