-- =========================================================================
-- GymSocial — delete my account
-- Run once in the Supabase SQL editor. Safe to re-run.
--
-- Settings -> Delete account calls delete_my_account(), which deletes the
-- account of whoever calls it (never anyone else's) and everything that's
-- theirs: profile, workouts and their sets, comments, reactions, tags,
-- friends and friend requests, "at the gym" status, notifications, Spark's
-- daily count. The App Store requires this for any app with accounts.
--
-- What stays, without their name on it:
--   * gyms they added to the public directory (other people train there).
--     Their private home gyms go, unless someone else's workout uses one.
--   * an exercise of theirs that a friend copied into a workout: that friend
--     gets their own copy, so the friend's workout is untouched.
--
-- Their workout photos are deleted by the app first (Supabase only lets
-- photos be deleted through Storage, not from SQL).
--
-- delete_my_account(false) deletes nothing: it says what would go, so the
-- app can show it before you confirm. Until this file is run, the app says
-- deleting isn't available yet and nothing happens.
-- =========================================================================

create or replace function public.delete_my_account(p_confirm boolean default false)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  n_workouts int;
  ex record;
  other record;
  target uuid;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;

  select count(*) into n_workouts from public.workouts where user_id = me;
  if not coalesce(p_confirm, false) then
    return json_build_object('workouts', n_workouts);
  end if;

  -- friends' workouts that use one of my exercises get their own copy of it
  for ex in
    select e.id, e.name, e.category, e.metric from public.exercises e
    where e.owner_id = me
      and exists (select 1 from public.workout_exercises we join public.workouts w on w.id = we.workout_id
                  where we.exercise_id = e.id and w.user_id <> me)
  loop
    for other in
      select distinct w.user_id from public.workout_exercises we join public.workouts w on w.id = we.workout_id
      where we.exercise_id = ex.id and w.user_id <> me
    loop
      select id into target from public.exercises
        where owner_id = other.user_id and lower(name) = lower(ex.name) limit 1;
      if target is null then
        insert into public.exercises (owner_id, name, category, metric)
          values (other.user_id, ex.name, ex.category, ex.metric) returning id into target;
      end if;
      update public.workout_exercises set exercise_id = target
        where exercise_id = ex.id
          and workout_id in (select id from public.workouts where user_id = other.user_id);
      target := null;
    end loop;
  end loop;

  -- my workouts (sets, comments, reactions and tags on them go with them)
  delete from public.workouts where user_id = me;

  -- gyms: private ones go unless still used; public ones stay, without my name
  delete from public.gyms g
    where g.created_by = me and g.is_private
      and not exists (select 1 from public.workouts w where w.gym_id = g.id)
      and not exists (select 1 from public.gyms m where m.merged_into = g.id);
  update public.gyms set created_by = null where created_by = me;

  -- the account itself; everything else of mine goes with it (on delete cascade)
  delete from auth.users where id = me;

  return json_build_object('deleted', true, 'workouts', n_workouts);
end;
$$;

revoke all on function public.delete_my_account(boolean) from public, anon;
grant execute on function public.delete_my_account(boolean) to authenticated;
