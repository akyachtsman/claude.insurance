-- Clients, assets and policies added from the Broker desk. APPLIED 2026-12-29 (UTC) as
-- version 20261229023915, with the owner's approval; this header, begin, commit and the
-- footer were left out of the call. Read back afterwards: the thirteen functions' text is
-- this file's, and the grants are as written. Probed live and rolled back: the demo broker
-- can add, change and see nothing here; a broker of a private brokerage can add and correct
-- for their own client, and not for the demo's. The advisors add no warning.
--
-- What it does:
--   1. public.brokerages.demo: marks the brokerage whose broker login is published.
--      Everything below but save_policy_cover refuses it, so a visitor cannot invite people, or put text in
--      the demo client's account that nobody can take out.
--   2. add_client: turns a login into a client of one brokerage, with their own "Me"
--      entity. Only the server may call it: the `client-invite` function, after it has
--      asked may_add_clients as the broker.
--   3. public.desk_client_logins: for a broker, the sign-in address of their own clients
--      and whether each was invited and has signed in. Nobody else reads a row.
--      rename_client: that broker corrects a client's name, which no screen could.
--   4. add_client_record: a broker adds an asset, a policy, or both to one of their own
--      clients, and the entity that owns it when it is new, in one step or not at all.
--   5. change_policy: a broker corrects what a policy says about itself. Each change
--      names the value it replaces; if that is no longer what is on file, nothing is saved.
--   6. save_policy_cover: save_policy_record for the Record cover page, where the dates and
--      the premium also name the value they replace, since a correction can now change them.
--
-- It is the first way for staff to create a record of a client's, and it reaches only
-- clients of the broker's own brokerage. Clients gain and lose nothing: they still cannot
-- write a policy. `interests` (the loan number) and `documents` stay empty on a new policy.
-- A policy is never deleted here. Adding and changing one is written to coverage_log, with
-- no more than the last four characters of its number.
--
-- No DROP or DELETE anywhere.

begin;

-- ── 1. The demo brokerage ────────────────────────────────────────────────────
alter table public.brokerages add column if not exists demo boolean not null default false;
comment on column public.brokerages.demo is 'Its staff logins are published: it may not invite anyone or add records.';
update public.brokerages set demo = true where name = 'Harborline demo';

-- The brokerage the signed-in broker may add records to, or null.
create function private.adding_brokerage() returns uuid
language sql stable security definer set search_path = ''
as $$
  select b.id from public.brokerages b
  where b.id = private.desk_brokerage() and not b.demo and public.second_step_done()
$$;
revoke all on function private.adding_brokerage() from public, anon;
grant execute on function private.adding_brokerage() to authenticated;

create function public.may_add_clients() returns boolean
language sql stable security invoker set search_path = ''
as $$ select private.adding_brokerage() is not null $$;
revoke all on function public.may_add_clients() from public, anon;
grant execute on function public.may_add_clients() to authenticated;

-- ── 2. A new client ──────────────────────────────────────────────────────────
-- The login is made first, by the Auth server: this never writes auth.users. Null when
-- the address already belongs to a client or to staff.
create function public.add_client(p_broker uuid, p_email text, p_name text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  ours uuid;
  login uuid;
  full_name constant text := btrim(p_name);
begin
  select p.brokerage_id into ours
  from public.profiles p join public.brokerages b on b.id = p.brokerage_id
  where p.id = p_broker and p.role = 'broker' and not b.demo;
  if ours is null then raise exception 'not a broker who may add clients' using errcode = '42501'; end if;
  if full_name is null or char_length(full_name) not between 1 and 120 then
    raise exception 'a client needs a name' using errcode = '22023';
  end if;
  select u.id into login from auth.users u where lower(u.email) = lower(btrim(p_email));
  if login is null then raise exception 'no login for this address' using errcode = '22023'; end if;

  insert into public.profiles (id, full_name, role, brokerage_id) values (login, full_name, 'client', ours)
  on conflict (id) do nothing;
  if not found then return null; end if;
  insert into public.entities (owner, kind, name)
  select login, 'personal', full_name
  where not exists (select 1 from public.entities e where e.owner = login and e.kind = 'personal');
  return jsonb_build_object('id', login);
end
$$;
revoke all on function public.add_client(uuid, text, text) from public, anon, authenticated;
grant execute on function public.add_client(uuid, text, text) to service_role;

-- ── 3. Has the client signed in yet ──────────────────────────────────────────
create function private.desk_client_logins() returns table (id uuid, email text, invited_at timestamptz, joined boolean)
language sql stable security definer set search_path = ''
as $$
  select u.id, u.email::text, u.invited_at, u.last_sign_in_at is not null
  from auth.users u where private.adding_brokerage() is not null and private.broker_for(u.id)
$$;
revoke all on function private.desk_client_logins() from public, anon;
grant execute on function private.desk_client_logins() to authenticated;
create view public.desk_client_logins with (security_invoker = true) as
  select * from private.desk_client_logins();
revoke all on public.desk_client_logins from anon, authenticated, service_role;
grant select on public.desk_client_logins to authenticated;

-- "Me" follows only while it still has the name it was given.
create function private.rename_client(p_client uuid, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  new_name constant text := btrim(p_name);
  old_name text;
begin
  if private.adding_brokerage() is null or not private.broker_for(p_client) then
    raise exception 'not a client this login may rename' using errcode = '42501';
  end if;
  if new_name is null or char_length(new_name) not between 1 and 120 then
    raise exception 'a client needs a name' using errcode = '22023';
  end if;
  select p.full_name into old_name from public.profiles p where p.id = p_client for update;
  update public.profiles set full_name = new_name where id = p_client;
  update public.entities set name = new_name where owner = p_client and kind = 'personal' and name = old_name;
end
$$;
create function public.rename_client(p_client uuid, p_name text) returns void
language sql security invoker set search_path = ''
as $$ select private.rename_client(p_client, p_name) $$;
revoke all on function private.rename_client(uuid, text) from public, anon;
revoke all on function public.rename_client(uuid, text) from public, anon;
grant execute on function private.rename_client(uuid, text) to authenticated;
grant execute on function public.rename_client(uuid, text) to authenticated;

-- ── 4. A new asset or policy ─────────────────────────────────────────────────
-- What is wrong with a policy as it stands, or null.
create function private.policy_problem(p public.policies) returns text
language sql immutable set search_path = ''
as $$
  select case
    when coalesce(btrim(p.line), '') = '' or char_length(p.line) > 80 then 'the kind of policy is missing or too long'
    when coalesce(btrim(p.carrier), '') = '' or char_length(p.carrier) > 120 then 'the insurer is missing or too long'
    when char_length(p.form) > 80 or char_length(p.number) > 40 or char_length(p.named_insured) > 200 then 'a field is too long'
    when p.renewal_date <= p.effective_date then 'the renewal date must be after the start date'
    when not (p.premium_amount >= 0 and p.premium_amount < 100000000) then 'the premium is out of range'
  end
$$;
revoke all on function private.policy_problem(public.policies) from public, anon, authenticated;

-- `p_id` becomes the id of the policy, or of the asset when there is no policy, so that
-- sending the same form twice adds it once.
--   p_entity  { "id" }  or { "kind", "name", "subtype" }
--   p_asset   { "id" }  or { "type", "name", "meta", "value", "attrs" }
--   p_policy  null, or { "line", "form", "carrier", "number", "named_insured",
--             "effective_date", "renewal_date", "auto_renew", "premium_amount", "premium_period" }
create function private.add_client_record(p_client uuid, p_id uuid, p_entity jsonb, p_asset jsonb, p_policy jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  ours constant uuid := private.adding_brokerage();
  entity uuid;
  asset uuid;
  a public.assets;
  p public.policies;
  me public.profiles;
begin
  if ours is null or p_id is null or not private.broker_for(p_client) then
    raise exception 'not a client this login may add to' using errcode = '42501';
  end if;
  if p_policy is null and p_asset ? 'id' then raise exception 'nothing to add' using errcode = '22023'; end if;

  if p_asset ? 'id' then
    select x.id, x.entity_id into asset, entity
    from public.assets x join public.entities e on e.id = x.entity_id
    where x.id = (p_asset ->> 'id')::uuid and e.owner = p_client;
    if asset is null then raise exception 'not an asset of this client' using errcode = '42501'; end if;
  else
    if p_entity ? 'id' then
      select e.id into entity from public.entities e where e.id = (p_entity ->> 'id')::uuid and e.owner = p_client;
      if entity is null then raise exception 'not an entity of this client' using errcode = '42501'; end if;
    else
      if coalesce(p_entity ->> 'kind', '') not in ('business', 'trust', 'person')
        or char_length(btrim(coalesce(p_entity ->> 'name', ''))) not between 1 and 120
        or char_length(p_entity ->> 'subtype') > 80 then
        raise exception 'the owner needs a kind and a name' using errcode = '22023';
      end if;
      insert into public.entities (owner, kind, name, subtype)
      values (p_client, p_entity ->> 'kind', btrim(p_entity ->> 'name'), nullif(btrim(p_entity ->> 'subtype'), ''))
      returning id into entity;
    end if;
    a.value := (p_asset ->> 'value')::numeric;
    if coalesce(p_asset ->> 'type', '') !~ '^[a-z][a-z-]{1,39}$'
      or char_length(btrim(coalesce(p_asset ->> 'name', ''))) not between 1 and 120
      or char_length(p_asset ->> 'meta') > 200
      or not coalesce(a.value >= 0 and a.value < 1e12, true)
      or jsonb_typeof(coalesce(p_asset -> 'attrs', '{}')) <> 'object' or char_length(p_asset ->> 'attrs') > 4000 then
      raise exception 'the asset needs a kind and a name' using errcode = '22023';
    end if;
    insert into public.assets (id, entity_id, type, name, meta, value, attrs)
    values (case when p_policy is null then p_id else gen_random_uuid() end, entity, p_asset ->> 'type',
      btrim(p_asset ->> 'name'), coalesce(btrim(p_asset ->> 'meta'), ''), a.value, coalesce(p_asset -> 'attrs', '{}'))
    returning id into asset;
  end if;

  if p_policy is not null then
    insert into public.policies (id, asset_id, status, line, form, carrier, number, named_insured,
      effective_date, renewal_date, auto_renew, premium_amount, premium_period)
    values (p_id, asset, 'active', btrim(p_policy ->> 'line'), nullif(btrim(p_policy ->> 'form'), ''),
      btrim(p_policy ->> 'carrier'), nullif(btrim(p_policy ->> 'number'), ''), nullif(btrim(p_policy ->> 'named_insured'), ''),
      (p_policy ->> 'effective_date')::date, (p_policy ->> 'renewal_date')::date, coalesce((p_policy ->> 'auto_renew')::boolean, false),
      (p_policy ->> 'premium_amount')::numeric, p_policy ->> 'premium_period')
    returning * into p;
    if private.policy_problem(p) is not null then raise exception '%', private.policy_problem(p) using errcode = '22023'; end if;
    select * into me from public.profiles where id = auth.uid();
    insert into public.coverage_log (brokerage_id, staff_id, staff_name, policy_id, key, became)
    values (ours, me.id, coalesce(me.full_name, ''), p.id, 'policy.added',
      jsonb_build_object('line', p.line, 'carrier', p.carrier, 'number', right(p.number, 4)));
  end if;
  return jsonb_build_object('entity', entity, 'asset', asset, 'policy', p.id);
end
$$;

-- ── 5. Correcting a policy ───────────────────────────────────────────────────
-- p_changes: { "carrier": { "was": "Old", "now": "New" }, … }. `was` for the number is
-- what the desk shows of it, and `seen` is the log's last change of that number (null:
-- none), since two numbers can end alike. False: somebody has changed one of these since.
create function private.change_policy(p_policy uuid, p_changes jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  ours constant uuid := private.adding_brokerage();
  may_change constant text[] := array['line', 'form', 'carrier', 'number', 'status', 'named_insured',
    'effective_date', 'renewal_date', 'auto_renew', 'premium_amount', 'premium_period'];
  old public.policies;
  p public.policies;
  shown jsonb;
  me public.profiles;
begin
  if ours is null then raise exception 'not a login that may change policies' using errcode = '42501'; end if;
  select x.* into old
  from public.policies x
  join public.assets a on a.id = x.asset_id
  join public.entities e on e.id = a.entity_id
  where x.id = p_policy and private.broker_for(e.owner)
  for update of x;
  if not found then raise exception 'not a policy of this brokerage' using errcode = '42501'; end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k where k <> all (may_change)) then
    raise exception 'not a field that can be changed here' using errcode = '22023';
  end if;

  shown := to_jsonb(old) || jsonb_build_object('number', case when char_length(old.number) > 4 then '…' || right(old.number, 4) end);
  if exists (select 1 from jsonb_each(p_changes) c where shown -> c.key is distinct from c.value -> 'was') then return false; end if;
  if p_changes ? 'number' and (select max(l.id) from public.coverage_log l where l.policy_id = p_policy and l.brokerage_id = ours and l.key = 'policy.number')
    is distinct from (p_changes #>> '{number,seen}')::bigint then return false; end if;

  p := jsonb_populate_record(old, coalesce((select jsonb_object_agg(c.key,
    case when jsonb_typeof(c.value -> 'now') = 'string' then coalesce(to_jsonb(nullif(btrim(c.value ->> 'now'), '')), 'null') else c.value -> 'now' end)
    from jsonb_each(p_changes) c), '{}'));
  if private.policy_problem(p) is not null then raise exception '%', private.policy_problem(p) using errcode = '22023'; end if;
  if p_changes ? 'status' and coalesce(p.status, '') not in ('active', 'cancelled', 'non-renewed', 'expired') then
    raise exception 'not a status' using errcode = '22023';
  end if;
  update public.policies x set line = p.line, form = p.form, carrier = p.carrier, number = p.number, status = p.status,
    named_insured = p.named_insured, effective_date = p.effective_date, renewal_date = p.renewal_date,
    auto_renew = coalesce(p.auto_renew, false), premium_amount = p.premium_amount, premium_period = p.premium_period
  where x.id = p_policy;

  select * into me from public.profiles where id = auth.uid();
  insert into public.coverage_log (brokerage_id, staff_id, staff_name, policy_id, key, was, became)
  select ours, me.id, coalesce(me.full_name, ''), p_policy, 'policy.' || c.key, c.value -> 'was',
    case when c.key = 'number' then to_jsonb('…' || right(p.number, 4)) else to_jsonb(p) -> c.key end
  from jsonb_each(p_changes) c;
  return true;
end
$$;

-- ── 6. Record cover, beside corrections ──────────────────────────────────────
-- p_facts: { "premium_amount": { "was": 2100, "now": 2400 }, … }, only what changed, and
-- `line` and `carrier` with their "was" alone: the covers typed in belong to that policy.
-- Null: the covers or one of these have changed since. save_policy_record does the rest.
create function private.save_policy_cover(p_policy uuid, p_seen timestamptz, p_terms jsonb, p_facts jsonb) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  on_file jsonb;
begin
  if exists (select 1 from jsonb_object_keys(p_facts) k where k <> all (array['effective_date', 'renewal_date', 'premium_amount', 'premium_period', 'line', 'carrier'])
    or (k in ('line', 'carrier') and p_facts -> k ? 'now')) then
    raise exception 'not a field that can be changed here' using errcode = '22023';
  end if;
  select to_jsonb(p) into on_file
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where p.id = p_policy and private.broker_for(e.owner)
  for update of p;
  if not found then raise exception 'not a policy of this brokerage' using errcode = '42501'; end if;
  if exists (select 1 from jsonb_each(p_facts) c where on_file -> c.key is distinct from c.value -> 'was') then return null; end if;
  return private.save_policy_record(p_policy, p_seen, p_terms, (p_facts #>> '{effective_date,now}')::date, (p_facts #>> '{renewal_date,now}')::date,
    (p_facts #>> '{premium_amount,now}')::numeric, p_facts #>> '{premium_period,now}');
end
$$;

-- What the app calls. `private` is not an exposed schema; these only pass through.
create function public.save_policy_cover(p_policy uuid, p_seen timestamptz, p_terms jsonb, p_facts jsonb) returns timestamptz
language sql security invoker set search_path = ''
as $$ select private.save_policy_cover(p_policy, p_seen, p_terms, p_facts) $$;
create function public.add_client_record(p_client uuid, p_id uuid, p_entity jsonb, p_asset jsonb, p_policy jsonb) returns jsonb
language sql security invoker set search_path = ''
as $$ select private.add_client_record(p_client, p_id, p_entity, p_asset, p_policy) $$;
create function public.change_policy(p_policy uuid, p_changes jsonb) returns boolean
language sql security invoker set search_path = ''
as $$ select private.change_policy(p_policy, p_changes) $$;

revoke all on function private.add_client_record(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function private.change_policy(uuid, jsonb) from public, anon;
revoke all on function public.add_client_record(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.change_policy(uuid, jsonb) from public, anon;
revoke all on function private.save_policy_cover(uuid, timestamptz, jsonb, jsonb) from public, anon;
revoke all on function public.save_policy_cover(uuid, timestamptz, jsonb, jsonb) from public, anon;
grant execute on function private.save_policy_cover(uuid, timestamptz, jsonb, jsonb) to authenticated;
grant execute on function public.save_policy_cover(uuid, timestamptz, jsonb, jsonb) to authenticated;
grant execute on function private.add_client_record(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function private.change_policy(uuid, jsonb) to authenticated;
grant execute on function public.add_client_record(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.change_policy(uuid, jsonb) to authenticated;

commit;

-- ── Checks ───────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/desk_records.sql, on a local copy of the schema.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop function public.save_policy_cover(uuid, timestamptz, jsonb, jsonb), private.save_policy_cover(uuid, timestamptz, jsonb, jsonb),
--     public.change_policy(uuid, jsonb), public.add_client_record(uuid, uuid, jsonb, jsonb, jsonb),
--     private.change_policy(uuid, jsonb), private.add_client_record(uuid, uuid, jsonb, jsonb, jsonb),
--     private.policy_problem(public.policies), public.add_client(uuid, text, text), public.may_add_clients(),
--     public.rename_client(uuid, text), private.rename_client(uuid, text),
--     private.adding_brokerage();
--   drop view public.desk_client_logins; drop function private.desk_client_logins();
--   leave brokerages.demo: the leads inbox reads it too. Records already added stay.
