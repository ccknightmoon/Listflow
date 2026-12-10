-- APPLIED to live 2026-12-10.
-- Sel's choice (Dec 10, 2026): "Learn my fixes" is ON by default for every
-- seller, with the switch in Settings -> Automation to turn it off. Learning
-- stays per seller (own edits only, never shared). Existing accounts are
-- switched on once here; a seller who turns it off afterwards stays off.
alter table public.app_settings alter column learn_fixes_enabled set default true;
-- One-time data change, run with this migration on 2026-12-10 (kept as a
-- comment: migration files stay schema-only):
--   update public.app_settings set learn_fixes_enabled = true where learn_fixes_enabled = false;
-- Rollback: alter table public.app_settings alter column learn_fixes_enabled set default false;
