-- 048 (NOT APPLIED -- needs Sel's approval). Where else an item is listed.
--
-- Listflow never posts to Poshmark/Mercari/Depop (copy-ready helpers only).
-- When Sel marks "I listed it on Poshmark", it's remembered here so a sale
-- on eBay shows "Remove it from Poshmark" (To-ship + the Sold! alert) --
-- the double-sell problem every cross-lister complains about.
--
-- Rollback: alter table public.drafts drop column if exists crosslisted_on;

alter table public.drafts add column if not exists crosslisted_on text[] not null default '{}'
  check (crosslisted_on <@ array['poshmark','mercari','depop']::text[]);
