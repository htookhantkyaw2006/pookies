-- Knock to talk: a private inbox channel for each person.
--
-- The office channel ("workspace:<id>") is a broadcast everyone in the office
-- receives, so a conversation must never travel on it. Instead every person
-- listens to an inbox of their own:
--
--   talk:<workspace id>:<their user id>
--
-- You may READ only your own inbox, and you may WRITE to the inbox of anyone
-- in the same office. Knocks, accepts, "not now"s and the chat lines all go
-- that way, so nobody else can listen in by watching their own connection.
--
-- These are extra policies rather than changes to the office-channel ones:
-- policies are OR'd together, so the existing rules carry on untouched.

-- Pulls the office and the person out of "talk:<uuid>:<uuid>", or nothing.
create function private.talk_topic_parts(topic text)
returns table (workspace_id uuid, member_id uuid)
language sql
immutable
set search_path = ''
as $$
  select substring(topic from 6 for 36)::uuid,
         substring(topic from 43 for 36)::uuid
   where topic ~ '^talk:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

-- Reading: your own inbox, and only while you're still in that office.
create function private.can_read_talk(topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.talk_topic_parts(topic) p
    where p.member_id = (select auth.uid())
      and private.is_member(p.workspace_id)
  );
$$;

-- Writing: to anyone who is in the same office as you, yourself included.
create function private.can_send_talk(topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.talk_topic_parts(topic) p
    where private.is_member(p.workspace_id)
      and exists (
        select 1 from public.workspace_members m
         where m.workspace_id = p.workspace_id
           and m.user_id = p.member_id
      )
  );
$$;

revoke all on function private.talk_topic_parts(text), private.can_read_talk(text),
  private.can_send_talk(text) from public, anon;
grant execute on function private.talk_topic_parts(text), private.can_read_talk(text),
  private.can_send_talk(text) to authenticated;

create policy "People read their own talk inbox"
  on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and private.can_read_talk((select realtime.topic()))
  );

create policy "Teammates write to each other's talk inbox"
  on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and private.can_send_talk((select realtime.topic()))
  );
