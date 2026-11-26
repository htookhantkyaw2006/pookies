-- Checks that a conversation stays private: you read only your own talk inbox,
-- and you can only write to someone in the same office. Like the other check
-- scripts it always ends with an error so nothing is kept:
-- "ALL TALK INBOX CHECKS PASSED (rolled back)" is good news.

do $$
declare
  ana uuid := gen_random_uuid();
  ben uuid := gen_random_uuid();
  cy  uuid := gen_random_uuid();   -- an outsider, in no office
  code text;
  room uuid;
begin
  insert into auth.users (id, aud, role, is_anonymous) values
    (ana, 'authenticated', 'authenticated', true),
    (ben, 'authenticated', 'authenticated', true),
    (cy, 'authenticated', 'authenticated', true);
  execute 'set local role authenticated';

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  code := public.create_room('Ana', 'peach', 'cat', 'UTC');
  select id into room from public.workspaces where join_code = code;
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  perform public.join_room(code, 'Ben', 'sky', 'bear', 'UTC');

  -- Ana reads her own inbox, and nobody else's. This is the whole point: a
  -- teammate must not be able to listen in on someone else's conversation.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  if not private.can_read_talk('talk:' || room || ':' || ana) then
    raise exception 'CHECK FAILED: Ana cannot read her own inbox';
  end if;
  if private.can_read_talk('talk:' || room || ':' || ben) then
    raise exception 'CHECK FAILED: Ana can read Ben''s inbox';
  end if;

  -- She may write to Ben's inbox, because they share an office.
  if not private.can_send_talk('talk:' || room || ':' || ben) then
    raise exception 'CHECK FAILED: Ana cannot write to Ben''s inbox';
  end if;

  -- An outsider can neither read nor write any inbox in that office.
  perform set_config('request.jwt.claims', json_build_object('sub', cy, 'role', 'authenticated')::text, true);
  if private.can_read_talk('talk:' || room || ':' || ana) then
    raise exception 'CHECK FAILED: an outsider read an inbox';
  end if;
  if private.can_read_talk('talk:' || room || ':' || cy) then
    raise exception 'CHECK FAILED: an outsider read an inbox of their own there';
  end if;
  if private.can_send_talk('talk:' || room || ':' || ana) then
    raise exception 'CHECK FAILED: an outsider wrote into the office';
  end if;

  -- Rubbish topics are refused rather than crashed on.
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  if private.can_read_talk('talk:not-a-uuid:' || ana) then raise exception 'CHECK FAILED: junk topic read'; end if;
  if private.can_read_talk('workspace:' || room) then raise exception 'CHECK FAILED: office topic read as talk'; end if;
  if private.can_read_talk(null) then raise exception 'CHECK FAILED: null topic read'; end if;
  if private.can_send_talk('talk:' || room || ':' || cy) then
    raise exception 'CHECK FAILED: wrote to someone who is not in the office';
  end if;

  execute 'reset role';
  raise exception 'ALL TALK INBOX CHECKS PASSED (rolled back)';
end;
$$;
