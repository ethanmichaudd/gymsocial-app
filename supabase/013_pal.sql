-- =========================================================================
-- GymSocial — the workout pal (AI)
-- Run once in the Supabase SQL editor. Safe to re-run.
--
-- The pal itself is the "pal" Edge Function (supabase/functions/pal). This
-- file only adds a daily count per person, so one person (or a stuck
-- button) can't use up the whole app's free AI allowance. Nobody can read or
-- change the counts from the app: only the Edge Function, through
-- pal_count(), which it calls with the service key.
--
-- Until it's run, the pal still works; there's just no daily cap.
-- =========================================================================

create table if not exists public.pal_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);

alter table public.pal_usage enable row level security;
-- no policies on purpose: the app can't see this table at all

-- Adds one to today's count for a person and returns the new count.
create or replace function public.pal_count(p_user uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  insert into public.pal_usage (user_id, day, count) values (p_user, current_date, 1)
  on conflict (user_id, day) do update set count = public.pal_usage.count + 1
  returning count into n;
  -- old days are of no use: keep the table small
  delete from public.pal_usage where day < current_date - 7;
  return n;
end $$;

revoke all on function public.pal_count(uuid) from public, anon, authenticated;
