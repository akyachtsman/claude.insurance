-- A broker may only make a client of a login their own brokerage added. APPLIED
-- 2026-12-29 (UTC) as version 20261229220418, with the owner's approval, once `client-invite` wrote
-- `added_by` live (#390). Read back afterwards: the text and grants are this file's. Tried live and
-- undone: a login nobody added, and one another brokerage added, are refused; one of ours is not.
--
-- Why: add_client gave the calling broker's brokerage any login that had no profile yet, one
-- that somebody else had made included. The person would then be that brokerage's client.
--
-- `client-invite` writes who added a login into `app_metadata.added_by`, which only the
-- server can write. A login without a profile becomes a client only when that person works at
-- the same brokerage. Anything else answers null, as an address in use already does.
--
-- So a person who has a login only to view a relative's records is added as a client by the
-- owner, by hand. One function replaced; no row, grant or policy changes. No DROP or DELETE.

begin;
set local lock_timeout = '5s';

create or replace function public.add_client(p_broker uuid, p_email text, p_name text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  ours uuid;
  login uuid;
  added_by text;
  full_name constant text := btrim(p_name);
begin
  select p.brokerage_id into ours
  from public.profiles p join public.brokerages b on b.id = p.brokerage_id
  where p.id = p_broker and p.role = 'broker' and not b.demo;
  if ours is null then raise exception 'not a broker who may add clients' using errcode = '42501'; end if;
  if full_name is null or char_length(full_name) not between 1 and 120 then
    raise exception 'a client needs a name' using errcode = '22023';
  end if;
  select u.id, u.raw_app_meta_data ->> 'added_by' into login, added_by
  from auth.users u where lower(u.email) = lower(btrim(p_email));
  if login is null then raise exception 'no login for this address' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles s
                 where s.id::text = added_by and s.brokerage_id = ours and s.role = 'broker') then
    return null;
  end if;

  insert into public.profiles (id, full_name, role, brokerage_id) values (login, full_name, 'client', ours)
  on conflict (id) do nothing;
  if not found then return null; end if;
  insert into public.entities (owner, kind, name)
  select login, 'personal', full_name
  where not exists (select 1 from public.entities e where e.owner = login and e.kind = 'personal');
  return jsonb_build_object('id', login);
end
$$;

commit;

-- Checks: supabase/proposed/tests/desk_records.sql and add_client_own_logins.sql.
-- Inverse: the function as 20261229023915_desk_records.sql has it.
