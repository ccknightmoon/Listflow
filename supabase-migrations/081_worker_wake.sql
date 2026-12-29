-- One-minute alarm clock for the background queue (review plan item 10).
-- APPLIED to live Dec 25, 2026 (after the release with /api/jobs/wake).
-- Every minute the database looks for work that is due while no worker is on
-- it, and only then calls the app to start one. Free: pg_cron and pg_net are
-- part of Supabase; nothing is called while the queue is empty.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- One row: where to call and the random token that proves it's this database.
create table if not exists public.worker_wake (
  id boolean primary key default true check (id),
  url text not null,
  token text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  last_woke_at timestamptz
);
alter table public.worker_wake enable row level security; -- no policies on purpose
revoke all on public.worker_wake from anon, authenticated;
insert into public.worker_wake (url) values ('https://listflow-two.vercel.app/api/jobs/wake') on conflict (id) do nothing;

create or replace function public.check_worker_wake_token(p_token text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.worker_wake w where w.token = p_token);
$$;
revoke all on function public.check_worker_wake_token(text) from public, anon, authenticated;
grant execute on function public.check_worker_wake_token(text) to service_role;

create or replace function public.wake_worker_if_needed()
returns boolean language plpgsql security definer set search_path = '' as $$
declare w public.worker_wake;
begin
  -- Someone is working: their own hand-off keeps the queue moving.
  if exists (select 1 from public.listing_jobs where status = 'running' and locked_until > now()) then
    return false;
  end if;
  -- 30 s of grace so a hand-off already on its way isn't doubled.
  if not exists (
    select 1 from public.listing_jobs
    where (status = 'queued' and run_after < now() - interval '30 seconds')
       or (status = 'running' and locked_until < now())
  ) then
    return false;
  end if;
  select * into w from public.worker_wake limit 1;
  if w.url is null then return false; end if;
  perform net.http_post(
    url := w.url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-wake-token', w.token),
    timeout_milliseconds := 10000
  );
  update public.worker_wake set last_woke_at = now() where id;
  return true;
end $$;
revoke all on function public.wake_worker_if_needed() from public, anon, authenticated;

select cron.schedule('listflow-wake-worker', '* * * * *', 'select public.wake_worker_if_needed()');
-- cron keeps a line per run; a week is plenty.
select cron.schedule('listflow-wake-tidy', '17 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

-- Rollback:
--   select cron.unschedule('listflow-wake-worker'); select cron.unschedule('listflow-wake-tidy');
--   drop function public.wake_worker_if_needed(); drop function public.check_worker_wake_token(text);
--   drop table public.worker_wake;
