-- APPLIED to live 2026-12-11.
-- iPhone shortcut: when the last photos were turned into a batch, and a daily upload cap (600/day).
alter table public.upload_keys add column if not exists last_batch_at timestamptz;
alter table public.upload_keys add column if not exists day date;
alter table public.upload_keys add column if not exists day_count integer not null default 0;
-- Rollback: alter table public.upload_keys drop column last_batch_at, drop column day, drop column day_count;
