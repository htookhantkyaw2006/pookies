-- Checks the focus-time rules (start_focus, end_focus). Like the other check
-- scripts it always ends with an error so nothing is kept:
-- "ALL FOCUS CHECKS PASSED (rolled back)" is good news.

do $$
declare
  ana uuid := gen_random_uuid();
  ben uuid := gen_random_uuid();
  code text;
  denied boolean;
  v_until timestamptz;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ana, 'authenticated', 'authenticated', true),
    (ben, 'authenticated', 'authenticated', true);
  execute 'set local role authenticated';

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  code := public.create_room('Ana', 'peach', 'cat', 'UTC');
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  perform public.join_room(code, 'Ben', 'sky', 'bear', 'UTC');

  -- A focus session starts and comes back with its finishing time.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  v_until := public.start_focus(25);
  if v_until is null or v_until <= now() then raise exception 'CHECK FAILED: start_focus gave no future time'; end if;
  if (select focus_until from public.workspace_members where user_id = ana) is null then
    raise exception 'CHECK FAILED: focus was not saved';
  end if;
  -- The chosen status is left alone underneath, so they go back to it after.
  if (select status from public.workspace_members where user_id = ana) <> 'online' then
    raise exception 'CHECK FAILED: start_focus changed the saved status';
  end if;

  -- Silly lengths are refused.
  denied := false;
  begin perform public.start_focus(4); exception when raise_exception then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a 4 minute focus was allowed'; end if;
  denied := false;
  begin perform public.start_focus(181); exception when raise_exception then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a 181 minute focus was allowed'; end if;
  denied := false;
  begin perform public.start_focus(null); exception when raise_exception then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a null focus was allowed'; end if;

  -- focus_until is left out of the column grants, so it can't be set by hand:
  -- nobody can park themselves in focus for a hundred years.
  denied := false;
  begin
    update public.workspace_members set focus_until = now() + interval '100 years' where user_id = ana;
  exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: focus_until was set directly'; end if;

  -- You can't take someone else out of focus.
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  perform public.end_focus();
  if (select focus_until from public.workspace_members where user_id = ana) is null then
    raise exception 'CHECK FAILED: Ben ended Ana''s focus';
  end if;

  -- Ending your own works.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  perform public.end_focus();
  if (select focus_until from public.workspace_members where user_id = ana) is not null then
    raise exception 'CHECK FAILED: end_focus did not clear it';
  end if;

  -- Signed-out visitors can't call either one.
  execute 'set local role anon';
  denied := false;
  begin perform public.start_focus(25); exception when insufficient_privilege then denied := true; end;
  if not denied then raise exception 'CHECK FAILED: a signed-out visitor started focus'; end if;
  execute 'reset role';

  raise exception 'ALL FOCUS CHECKS PASSED (rolled back)';
end;
$$;
