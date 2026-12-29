-- How much one person can store, and where a request's file may point.
--
-- APPLIED 2026-12-29 with the owner's approval. Checks: supabase/proposed/tests/room_limits.sql on a local copy.
--
-- Why: the demo logins are published, so anyone can sign in and write. Home inventory has caps;
-- requests, messages, their files, and a client's or broker's own lists had none.
--
-- What it does:
--   1. private.check_room(), a trigger on seven tables. A row holds 20,000 characters at most,
--      and one person or brokerage a set number of rows, fewer in the demo:
--                                         demo     others
--        requests, for a client a day       20         50
--        messages, for a person a day       60        300
--        entities, for a client            200      1,000
--        assets, for a client              300      3,000
--        ownership links, for a client     500      5,000
--        companies, for a brokerage        300      5,000
--        underwriters, for a brokerage     300      5,000
--      Live on 2026-12-29 the most were 2, 0, 28, 16, and 73 companies and underwriters.
--   2. Files on a request: none from a demo login; from anyone else 50 a request and 100 a day,
--      by plain upload only (an upload link is checked when made, not when used).
--   3. A message's file path is the request, a folder and a plain name. It was checked for its
--      first part alone, so the rest could lead out of the folder.
--
-- A write with no signed-in person (the SQL editor, a server job) is not counted.
-- Changes no row and no grant.

begin;
set local lock_timeout = '5s';

create function private.in_demo() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles p join public.brokerages b on b.id = p.brokerage_id
                  where p.id = auth.uid() and b.demo)
$$;
revoke all on function private.in_demo() from public, anon, authenticated;

-- SECURITY DEFINER so that it counts every row, not only those the person may read.
create function private.check_room() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  demo boolean;
  whose uuid;
  have bigint;
  room bigint;
begin
  if me is null then return new; end if;
  if char_length(to_jsonb(new)::text) > 20000 then
    raise exception 'too long' using errcode = '22001';
  end if;
  if tg_op = 'UPDATE' then return new; end if;
  demo := private.in_demo();
  whose := case tg_table_name
    when 'request_messages' then me
    when 'assets' then (select e.owner from public.entities e where e.id = (to_jsonb(new) ->> 'entity_id')::uuid)
    when 'desk_companies' then (to_jsonb(new) ->> 'brokerage_id')::uuid
    when 'desk_underwriters' then (to_jsonb(new) ->> 'brokerage_id')::uuid
    else (to_jsonb(new) ->> 'owner')::uuid end;
  -- One at a time for each list, so that two saves cannot both take the last place.
  perform pg_advisory_xact_lock(hashtext('room:' || tg_table_name || ':' || coalesce(whose::text, '')));
  case tg_table_name
    when 'enhancement_requests' then
      room := case when demo then 20 else 50 end;
      select count(*) into have from public.enhancement_requests r where r.owner = whose and r.created_at > now() - interval '1 day';
    when 'request_messages' then
      room := case when demo then 60 else 300 end;
      select count(*) into have from public.request_messages m where m.author = whose and m.created_at > now() - interval '1 day';
    when 'entities' then
      room := case when demo then 200 else 1000 end;
      select count(*) into have from public.entities e where e.owner = whose;
    when 'assets' then
      room := case when demo then 300 else 3000 end;
      select count(*) into have from public.assets a join public.entities e on e.id = a.entity_id where e.owner = whose;
    when 'entity_relationships' then
      room := case when demo then 500 else 5000 end;
      select count(*) into have from public.entity_relationships r where r.owner = whose;
    when 'desk_companies' then
      room := case when demo then 300 else 5000 end;
      select count(*) into have from public.desk_companies c where c.brokerage_id = whose;
    when 'desk_underwriters' then
      room := case when demo then 300 else 5000 end;
      select count(*) into have from public.desk_underwriters u where u.brokerage_id = whose;
  end case;
  if have >= room then raise exception 'no room for more' using errcode = '54000'; end if;
  return new;
end $$;
revoke all on function private.check_room() from public, anon, authenticated;

create trigger check_room before insert or update on public.enhancement_requests for each row execute function private.check_room();
create trigger check_room before insert or update on public.request_messages for each row execute function private.check_room();
create trigger check_room before insert or update on public.entities for each row execute function private.check_room();
create trigger check_room before insert or update on public.assets for each row execute function private.check_room();
create trigger check_room before insert or update on public.entity_relationships for each row execute function private.check_room();
create trigger check_room before insert or update on public.desk_companies for each row execute function private.check_room();
create trigger check_room before insert or update on public.desk_underwriters for each row execute function private.check_room();

-- Many uploads at one instant can pass 50 by as many as run together; the day's count bounds the rest.
create function private.may_send_file(p_path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and not private.in_demo()
     and (select count(*) from storage.objects o where o.bucket_id = 'request-files'
           and (storage.foldername(o.name))[1] = (storage.foldername(p_path))[1]) < 50
     and (select count(*) from storage.objects o where o.bucket_id = 'request-files'
           and o.owner_id = auth.uid()::text and o.created_at > now() - interval '1 day') < 100
$$;
revoke all on function private.may_send_file(text) from public, anon;
grant execute on function private.may_send_file(text) to authenticated;
create policy "request_files_room" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'request-files'
    or (storage.allow_only_operation('object.upload') and private.may_send_file(objects.name)));

alter table public.request_messages add constraint request_messages_file_path_plain
  check (file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*$');
alter table public.request_messages add constraint request_messages_file_name_plain
  check (file_name !~ '[[:cntrl:]/\\]');

commit;

-- ── Read back after applying ───────────────────────────────────────────────────────────
--   select tgrelid::regclass from pg_trigger where tgname = 'check_room';                -- 7
--   select policyname from pg_policies where policyname = 'request_files_room';          -- 1
--   select conname from pg_constraint where conname like 'request_messages_file_%_plain'; -- 2
--   the two Supabase Defaults queries in 20261029231313's footer;                         -- no rows
--   get_advisors (security): nothing new.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop trigger check_room on each of the seven tables; drop policy "request_files_room" on storage.objects;
--   alter table public.request_messages drop constraint request_messages_file_path_plain, drop constraint request_messages_file_name_plain;
--   drop function private.check_room(), private.may_send_file(text), private.in_demo();
