-- Shared access: a client lets another person read their records, and nothing more.
--
-- APPLIED 2026-12-27 as version 20261227201441, with the owner's approval. Read back
-- afterwards: the recorded text is this file's but for these lines, every other policy
-- is unchanged, both Supabase Defaults queries return no rows, and the security advisor
-- shows nothing new. Probed with the demo logins in a block that undid itself: named, a
-- person read the client's rows and changed nothing; ended, they read none.
--
-- No existing table, policy, function or grant changes. A client's records stay
-- readable by that client and their brokerage exactly as before; the person a
-- client names reads them only through the views below, which this file creates.
--
-- What it does:
--   1. public.access_grants: one row for each person a client has named, by the
--      address that person signs in with. The client adds a row and ends it. Nobody
--      edits or deletes one, so it is also the record of who could see what, when.
--   2. private.shares(): whose records may the signed-in person read? The one place
--      that is decided. The address must be the caller's own, confirmed one.
--   3. public.shared_*: what that person reads. Each is a view over a function that
--      names its columns, so a column added to a table later is not shared until it
--      is added here. Left out on purpose:
--        - policies.interests (the lender and loan number), as for staff;
--        - all but the last four characters of policies.number, as for staff;
--        - assets.attrs.uw (the answers given for underwriting);
--        - requests, their messages and files, messages from the broker, the
--          profile and its settings: no view reads them at all.
--   4. public.note_shared_open(): stamps when the person first and last opened the
--      records, for the client to see. The only thing a viewer can cause to change.
--
-- Two-step sign-in: a viewer with an authenticator of their own must have entered
-- the code, like everyone else. And where the CLIENT has turned two-step sign-in on,
-- the viewer's session must be at that level too, or the records would be only as
-- safe as the weaker of the two logins. shared_owners says so (`locked`).
--
-- The published demo login (.main/TESTING.md) may name only example.com addresses,
-- so nobody can file a real person's address under an account anyone can open.
--
-- No DROP anywhere: the Supabase connector hangs on it (supabase/proposed/README.md).

-- ── 1. Who a client has named ────────────────────────────────────────────────
create table public.access_grants (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 6 and 254
                             and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  relation text not null default 'other'
    check (relation in ('partner', 'family', 'accountant', 'attorney', 'adviser', 'other')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  first_opened_at timestamptz,
  last_opened_at timestamptz
);
comment on table public.access_grants is
  'People a client lets read their records. Matched to a login by its confirmed address. A row is added and ended, never edited or deleted.';
-- One open row for each person, and the lookup private.shares() makes.
create unique index access_grants_open_once on public.access_grants (owner, email) where ended_at is null;
create index access_grants_open_email on public.access_grants (email) where ended_at is null;

alter table public.access_grants enable row level security;
revoke all on public.access_grants from anon, authenticated, service_role;
grant select on public.access_grants to authenticated;
-- A column a policy cannot express is a column grant (.main/SECURITY.md): the
-- owner, the dates and the opened stamps are never the browser's to write.
grant insert (email, name, relation) on public.access_grants to authenticated;
grant update (ended_at) on public.access_grants to authenticated;

-- The caller's own sign-in address, once they have confirmed it. Read as the owner
-- because `authenticated` cannot read auth.users; it answers only about the caller.
create function private.my_address() returns text
language sql stable security definer set search_path = ''
as $$ select lower(u.email) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null $$;
revoke all on function private.my_address() from public, anon, authenticated;

-- Runs before every insert, whatever the browser sent.
create function private.check_new_grant() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  mine constant text := private.my_address();
  open_rows int;
  all_rows int;
begin
  if me is null or mine is null then
    raise exception 'sign in to share your records' using errcode = '42501';
  end if;
  -- One at a time for a person, so two tabs cannot both pass the count. No row: not a client.
  perform 1 from public.profiles p where p.id = me and p.role = 'client' for update;
  if not found then
    raise exception 'only a client shares their records' using errcode = '42501';
  end if;

  new.owner := me;
  new.email := lower(btrim(new.email));
  new.name := btrim(new.name);
  new.created_at := now();
  new.ended_at := null;
  new.first_opened_at := null;
  new.last_opened_at := null;

  if new.email = mine then
    raise exception 'that is your own sign-in address' using errcode = '23514';
  end if;
  if mine like '%@example.com' and new.email not like '%@example.com' then
    raise exception 'the demo account shares only with example.com addresses' using errcode = '23514';
  end if;
  select count(*) filter (where g.ended_at is null), count(*) into open_rows, all_rows
  from public.access_grants g where g.owner = me;
  if open_rows >= 10 or all_rows >= 200 then
    raise exception 'too many people' using errcode = '54000';
  end if;
  return new;
end $$;
revoke all on function private.check_new_grant() from public, anon, authenticated;
create trigger access_grants_check before insert on public.access_grants
  for each row execute function private.check_new_grant();

-- Ending is the only change a client makes, and the time is the database's.
create function private.stamp_grant_end() returns trigger
language plpgsql set search_path = ''
as $$ begin
  if new.ended_at is not null then new.ended_at := now(); end if;
  return new;
end $$;
revoke all on function private.stamp_grant_end() from public, anon, authenticated;
create trigger access_grants_end before update of ended_at on public.access_grants
  for each row execute function private.stamp_grant_end();

create policy "access grants select own" on public.access_grants for select to authenticated
  using (owner = (select auth.uid()));
-- The client's own brokerage sees who was named, to set up that person's sign-in.
create policy "access grants select broker" on public.access_grants for select to authenticated
  using (private.broker_for(owner));
create policy "access grants insert own" on public.access_grants for insert to authenticated
  with check (owner = (select auth.uid()) and ended_at is null);
-- One way only: an open row can be ended, an ended one matches no `using`.
create policy "access grants end own" on public.access_grants for update to authenticated
  using (owner = (select auth.uid()) and ended_at is null)
  with check (owner = (select auth.uid()) and ended_at is not null);
create policy "second_step" on public.access_grants as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 2. Whose records the signed-in person may read ───────────────────────────
-- `locked`: named, but the client uses two-step sign-in and this session has not
-- entered a code. Such a row is listed and reads nothing.
create function private.shares() returns table (owner uuid, since timestamptz, locked boolean)
language sql stable security definer set search_path = ''
as $$
  select g.owner, g.created_at,
         coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
           and exists (select 1 from auth.mfa_factors f where f.user_id = g.owner and f.status = 'verified')
  from public.access_grants g
  where g.ended_at is null
    and g.email = private.my_address()
    and public.second_step_done()
$$;
revoke all on function private.shares() from public, anon, authenticated;

create function private.viewable() returns setof uuid
language sql stable security definer set search_path = ''
as $$ select s.owner from private.shares() s where not s.locked $$;
revoke all on function private.viewable() from public, anon, authenticated;

-- ── 3. What that person reads ────────────────────────────────────────────────
create function private.shared_owner_rows()
returns table (owner uuid, owner_name text, since timestamptz, locked boolean)
language sql stable security definer set search_path = ''
as $$
  select s.owner, coalesce(p.full_name, ''), s.since, s.locked
  from private.shares() s left join public.profiles p on p.id = s.owner
$$;

create function private.shared_entity_rows()
returns table (id uuid, owner uuid, kind text, name text, label text, subtype text, meta text, industry text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.owner, e.kind, e.name, e.label, e.subtype, e.meta, e.industry, e.created_at
  from public.entities e
  where e.owner in (select private.viewable())
$$;

create function private.shared_relationship_rows()
returns table (id uuid, owner uuid, from_entity uuid, to_entity uuid, role text, stake text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.owner, r.from_entity, r.to_entity, r.role, r.stake, r.created_at
  from public.entity_relationships r
  where r.owner in (select private.viewable())
$$;

create function private.shared_asset_rows()
returns table (id uuid, owner uuid, entity_id uuid, type text, name text, meta text, value numeric,
               facts jsonb, attrs jsonb, held jsonb, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.id, e.owner, a.entity_id, a.type, a.name, a.meta, a.value, a.facts, a.attrs - 'uw', a.held, a.created_at
  from public.assets a
  join public.entities e on e.id = a.entity_id
  where e.owner in (select private.viewable())
$$;

-- No `interests`, and the last four characters of `number` (.main/SECURITY.md, Secret columns).
create function private.shared_policy_rows()
returns table (
  id uuid, owner uuid, asset_id uuid, line text, form text, carrier text, naic text, number text, status text,
  effective_date date, renewal_date date, auto_renew boolean, named_insured text, agent text, agent_contact text,
  payment_plan text, billing_status text, coverages jsonb, endorsements jsonb, deductibles jsonb, discounts jsonb,
  documents jsonb, details jsonb, claims text, created_at timestamptz, premium_amount numeric, premium_period text,
  terms jsonb, terms_checked_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select p.id, e.owner, p.asset_id, p.line, p.form, p.carrier, p.naic,
         case when char_length(p.number) > 4 then '…' || right(p.number, 4) end,
         p.status, p.effective_date, p.renewal_date, p.auto_renew, p.named_insured, p.agent, p.agent_contact,
         p.payment_plan, p.billing_status, p.coverages, p.endorsements, p.deductibles, p.discounts,
         p.documents, p.details, p.claims, p.created_at, p.premium_amount, p.premium_period,
         p.terms, p.terms_checked_at
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where e.owner in (select private.viewable())
$$;

-- Which coverage rows the client's brokerage shows its clients, so both see one list.
create function private.shared_checklist_rows()
returns table (owner uuid, state text, choices jsonb, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, c.state, c.choices, c.updated_at
  from public.profiles p
  join public.coverage_checklists c on c.brokerage_id = p.brokerage_id
  where p.id in (select private.viewable())
$$;

revoke all on function private.shared_owner_rows() from public, anon;
revoke all on function private.shared_entity_rows() from public, anon;
revoke all on function private.shared_relationship_rows() from public, anon;
revoke all on function private.shared_asset_rows() from public, anon;
revoke all on function private.shared_policy_rows() from public, anon;
revoke all on function private.shared_checklist_rows() from public, anon;
grant execute on function private.shared_owner_rows() to authenticated;
grant execute on function private.shared_entity_rows() to authenticated;
grant execute on function private.shared_relationship_rows() to authenticated;
grant execute on function private.shared_asset_rows() to authenticated;
grant execute on function private.shared_policy_rows() to authenticated;
grant execute on function private.shared_checklist_rows() to authenticated;

create view public.shared_owners with (security_invoker = true) as select * from private.shared_owner_rows();
create view public.shared_entities with (security_invoker = true) as select * from private.shared_entity_rows();
create view public.shared_relationships with (security_invoker = true) as select * from private.shared_relationship_rows();
create view public.shared_assets with (security_invoker = true) as select * from private.shared_asset_rows();
create view public.shared_policies with (security_invoker = true) as select * from private.shared_policy_rows();
create view public.shared_checklists with (security_invoker = true) as select * from private.shared_checklist_rows();
revoke all on public.shared_owners, public.shared_entities, public.shared_relationships,
              public.shared_assets, public.shared_policies, public.shared_checklists
  from anon, authenticated, service_role;
grant select on public.shared_owners, public.shared_entities, public.shared_relationships,
                public.shared_assets, public.shared_policies, public.shared_checklists
  to authenticated;

-- ── 4. When the records were opened ──────────────────────────────────────────
create function private.note_shared_open(p_owner uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.access_grants g
     set first_opened_at = coalesce(g.first_opened_at, now()), last_opened_at = now()
   where g.owner = p_owner and g.ended_at is null and g.email = private.my_address()
     and g.owner in (select private.viewable())
$$;
revoke all on function private.note_shared_open(uuid) from public, anon;
grant execute on function private.note_shared_open(uuid) to authenticated;

create function public.note_shared_open(p_owner uuid) returns void
language sql set search_path = ''
as $$ select private.note_shared_open(p_owner) $$;
revoke all on function public.note_shared_open(uuid) from public, anon;
grant execute on function public.note_shared_open(uuid) to authenticated;

-- ── Checks ──────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/shared_access.sql on a local copy of the schema: every
-- line "ok". After applying, on the live database:
--   select count(*) from pg_policies where tablename = 'access_grants';            -- 5
--   select relname from pg_class where relnamespace = 'public'::regnamespace
--     and relname like 'shared\_%' and relkind = 'v'
--     and not coalesce(reloptions, '{}') @> array['security_invoker=true'];       -- no rows
--   the two Supabase Defaults queries in 20261029231313's footer;                  -- no rows
--   get_advisors (security): nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   drop function public.note_shared_open(uuid); drop function private.note_shared_open(uuid);
--   drop view public.shared_owners, public.shared_entities, public.shared_relationships,
--             public.shared_assets, public.shared_policies, public.shared_checklists;
--   drop function private.shared_owner_rows(), private.shared_entity_rows(),
--     private.shared_relationship_rows(), private.shared_asset_rows(), private.shared_policy_rows(),
--     private.shared_checklist_rows(), private.viewable(), private.shares();
--   drop table public.access_grants;   -- the record of who was named goes with it
--   drop function private.check_new_grant(), private.stamp_grant_end(), private.my_address();
