-- Broker desk access: let a brokerage's staff read their own clients' records,
-- and stop every other staff account from reading any.
--
-- APPLIED 2026-12-25 on the owner's explicit approval, as version 20261225184155.
-- Every statement as below; part of this header and the footer were left out of the
-- call. Probed live as client, broker, underwriter, an account with no profile and
-- anon, and rolled back: every result as the footer lists, get_advisors unchanged.
--
-- `er_broker_update` was replaced the same day by 20261225184249_request_conversations.
--
-- Access goes by BROKERAGE, never by role alone. The public repository and
-- .main/TESTING.md publish a working broker login, so a rule that says "any
-- broker may read" says "anyone may read".
--
-- What it does:
--   1. public.brokerages, and profiles.brokerage_id: which brokerage a client
--      belongs to and which one a staff member works for. Only the owner sets
--      them (SQL editor); no signed-in account can write either.
--   2. private.broker_for(client) / private.underwriter_for(client): may the
--      signed-in person act for this client? The one place that is decided.
--   3. A broker may READ the entities and assets of their brokerage's clients.
--      Names come through public.desk_clients (id and name, nothing else of the
--      profile; an underwriter gets only the clients whose request was sent to
--      them), and policies through public.desk_policies, which leaves out the
--      mortgagee and loan number (policies.interests) and shows only the last
--      four characters of the policy number.
--   4. Requests, which any broker or underwriter could read and change by role
--      alone, narrow to the brokerage. A request that has been decided can no
--      longer be moved, and an underwriter sees one only once it is sent on.
--   5. The three published demo accounts go into a demo brokerage of their own.
--
-- What it does not do: give staff any write on a client's records.
--
-- No DROP anywhere: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

-- ── 1. Brokerages ────────────────────────────────────────────────────────────
create table public.brokerages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);
revoke all on public.brokerages from anon, authenticated, service_role;
grant select on public.brokerages to authenticated;
alter table public.brokerages enable row level security;

-- `on delete restrict`: removing a brokerage must not quietly orphan its people.
alter table public.profiles add column brokerage_id uuid references public.brokerages(id) on delete restrict;
create index profiles_brokerage_idx on public.profiles (brokerage_id);
comment on column public.profiles.brokerage_id is
  'The brokerage a client belongs to, or a broker or underwriter works for. Set by the owner only: authenticated holds UPDATE on the two reminder columns and no INSERT.';

create policy "brokerages select own" on public.brokerages for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.brokerage_id = brokerages.id));

-- ── 2. Who may act for whom ──────────────────────────────────────────────────
-- `private` is not an exposed schema, so these are not callable over the API.
-- SECURITY DEFINER because they read two profiles rows the caller cannot.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create function private.staff_for(client uuid, wanted text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles staff
    join public.profiles c on c.brokerage_id = staff.brokerage_id
    where staff.id = auth.uid() and staff.role = wanted
      and c.id = client and c.role = 'client'
  )
$$;
create function private.broker_for(client uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select private.staff_for(client, 'broker') $$;
create function private.underwriter_for(client uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select private.staff_for(client, 'underwriter') $$;

revoke all on function private.staff_for(uuid, text) from public, anon, authenticated;
revoke all on function private.broker_for(uuid) from public, anon;
revoke all on function private.underwriter_for(uuid) from public, anon;
grant execute on function private.broker_for(uuid) to authenticated;
grant execute on function private.underwriter_for(uuid) to authenticated;

-- ── 3. What a broker may read ────────────────────────────────────────────────
-- public.profiles gets no staff policy: a row policy cannot hide a column, and
-- the row also holds the client's reminder settings and brokerage.
create function private.desk_client_rows() returns table (id uuid, full_name text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.full_name from public.profiles c
  where private.broker_for(c.id)
     or (private.underwriter_for(c.id) and exists (
       select 1 from public.enhancement_requests r
       where r.owner = c.id and r.status in ('underwriting', 'approved', 'declined')))
$$;
revoke all on function private.desk_client_rows() from public, anon;
grant execute on function private.desk_client_rows() to authenticated;

create view public.desk_clients with (security_invoker = true) as
  select * from private.desk_client_rows();
revoke all on public.desk_clients from anon, authenticated, service_role;
grant select on public.desk_clients to authenticated;

create policy "entities select broker" on public.entities for select to authenticated
  using (private.broker_for(owner));

create policy "assets select broker" on public.assets for select to authenticated
  using (exists (select 1 from public.entities e where e.id = assets.entity_id and private.broker_for(e.owner)));

-- public.policies gets NO staff policy: a row policy cannot hide a column, and
-- interests carries a loan number (.main/SECURITY.md, Secret columns).
create function private.desk_policy_rows()
returns table (
  id uuid, asset_id uuid, line text, form text, carrier text, number text, status text,
  effective_date date, renewal_date date, auto_renew boolean, named_insured text,
  premium_amount numeric, premium_period text, coverages jsonb, endorsements jsonb, deductibles jsonb
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.asset_id, p.line, p.form, p.carrier,
         case when char_length(p.number) > 4 then '…' || right(p.number, 4) end,
         p.status, p.effective_date, p.renewal_date, p.auto_renew, p.named_insured,
         p.premium_amount, p.premium_period, p.coverages, p.endorsements, p.deductibles
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where private.broker_for(e.owner)
$$;
revoke all on function private.desk_policy_rows() from public, anon;
grant execute on function private.desk_policy_rows() to authenticated;

create view public.desk_policies with (security_invoker = true) as
  select * from private.desk_policy_rows();
revoke all on public.desk_policies from anon, authenticated, service_role;
grant select on public.desk_policies to authenticated;

-- ── 4. Requests: by brokerage, and only while they are open ──────────────────
-- The test is repeated in every `with check` on purpose: policies OR their
-- `using` and `with check` clauses separately (.main/SECURITY.md).
alter policy "er_broker_select" on public.enhancement_requests
  using (private.broker_for(owner));
alter policy "er_underwriter_select" on public.enhancement_requests
  using (status in ('underwriting', 'approved', 'declined') and private.underwriter_for(owner));
alter policy "er_broker_update" on public.enhancement_requests
  using (status in ('requested', 'broker_review') and private.broker_for(owner))
  with check (status in ('broker_review', 'underwriting', 'declined') and private.broker_for(owner));
alter policy "er_underwriter_update" on public.enhancement_requests
  using (status = 'underwriting' and private.underwriter_for(owner))
  with check (status in ('approved', 'declined') and private.underwriter_for(owner));

-- ── 5. The demo brokerage ────────────────────────────────────────────────────
-- The published logins. Never put a real client in this brokerage.
with demo as (insert into public.brokerages (name) values ('Harborline demo') returning id)
update public.profiles p set brokerage_id = demo.id
from demo, auth.users u
where u.id = p.id and u.email in ('user@example.com', 'broker@example.com', 'underwriter@example.com');

commit;

-- ── The checks that were run ───────────────────────────────────────────────────────────
-- As `postgres`, inside begin; … rollback; with `set local role authenticated`
-- and request.jwt.claims set to each demo account in turn:
--   broker       public.policies 0 rows; public.desk_policies = the demo client's
--                policies, no `interests` column; assets = the demo client's
--   broker and underwriter  public.profiles = their own row only
--   underwriter  assets 0 rows; requests only at underwriting, approved, declined;
--                public.desk_clients only the clients of those requests
--   client       own rows unchanged; public.desk_policies and desk_clients 0 rows
-- Then get_advisors (security): no new WARN.
-- Every client and staff account created later needs brokerage_id set with its
-- profiles row (.main/SECURITY.md, Invite runbook). A profile with none sees and
-- shows nothing to staff.
