-- "List it or lot it" (Dec 2026): a lot is a normal draft (the parent) made
-- from other drafts (the pieces). Pieces keep their own row, SKU, bin and
-- photos; lot_parent_id hides them from Drafts/listing until the lot is
-- split (or the lot draft is deleted: on delete set null brings them back).
alter table public.drafts add column if not exists lot_parent_id uuid references public.drafts(id) on delete set null;
-- On the lot draft: what each piece was (title, SKU, size, flaws,
-- measurements) for the buyer's "What's included" list and the packing slip.
alter table public.drafts add column if not exists lot_items jsonb;
create index if not exists drafts_lot_parent_idx on public.drafts(lot_parent_id) where lot_parent_id is not null;
-- APPLIED to live 2026-12-10 (additive; Supabase project ctmkjrzqdlggfcjyjxbo).
-- Rollback: drop index drafts_lot_parent_idx; alter table public.drafts drop column lot_items; alter table public.drafts drop column lot_parent_id;
