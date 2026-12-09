-- APPLIED to live 2026-12-09.
-- Plan item 25 (Dec 9, 2026): the title a draft was first saved with (the
-- AI's), so the seller's own title edits can be shown to the AI as examples.
-- Additive; drafts without the column still save (OPTIONAL_DRAFT_COLUMNS).
alter table public.drafts add column if not exists ai_title text;
-- Rollback: alter table public.drafts drop column if exists ai_title;
