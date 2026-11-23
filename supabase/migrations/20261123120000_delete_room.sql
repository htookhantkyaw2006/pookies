-- Closing an office for good.
--
-- Leaving (leave_room) only removes you; an office is deleted automatically
-- when its last person leaves. This adds a deliberate "close the office"
-- that an admin can do while others are still in it: the whole office and
-- everything in it goes, and everyone is dropped back to the lobby.
--
--   delete_room  an admin closes the office: its members, check-ins, invites,
--                scores and photos go with it, and the members' guest
--                profiles are tidied away. The shared demo office is safe.

create function public.delete_room()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_workspace uuid;
  v_members uuid[];
begin
  if v_user is null then
    raise exception 'Sign in first.';
  end if;

  select m.workspace_id into v_workspace
    from public.workspace_members m
   where m.user_id = v_user;
  if v_workspace is null then
    raise exception 'You are not in an office.';
  end if;

  if not private.is_admin(v_workspace) then
    raise exception 'Only an admin can close the office.';
  end if;

  if exists (select 1 from public.workspaces w where w.id = v_workspace and w.is_demo) then
    raise exception 'The demo office can''t be closed.';
  end if;

  -- Hold the office still while we close it.
  perform 1 from public.workspaces w where w.id = v_workspace for update;

  -- Remember who was in it; their guest profiles go once the office does.
  select array_agg(m.user_id) into v_members
    from public.workspace_members m
   where m.workspace_id = v_workspace;

  -- Deleting the office cascades its members, invites, check-ins, scores and
  -- photos. The DELETE also pings every open browser, which finds the office
  -- gone and drops to the lobby.
  delete from public.workspaces w where w.id = v_workspace;

  -- Tidy away the now-ownerless guest profiles (the admin's own included).
  delete from public.profiles p where p.id = any(v_members);
end;
$$;

revoke all on function public.delete_room() from public, anon;
grant execute on function public.delete_room() to authenticated;
