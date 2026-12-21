begin;

revoke all on function public.get_workspace_by_invite_code(text, text, uuid)
  from public, anon, authenticated;
drop function if exists public.get_workspace_by_invite_code(text, text, uuid);

alter table public.mess_members
  drop constraint if exists mess_members_status_check;
alter table public.mess_members
  add constraint mess_members_status_check
  check (status in ('active', 'new', 'rejected', 'left'));

drop index if exists public.mess_members_one_mess_per_user;
create unique index mess_members_one_mess_per_user
  on public.mess_members(user_id)
  where user_id is not null and status not in ('left', 'rejected');

alter function public.get_mess_by_invite_code(text)
  rename to get_mess_by_invite_code_before_verification;

create function public.get_mess_by_invite_code(_code text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _result json;
  _members jsonb;
begin
  _result := public.get_mess_by_invite_code_before_verification(_code);
  select coalesce(jsonb_agg(value), '[]'::jsonb)
    into _members
    from jsonb_array_elements((_result::jsonb)->'members') as item(value)
    where value->>'status' not in ('left', 'rejected');
  return ((_result::jsonb) || jsonb_build_object('members', _members))::json;
end
$$;

revoke all on function public.get_mess_by_invite_code_before_verification(text)
  from public, anon, authenticated;
grant execute on function public.get_mess_by_invite_code(text) to anon, authenticated;

alter function public.get_workspace_by_invite_code(text, text, text)
  rename to get_workspace_by_invite_code_before_verification;

create function public.get_workspace_by_invite_code(
  _code text,
  _month text,
  _guest_token text default null
)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _result json;
  _members jsonb;
  _summary jsonb;
  _active_members integer;
begin
  _result := public.get_workspace_by_invite_code_before_verification(_code, _month, _guest_token);

  select coalesce(jsonb_agg(value), '[]'::jsonb)
    into _members
    from jsonb_array_elements((_result::jsonb)->'members') as item(value)
    where value->>'status' not in ('left', 'rejected');

  select count(*) into _active_members
    from public.mess_members m
    join public.messes ms on ms.id = m.mess_id
    where ms.invite_code = _code and m.status = 'active';

  _summary := ((_result::jsonb)->'summary') ||
    jsonb_build_object('active_members', _active_members);

  return ((_result::jsonb) ||
    jsonb_build_object('members', _members, 'summary', _summary))::json;
end
$$;

revoke all on function public.get_workspace_by_invite_code_before_verification(text, text, text)
  from public, anon, authenticated;
grant execute on function public.get_workspace_by_invite_code(text, text, text)
  to anon, authenticated;

create or replace function public.create_guest_session(_code text, _member_id uuid default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  _mess record;
  _token text;
  _session_role text := 'guest';
begin
  if coalesce(_code, '') !~ '^[0-9]{6}$' then
    raise exception 'Invalid 6-digit code format';
  end if;

  select id into _mess from public.messes where invite_code = _code;
  if _mess.id is null then
    raise exception 'Invalid invite code.';
  end if;

  if _member_id is not null then
    if not exists (
      select 1 from public.mess_members
      where id = _member_id
        and mess_id = _mess.id
        and role = 'member'
        and status not in ('left', 'rejected')
    ) then
      raise exception 'Member not found in this mess.';
    end if;
    _session_role := 'member';
  end if;

  _token := encode(gen_random_bytes(32), 'hex');
  insert into public.mess_guest_sessions (token, mess_id, member_id, role)
  values (_token, _mess.id, _member_id, _session_role);

  return json_build_object(
    'token', _token,
    'mess_id', _mess.id,
    'role', _session_role,
    'expires_in', 2592000
  );
end
$$;

create policy "verified members message mess admin"
  on public.mess_notifications
  for insert to authenticated
  with check (
    sender_id is not null
    and recipient_id is not null
    and exists (
      select 1
      from public.mess_members sender
      where sender.id = mess_notifications.sender_id
        and sender.mess_id = mess_notifications.mess_id
        and sender.user_id = auth.uid()
        and sender.role = 'member'
        and sender.status = 'active'
    )
    and exists (
      select 1
      from public.mess_members recipient
      where recipient.id = mess_notifications.recipient_id
        and recipient.mess_id = mess_notifications.mess_id
        and recipient.role = 'admin'
    )
  );

create or replace function public.notify_member_verification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _admin_id uuid;
begin
  if old.role = 'admin' and old.status is distinct from new.status then
    raise exception 'The mess admin status cannot be changed here.';
  end if;

  if old.status = 'new' and new.status in ('active', 'rejected') then
    select id into _admin_id
    from public.mess_members
    where mess_id = new.mess_id and role = 'admin'
    order by created_at
    limit 1;

    insert into public.mess_notifications (
      mess_id, sender_id, recipient_id, title, message, type
    )
    values (
      new.mess_id,
      _admin_id,
      new.id,
      case when new.status = 'active' then 'Membership approved' else 'Membership request rejected' end,
      case when new.status = 'active'
        then 'Your membership has been verified. You can now message the mess admin.'
        else 'Your membership request was rejected. Contact the mess admin if you need help.'
      end,
      'info'
    );
  end if;
  return new;
end
$$;

drop trigger if exists member_verification_notification on public.mess_members;
create trigger member_verification_notification
  after update of status on public.mess_members
  for each row execute function public.notify_member_verification();

revoke all on function public.notify_member_verification() from public, anon, authenticated;

commit;
