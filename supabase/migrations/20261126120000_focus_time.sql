-- Focus time: a stretch of quiet that nobody should knock on.
--
-- Rather than a new status, a member gets a `focus_until` time. While it is in
-- the future they show as "Focus", knocks are refused, and everyone can see
-- when they are back. It lapses on its own when the time passes, so there is
-- nothing to tidy up afterwards and no clock to run on the server.
--
-- The chosen status (online / busy / away) is left alone underneath, so when
-- focus lapses or is ended early, people go back to whatever they were — which
-- is also whatever room they are standing in says they are.
--
--   start_focus(minutes)  begin, or extend, a focus session
--   end_focus()           finish it early
--
-- focus_until is deliberately NOT in the column grants: it is only ever set
-- through these two functions, so nobody can park themselves in focus forever.

alter table public.workspace_members
  add column focus_until timestamptz;

-- Begin a focus session. Five minutes to three hours; anything else is refused.
create function public.start_focus(p_minutes integer)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_until timestamptz;
begin
  if v_user is null then
    raise exception 'Sign in first.';
  end if;
  if p_minutes is null or p_minutes < 5 or p_minutes > 180 then
    raise exception 'A focus session runs from 5 minutes to 3 hours.';
  end if;

  v_until := now() + make_interval(mins => p_minutes);
  update public.workspace_members
     set focus_until = v_until,
         status_updated_at = now()
   where user_id = v_user;
  if not found then
    raise exception 'You are not in an office.';
  end if;
  return v_until;
end;
$$;

-- Finish focus early. Quiet when there was nothing to finish.
create function public.end_focus()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    return;
  end if;
  update public.workspace_members
     set focus_until = null,
         status_updated_at = now()
   where user_id = v_user;
end;
$$;

revoke all on function public.start_focus(integer), public.end_focus() from public, anon;
grant execute on function public.start_focus(integer), public.end_focus() to authenticated;
