-- The brokerage's own underwriter list, kept by its brokers in the Broker desk.
--
-- APPLIED 2026-12-25 on the owner's explicit approval, as version 20261225184704.
-- Every statement as below; part of this header and the footer were left out of the
-- call. Probed live as client, broker, underwriter, an account with no profile and
-- anon, and rolled back: only the broker reads or changes the list, never another
-- brokerage's. get_advisors unchanged. Builds on 20261225184155_broker_desk_access.
--
-- What it does:
--   1. public.desk_companies: insurers, managing general agents and wholesalers,
--      and whether the brokerage can submit to each ("in network").
--   2. public.desk_underwriters: the people who work there and what they write.
--   3. A broker may read, add, change and remove the entries of their OWN
--      brokerage. Clients, underwriter logins and other brokerages see nothing.
--
-- Contact details of real people: they live only here, never in the public
-- repository, whose content/markets.json is an invented sample.
--
-- The demo brokerage's list can be changed by anyone, because its broker login is
-- published. It must never hold a real person.
--
-- No DROP anywhere: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

-- The brokerage the signed-in BROKER works for; null for everyone else.
-- SECURITY DEFINER so that a rule on profiles can never change its answer.
create function private.desk_brokerage() returns uuid
language sql stable security definer set search_path = ''
as $$ select p.brokerage_id from public.profiles p where p.id = auth.uid() and p.role = 'broker' $$;
revoke all on function private.desk_brokerage() from public, anon;
grant execute on function private.desk_brokerage() to authenticated;

create table public.desk_companies (
  id uuid primary key default gen_random_uuid(),
  -- Taken from the login, never sent: no insert or update grant names it.
  brokerage_id uuid not null default private.desk_brokerage() references public.brokerages(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null default 'insurer' check (kind in ('insurer', 'mga', 'wholesaler')),
  market text not null default 'standard' check (market in ('standard', 'surplus')),
  network text not null default 'none' check (network in ('in', 'partner', 'none')),
  since text not null default '' check (char_length(since) <= 20),
  partner text not null default '' check (char_length(partner) <= 120),
  states text[] not null default '{}' check (cardinality(states) <= 60 and char_length(array_to_string(states, ',')) <= 200),
  strength text not null default '' check (char_length(strength) <= 20),
  updated_at timestamptz not null default now(),
  -- What an underwriter's reference below points at, so that nobody can be
  -- filed under another brokerage's company.
  unique (id, brokerage_id)
);
create unique index desk_companies_name_idx on public.desk_companies (brokerage_id, lower(btrim(name)));

create table public.desk_underwriters (
  id uuid primary key default gen_random_uuid(),
  brokerage_id uuid not null default private.desk_brokerage() references public.brokerages(id) on delete cascade,
  company_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  title text not null default '' check (char_length(title) <= 120),
  email text not null default '' check (char_length(email) <= 254 and email ~ '^([^[:space:]@<>"?&]+@[^[:space:]@<>"?&]+)?$'),
  phone text not null default '' check (char_length(phone) <= 40),
  about text not null default '' check (char_length(about) <= 1000),
  submit text not null default '' check (char_length(submit) <= 500),
  needs text[] not null default '{}' check (cardinality(needs) <= 20 and char_length(array_to_string(needs, ',')) <= 2000),
  writes text[] not null default '{}' check (cardinality(writes) between 1 and 20 and char_length(array_to_string(writes, ',')) <= 400),
  welcomes text[] not null default '{}' check (cardinality(welcomes) <= 30 and char_length(array_to_string(welcomes, ',')) <= 600),
  declines text[] not null default '{}' check (cardinality(declines) <= 30 and char_length(array_to_string(declines, ',')) <= 600),
  min_value numeric check (min_value >= 0),
  max_value numeric check (max_value >= min_value or min_value is null),
  days smallint check (days between 0 and 365),
  updated_at timestamptz not null default now(),
  -- No cascade: a company with people on the list cannot be removed under them.
  foreign key (company_id, brokerage_id) references public.desk_companies (id, brokerage_id)
);
create index desk_underwriters_company_idx on public.desk_underwriters (company_id, brokerage_id);
create index desk_underwriters_brokerage_idx on public.desk_underwriters (brokerage_id);

-- The app sends the `updated_at` it read with every change, so that two brokers
-- editing the same entry cannot silently undo each other.
create function private.stamp_updated_at() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
revoke all on function private.stamp_updated_at() from public, anon, authenticated;
create trigger desk_companies_stamp before update on public.desk_companies
  for each row execute function private.stamp_updated_at();
create trigger desk_underwriters_stamp before update on public.desk_underwriters
  for each row execute function private.stamp_updated_at();

-- ── Who may do what ──────────────────────────────────────────────────────────
revoke all on public.desk_companies, public.desk_underwriters from anon, authenticated, service_role;
grant select, delete on public.desk_companies, public.desk_underwriters to authenticated;
grant insert (name, kind, market, network, since, partner, states, strength),
      update (name, kind, market, network, since, partner, states, strength)
  on public.desk_companies to authenticated;
grant insert (company_id, name, title, email, phone, about, submit, needs, writes, welcomes, declines, min_value, max_value, days),
      update (company_id, name, title, email, phone, about, submit, needs, writes, welcomes, declines, min_value, max_value, days)
  on public.desk_underwriters to authenticated;

alter table public.desk_companies enable row level security;
alter table public.desk_underwriters enable row level security;
create policy "desk companies own brokerage" on public.desk_companies for all to authenticated
  using (brokerage_id = (select private.desk_brokerage()))
  with check (brokerage_id = (select private.desk_brokerage()));
create policy "desk underwriters own brokerage" on public.desk_underwriters for all to authenticated
  using (brokerage_id = (select private.desk_brokerage()))
  with check (brokerage_id = (select private.desk_brokerage()));

commit;

-- ── The checks that were run ───────────────────────────────────────────────────────────
-- As `postgres`, inside begin; … rollback; with `set local role authenticated`
-- and request.jwt.claims set to each demo account in turn:
--   broker                  adds a company and an underwriter, changes and removes them
--   client and underwriter  0 rows from both tables, and an insert is refused
-- Then get_advisors (security): no new WARN.
