-- APPLIED to live 2026-12-09 (Dec 9 review, items 1-8 and 21).
-- * price_drop_log / auto_offer_log accept 'pending' (row written BEFORE eBay
--   is called, so a run cut off mid-way never repeats a drop or an offer).
-- * automation_log.status (pending/done/failed; null = done) for bundle offers.
-- * app_settings.automation_default_floor: floor % for items with no floor
--   and no cost ({under50, over50} or {enabled:false}); null = recommended.
-- * claim_automation_part(): atomic "run this part once per local day".
alter table public.price_drop_log drop constraint if exists price_drop_log_status_check;
alter table public.price_drop_log add constraint price_drop_log_status_check check (status in ('done', 'failed', 'pending'));
alter table public.auto_offer_log drop constraint if exists auto_offer_log_status_check;
alter table public.auto_offer_log add constraint auto_offer_log_status_check check (status in ('sent', 'skipped', 'failed', 'preview', 'pending'));
alter table public.automation_log add column if not exists status text;
alter table public.app_settings add column if not exists automation_default_floor jsonb;

create or replace function public.claim_automation_part(p_user uuid, p_part text, p_date text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  insert into public.app_settings (user_id) values (p_user) on conflict (user_id) do nothing;
  update app_settings
     set automation_last_runs = coalesce(automation_last_runs, '{}'::jsonb) || jsonb_build_object(p_part, p_date)
   where user_id = p_user
     and coalesce(automation_last_runs ->> p_part, '') <> p_date;
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function public.claim_automation_part(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_automation_part(uuid, text, text) to service_role;

-- Rollback: alter table public.price_drop_log drop constraint price_drop_log_status_check, add constraint price_drop_log_status_check check (status in ('done','failed')) (after removing pending rows); same for auto_offer_log; alter table public.automation_log drop column status; alter table public.app_settings drop column automation_default_floor; drop function public.claim_automation_part(uuid, text, text);
