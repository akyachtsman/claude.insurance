-- What each policy covers, recorded by the client's broker, and which rows of the
-- coverage list clients see.
--
-- APPLIED 2026-12-26 on the owner's explicit approval, as version 20261226222340. Every
-- statement as below; this header, the footer and most comments were left out of the
-- call. The five function bodies match this file by hash. Probed live and rolled back:
-- the broker saves both, a stale save changes nothing and a seven-digit value is refused;
-- the client and underwriter logins and anon cannot save; no one writes the columns
-- directly; the log shows only to the broker. get_advisors unchanged.
--
-- What it does:
--   1. public.policies gains `terms` and `terms_checked_at`. `terms` holds one entry
--      for each parameter in content/coverage-parameters.json a broker has recorded:
--        {"home.dwelling": {"has": true, "value": "$700,000"},
--         "home.flood":    {"has": false, "value": ""}}
--      A key that is not there was never recorded, which is not "not covered".
--      A client already reads their own policies and still cannot write them.
--   2. public.desk_policies passes both columns on. It still leaves out the
--      mortgagee and the loan number.
--   3. public.coverage_checklists: for each brokerage and state, the rows a broker
--      has turned on or off, against the list's own starting state:
--        {"auto.towing": false}
--      Everyone in the brokerage reads it, so that a client's page can follow it.
--   4. public.coverage_log: who changed which value or tick, when, from what to what.
--      Only that brokerage's brokers read it, and nobody can write it directly. It
--      keeps a deleted policy's lines on purpose: they hold no name and no contact.
--   5. Two functions, the only way to write any of this, each for a broker of that
--      brokerage: save_policy_terms and save_coverage_checklist. Each returns the
--      new stamp, or null when someone else has saved since `seen` was read.
--
-- It is the first way for staff to write to a client's policy, and it reaches these
-- two columns only.
--
-- The demo broker login is published, so anyone can write the demo client's values
-- and the demo brokerage's checklist, as they already can its underwriter list.
--
-- No DROP anywhere: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

-- ── 1. The values on a policy ────────────────────────────────────────────────
-- Seven digits in a row is an account or loan number: the app writes amounts with
-- commas, and `interests` is where the lender's number stays hidden from staff.
alter table public.policies
  add column terms jsonb not null default '{}'
  constraint policies_terms_check check (
    jsonb_typeof(terms) = 'object'
    and char_length(terms::text) <= 20000
    and not jsonb_path_exists(terms, '$.keyvalue() ? (!(@.key like_regex "^[a-z]+\\.[a-z0-9_]{1,40}$"))')
    and not jsonb_path_exists(terms, 'strict $.* ? (@.type() != "object")')
    and not jsonb_path_exists(terms, '$.* ? (!(@.has.type() == "boolean") || !(@.value.type() == "string") || !(@.value like_regex "^.{0,120}$") || @.value like_regex "[0-9]{7}")')
    and not jsonb_path_exists(terms, '$.*.keyvalue() ? (@.key != "has" && @.key != "value")')
  ),
  add column terms_checked_at timestamptz;
comment on column public.policies.terms is
  'What a broker recorded for each coverage parameter. Written only by save_policy_terms.';

-- ── 2. The staff view ────────────────────────────────────────────────────────
create function private.desk_policy_terms() returns table (id uuid, terms jsonb, terms_checked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.terms, p.terms_checked_at
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where private.broker_for(e.owner)
$$;
revoke all on function private.desk_policy_terms() from public, anon;
grant execute on function private.desk_policy_terms() to authenticated;

create or replace view public.desk_policies with (security_invoker = true) as
  select r.*, t.terms, t.terms_checked_at
  from private.desk_policy_rows() r join private.desk_policy_terms() t on t.id = r.id;

-- ── 3. The checklist ─────────────────────────────────────────────────────────
create table public.coverage_checklists (
  brokerage_id uuid not null references public.brokerages(id) on delete cascade,
  state text not null check (state ~ '^[A-Z]{2}$'),
  choices jsonb not null default '{}' check (
    jsonb_typeof(choices) = 'object'
    and char_length(choices::text) <= 20000
    and not jsonb_path_exists(choices, '$.keyvalue() ? (!(@.key like_regex "^[a-z]+\\.[a-z0-9_]{1,40}$"))')
    and not jsonb_path_exists(choices, 'strict $.* ? (@.type() != "boolean")')
  ),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (brokerage_id, state)
);
revoke all on public.coverage_checklists from anon, authenticated, service_role;
grant select on public.coverage_checklists to authenticated;
alter table public.coverage_checklists enable row level security;
create policy "coverage checklists own brokerage" on public.coverage_checklists for select to authenticated
  using (brokerage_id = (select p.brokerage_id from public.profiles p where p.id = (select auth.uid())));
create policy "second_step" on public.coverage_checklists as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 4. The record of changes ─────────────────────────────────────────────────
create table public.coverage_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  brokerage_id uuid not null references public.brokerages(id) on delete cascade,
  staff_id uuid,
  staff_name text not null,
  policy_id uuid,  -- a value on this policy, or
  state text,      -- a tick in the checklist of this state
  key text,        -- null: a policy was checked and nothing changed
  was jsonb,
  became jsonb,
  check ((policy_id is null) <> (state is null))
);
create index coverage_log_policy_idx on public.coverage_log (policy_id, at desc);
create index coverage_log_brokerage_idx on public.coverage_log (brokerage_id, at desc);
revoke all on public.coverage_log from anon, authenticated, service_role;
grant select on public.coverage_log to authenticated;
alter table public.coverage_log enable row level security;
create policy "coverage log own brokerage" on public.coverage_log for select to authenticated
  using (brokerage_id = (select private.desk_brokerage()));
create policy "second_step" on public.coverage_log as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 5. The only writes ───────────────────────────────────────────────────────
-- SECURITY DEFINER, because a broker holds no write on either table. broker_for
-- checks the brokerage, the role and the second sign-in step.
create function private.save_policy_terms(p_policy uuid, p_seen timestamptz, p_terms jsonb) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  stamp constant timestamptz := clock_timestamp();
  old_terms jsonb;
  old_stamp timestamptz;
  me public.profiles;
begin
  select p.terms, p.terms_checked_at into old_terms, old_stamp
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where p.id = p_policy and private.broker_for(e.owner)
  for update of p;
  if not found then
    raise exception 'not a policy of this brokerage' using errcode = '42501';
  end if;
  if old_stamp is distinct from p_seen then return null; end if;

  update public.policies set terms = p_terms, terms_checked_at = stamp where id = p_policy;

  select * into me from public.profiles where id = auth.uid();
  insert into public.coverage_log (at, brokerage_id, staff_id, staff_name, policy_id, key, was, became)
  select stamp, me.brokerage_id, me.id, coalesce(me.full_name, ''), p_policy, k, old_terms -> k, p_terms -> k
  from jsonb_object_keys(old_terms || p_terms) k
  where old_terms -> k is distinct from p_terms -> k;
  if not found then
    insert into public.coverage_log (at, brokerage_id, staff_id, staff_name, policy_id)
    values (stamp, me.brokerage_id, me.id, coalesce(me.full_name, ''), p_policy);
  end if;
  return stamp;
end
$$;

create function private.save_coverage_checklist(p_state text, p_seen timestamptz, p_choices jsonb) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  stamp constant timestamptz := clock_timestamp();
  mine constant uuid := private.desk_brokerage();
  old_choices jsonb;
  old_stamp timestamptz;
  me public.profiles;
begin
  if mine is null or not public.second_step_done() then
    raise exception 'only a broker changes this list' using errcode = '42501';
  end if;
  -- One save at a time for a brokerage: the first one has no row to lock.
  perform 1 from public.brokerages b where b.id = mine for update;
  select c.choices, c.updated_at into old_choices, old_stamp
  from public.coverage_checklists c where c.brokerage_id = mine and c.state = p_state;
  if old_stamp is distinct from p_seen then return null; end if;

  insert into public.coverage_checklists (brokerage_id, state, choices, updated_at)
  values (mine, p_state, p_choices, stamp)
  on conflict (brokerage_id, state) do update set choices = excluded.choices, updated_at = excluded.updated_at;

  old_choices := coalesce(old_choices, '{}');
  select * into me from public.profiles where id = auth.uid();
  insert into public.coverage_log (at, brokerage_id, staff_id, staff_name, state, key, was, became)
  select stamp, mine, me.id, coalesce(me.full_name, ''), p_state, k, old_choices -> k, p_choices -> k
  from jsonb_object_keys(old_choices || p_choices) k
  where old_choices -> k is distinct from p_choices -> k;
  return stamp;
end
$$;

-- What the app calls. `private` is not an exposed schema; these only pass through.
create function public.save_policy_terms(p_policy uuid, p_seen timestamptz, p_terms jsonb) returns timestamptz
language sql security invoker set search_path = ''
as $$ select private.save_policy_terms(p_policy, p_seen, p_terms) $$;
create function public.save_coverage_checklist(p_state text, p_seen timestamptz, p_choices jsonb) returns timestamptz
language sql security invoker set search_path = ''
as $$ select private.save_coverage_checklist(p_state, p_seen, p_choices) $$;

revoke all on function private.save_policy_terms(uuid, timestamptz, jsonb) from public, anon;
revoke all on function private.save_coverage_checklist(text, timestamptz, jsonb) from public, anon;
revoke all on function public.save_policy_terms(uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.save_coverage_checklist(text, timestamptz, jsonb) from public, anon;
grant execute on function private.save_policy_terms(uuid, timestamptz, jsonb) to authenticated;
grant execute on function private.save_coverage_checklist(text, timestamptz, jsonb) to authenticated;
grant execute on function public.save_policy_terms(uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.save_coverage_checklist(text, timestamptz, jsonb) to authenticated;

commit;

-- ── Checks ───────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/coverage_values.sql, on a local copy of the schema.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop the two public functions, then the two private ones;
--   drop view public.desk_policies and restore it from 20261225184155_broker_desk_access.sql;
--   drop function private.desk_policy_terms();
--   drop table public.coverage_log, public.coverage_checklists;
--   alter table public.policies drop column terms, drop column terms_checked_at;
