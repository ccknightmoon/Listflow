-- APPLIED to live 2026-12-16 (Supabase MCP; additive).
-- Dec 16, 2026 (Sel: Batches must show exactly what is live on eBay).
-- Additive. What the listing looked like on eBay at the last sync (the
-- fields Listflow takes from eBay), so a later sync can tell, field by
-- field, who changed what: only eBay changed -> take eBay's; only Listflow
-- changed -> keep it; both -> conflict for that field only. Replaces the
-- "draft saved after the last sync" guess, which photo cleanup, price drops
-- and cost edits tripped, so eBay-app edits (a new main photo) were never
-- pulled. Rollback: drop the column.
alter table public.drafts add column if not exists ebay_base jsonb;
