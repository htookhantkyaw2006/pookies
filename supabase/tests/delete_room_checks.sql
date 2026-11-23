-- Checks that closing an office (delete_room) is admin-only and thorough.
-- Like the other check scripts it always ends with an error so nothing is
-- kept: "ALL DELETE CHECKS PASSED (rolled back)" is good news.

do $$
declare
  ana uuid := gen_random_uuid();   -- makes the office, so admin
  ben uuid := gen_random_uuid();   -- a plain member
  cy uuid := gen_random_uuid();    -- an outsider
  dee uuid := gen_random_uuid();   -- an admin of the demo office
  code text;
  room uuid;
  denied boolean;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ana, 'authenticated', 'authenticated', true),
    (ben, 'authenticated', 'authenticated', true),
    (cy, 'authenticated', 'authenticated', true),
    (dee, 'authenticated', 'authenticated', true);
  execute 'set local role authenticated';

  -- Ana opens an office; Ben joins it.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  code := public.create_room('Ana', 'peach', 'cat', 'Asia/Bangkok');
  select id into room from public.workspaces where join_code = code;
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  perform public.join_room(code, 'Ben', 'sky', 'bear', 'UTC');
  -- Give it some things, to be sure they go too.
  perform public.submit_score('darts', 100);
  perform public.save_check_in('nothing', 'stuff', '');

  -- A plain member can't close the office.
  denied := false;
  begin perform public.delete_room(); exception when raise_exception then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a member closed the office'; end if;
  if not exists (select 1 from public.workspaces where id = room) then raise exception 'CHECK FAILED: office gone after a member tried'; end if;

  -- An outsider can't close it either.
  perform set_config('request.jwt.claims', json_build_object('sub', cy, 'role', 'authenticated')::text, true);
  denied := false;
  begin perform public.delete_room(); exception when raise_exception then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: an outsider closed the office'; end if;

  -- A signed-out visitor can't call it at all.
  execute 'set local role anon';
  denied := false;
  begin perform public.delete_room(); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a signed-out visitor closed an office'; end if;
  execute 'set local role authenticated';

  -- The admin closes it: the office, both memberships, the score, the check-in
  -- and both guests' profiles are all gone.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  perform public.delete_room();
  execute 'reset role';
  if exists (select 1 from public.workspaces where id = room) then raise exception 'CHECK FAILED: the office survived'; end if;
  if exists (select 1 from public.workspace_members where workspace_id = room) then raise exception 'CHECK FAILED: members survived'; end if;
  if exists (select 1 from public.check_ins where workspace_id = room) then raise exception 'CHECK FAILED: check-ins survived'; end if;
  if exists (select 1 from public.game_scores where workspace_id = room) then raise exception 'CHECK FAILED: scores survived'; end if;
  if exists (select 1 from public.profiles where id in (ana, ben)) then raise exception 'CHECK FAILED: guest profiles survived'; end if;

  -- The shared demo office can never be closed, even by an admin of it.
  if exists (select 1 from public.workspaces where is_demo) then
    insert into public.profiles (id, display_name) values (dee, 'Dee');
    insert into public.workspace_members (workspace_id, user_id, role)
      select id, dee, 'admin' from public.workspaces where is_demo
      on conflict do nothing;
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', json_build_object('sub', dee, 'role', 'authenticated')::text, true);
    denied := false;
    begin perform public.delete_room(); exception when raise_exception then denied := true; end;
    if not denied then raise exception 'CHECK FAILED: the demo office was closed'; end if;
    if not exists (select 1 from public.workspaces where is_demo) then raise exception 'CHECK FAILED: the demo office is gone'; end if;
    execute 'reset role';
  end if;

  raise exception 'ALL DELETE CHECKS PASSED (rolled back)';
end;
$$;
