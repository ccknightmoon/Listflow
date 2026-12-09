-- APPLIED to live 2026-12-09.
-- Plan item 16 (Dec 9, 2026): the seller confirms an often-faked brand
-- (Chanel, Supreme, Louis Vuitton...) is genuine before it can list.
-- Additive; drafts without the column save the rest (OPTIONAL_DRAFT_COLUMNS).
alter table public.drafts add column if not exists authenticity_checked boolean not null default false;
-- Rollback: alter table public.drafts drop column if exists authenticity_checked;
