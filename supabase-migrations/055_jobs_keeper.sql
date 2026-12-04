-- 055 One idle worker "keeper" at a time (APPLIED to live Supabase on Dec 4, 2026 -- additive, idempotent; verified: take/blocked/renew/expiry behave, anon+authenticated have no access, test rows removed).
-- While an auto-list waits out its 10-minute Undo, the job worker keeps one
-- chain alive (idle hops of ~20 s). Without a shared lock every kick started
-- its own idle chain (one per item with auto-list). Upstash Redis isn't set
-- up on Vercel, so the lock lives here: one row, taken/renewed through a
-- service-role-only function. Nothing in live main reads it.
--
-- Rollback:
--   drop function if exists public.take_jobs_keeper(text, integer);
--   drop table if exists public.jobs_keeper;

create table if not exists public.jobs_keeper (
  id smallint primary key default 1 check (id = 1),
  token text not null,
  until timestamptz not null
);
alter table public.jobs_keeper enable row level security;
-- No policies: only the service role (through the function below) touches it.
revoke all on table public.jobs_keeper from anon, authenticated;

-- true = p_token holds the keeper slot until now() + p_ttl_ms (taken when free/expired, renewed when ours).
create or replace function public.take_jobs_keeper(p_token text, p_ttl_ms integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  got text;
begin
  insert into public.jobs_keeper as k (id, token, until)
  values (1, p_token, now() + make_interval(secs => greatest(least(p_ttl_ms, 600000), 1000) / 1000.0))
  on conflict (id) do update
    set token = excluded.token, until = excluded.until
    where k.token = excluded.token or k.until < now()
  returning token into got;
  return got is not null and got = p_token;
end;
$$;
revoke all on function public.take_jobs_keeper(text, integer) from public;
revoke all on function public.take_jobs_keeper(text, integer) from anon, authenticated;
grant execute on function public.take_jobs_keeper(text, integer) to service_role;
