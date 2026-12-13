-- APPLIED to live 2026-12-13 (Supabase MCP; additive).
-- Dec 13, 2026 (thread "Build accuracy upgrades for photo-only listing").
-- Additive. The price Listflow suggested when the draft was first saved,
-- and where it came from (own / house / kind / comps / estimate), so we can
-- measure how often the seller changes it and how close each source gets.
-- Mirrors ai_title (first saved title). Rollback: drop both columns.
alter table public.drafts add column if not exists ai_price numeric(10,2);
alter table public.drafts add column if not exists ai_price_source text;
