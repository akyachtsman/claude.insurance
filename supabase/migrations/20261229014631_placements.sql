-- Placements: which underwriters an asset was sent to, and what each one answered.
--
-- APPLIED 2026-12-29 as version 20261229014631, with the owner's approval. Read back
-- afterwards: the recorded text is this file's but for these lines, both Supabase
-- Defaults queries return no rows, and the security advisor shows nothing new. Probed
-- with the demo logins in a block that undid itself: the broker saved a quote and could
-- not delete it, the client and the underwriter read nothing, the public was refused.
-- Checks on a local copy of the schema: supabase/proposed/tests/placements.sql.
--
-- Why: the pipeline tracks the CLIENT's request, so two insurers quoting the same
-- home cannot be told apart. The owner asked for "the stages that it's in through
-- the underwriting" (2026-12-25).
--
-- What it does:
--   1. public.placements: one search for cover on one asset ("Homeowners" on the
--      lake house), open until a broker closes it.
--   2. public.placement_lines: one line for each underwriter approached, with its
--      stage, its dates, its quote, and the reason when it ended without a policy.
--   3. The brokers of the client's own brokerage read and write both. Clients,
--      underwriter logins, other brokerages and the public see nothing.
--
-- A decline is evidence that an insurer turned the risk down, so a line that was
-- sent cannot be deleted, and both the asset's name and the underwriter's stay on
-- the record after the client deletes the asset or the broker edits the list.
--
-- A client view of quotes can follow without a new table: it needs a function that
-- returns the quote columns of the lines at 'offered' or later, never `note`.
--
-- Adds two tables, two functions and one unique constraint on
-- desk_underwriters. Changes no existing row, column, policy or grant. No DROP: the
-- Supabase connector hangs on it (supabase/proposed/README.md).

begin;

-- What a line's reference points at, so nobody is filed under another brokerage's
-- underwriter. `id` is already unique, so this can refuse nothing.
alter table public.desk_underwriters add constraint desk_underwriters_id_brokerage_key unique (id, brokerage_id);

create table public.placements (
  id uuid primary key default gen_random_uuid(),
  -- The login's, never sent: no grant names it.
  brokerage_id uuid not null default private.desk_brokerage() references public.brokerages(id) on delete cascade,
  -- The client and the asset's name, both taken from the asset by the trigger below.
  owner uuid not null references auth.users(id) on delete cascade,
  asset_id uuid references public.assets(id) on delete set null,
  asset_name text not null,
  request_id uuid references public.enhancement_requests(id) on delete set null,
  cover text not null check (char_length(btrim(cover)) between 1 and 120),
  note text not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  -- When its first line was sent, set by a trigger on the lines: from then on it stays.
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (id, brokerage_id)
);
create index placements_brokerage_idx on public.placements (brokerage_id);
create index placements_owner_idx on public.placements (owner);
create index placements_request_idx on public.placements (request_id);
-- One open search for the same cover on the same asset, for each brokerage: what a
-- former one left open is out of the new one's sight, so it must not block it.
create unique index placements_open_idx on public.placements (asset_id, brokerage_id, lower(btrim(cover))) where closed_at is null;

create table public.placement_lines (
  id uuid primary key default gen_random_uuid(),
  brokerage_id uuid not null default private.desk_brokerage(),
  placement_id uuid not null,
  underwriter_id uuid,
  -- As they were when approached, copied by the trigger below.
  underwriter_name text not null,
  company_name text not null,
  market text not null check (market in ('standard', 'surplus')),
  stage text not null default 'ready'
    check (stage in ('ready', 'sent', 'details', 'quoted', 'offered', 'bound', 'issued', 'declined', 'not_taken')),
  stage_at timestamptz not null default now(),
  sent_on date,
  answered_on date,
  premium numeric check (premium >= 0 and premium < 100000000),
  premium_period text not null default 'yr' check (premium_period in ('yr', 'mo')),
  limits text not null default '' check (char_length(limits) <= 300),
  deductible text not null default '' check (char_length(deductible) <= 200),
  leaves_out text not null default '' check (char_length(leaves_out) <= 500),
  valid_until date,
  reason text not null default '' check (char_length(reason) <= 500),
  note text not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (placement_id, brokerage_id) references public.placements (id, brokerage_id) on delete cascade,
  foreign key (underwriter_id, brokerage_id) references public.desk_underwriters (id, brokerage_id) on delete set null (underwriter_id),
  unique (placement_id, underwriter_id),
  constraint placement_lines_sent_has_day check (stage = 'ready' or sent_on is not null),
  constraint placement_lines_quote_has_premium check (stage not in ('quoted', 'offered', 'bound', 'issued') or premium is not null),
  constraint placement_lines_decline_has_reason check (stage <> 'declined' or btrim(reason) <> ''),
  constraint placement_lines_answer_after_sent check (answered_on >= sent_on)
);
create index placement_lines_placement_idx on public.placement_lines (placement_id, brokerage_id);
create index placement_lines_underwriter_idx on public.placement_lines (underwriter_id, brokerage_id);

-- Fills in what the page may not send. It runs as the caller, so it finds only an
-- asset, a request or an underwriter that this broker may read.
create function private.stamp_placement() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := clock_timestamp();
    if tg_table_name = 'placement_lines' then
      if new.stage is distinct from old.stage then new.stage_at := clock_timestamp(); end if;
      -- Once sent, always sent: otherwise clearing the date would let it be deleted.
      if old.sent_on is not null and new.sent_on is null then
        raise exception 'a line that was sent keeps its date' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;
  if tg_table_name = 'placements' then
    select e.owner, a.name into new.owner, new.asset_name
      from public.assets a join public.entities e on e.id = a.entity_id where a.id = new.asset_id;
    if new.owner is null then raise exception 'asset not found' using errcode = '23503'; end if;
    if new.request_id is not null and not exists (
      select 1 from public.enhancement_requests r where r.id = new.request_id and r.owner = new.owner and r.kind = 'change'
    ) then raise exception 'request not found' using errcode = '23503'; end if;
  else
    select u.name, c.name, c.market into new.underwriter_name, new.company_name, new.market
      from public.desk_underwriters u join public.desk_companies c on c.id = u.company_id where u.id = new.underwriter_id;
    if new.underwriter_name is null then raise exception 'underwriter not found' using errcode = '23503'; end if;
  end if;
  return new;
end $$;
revoke all on function private.stamp_placement() from public, anon, authenticated;
create trigger placements_stamp before insert or update on public.placements
  for each row execute function private.stamp_placement();
create trigger placement_lines_stamp before insert or update on public.placement_lines
  for each row execute function private.stamp_placement();

-- Records on the placement itself that something was sent. The delete policy reads it
-- there, so a delete that waited for this change sees it; a policy that looked the
-- lines up would still see them as they were. SECURITY DEFINER because no grant
-- lets a page write sent_at.
create function private.mark_placement_sent() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.placements set sent_at = clock_timestamp() where id = new.placement_id and sent_at is null;
  return null;
end $$;
revoke all on function private.mark_placement_sent() from public, anon, authenticated;
create trigger placement_lines_mark_sent after insert or update of sent_on on public.placement_lines
  for each row when (new.sent_on is not null) execute function private.mark_placement_sent();

-- ── Who may do what ──────────────────────────────────────────────────────────
revoke all on public.placements, public.placement_lines from public, anon, authenticated, service_role;
grant select, delete on public.placements, public.placement_lines to authenticated;
grant insert (asset_id, request_id, cover, note), update (cover, note, closed_at) on public.placements to authenticated;
grant insert (placement_id, underwriter_id),
      update (stage, sent_on, answered_on, premium, premium_period, limits, deductible, leaves_out, valid_until, reason, note)
  on public.placement_lines to authenticated;

alter table public.placements enable row level security;
alter table public.placement_lines enable row level security;

-- The brokerage that opened it, and only while the client is still theirs.
create policy "placements select broker" on public.placements for select to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and private.broker_for(owner));
create policy "placements insert broker" on public.placements for insert to authenticated
  with check (brokerage_id = (select private.desk_brokerage()) and private.broker_for(owner));
create policy "placements update broker" on public.placements for update to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and private.broker_for(owner))
  with check (brokerage_id = (select private.desk_brokerage()) and private.broker_for(owner));
-- Started by mistake: only while nothing has been sent.
create policy "placements delete broker" on public.placements for delete to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and private.broker_for(owner)
    and sent_at is null);

-- A line is reached by whoever sees its placement, whose own policies decide that.
create policy "placement lines select broker" on public.placement_lines for select to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id));
create policy "placement lines insert broker" on public.placement_lines for insert to authenticated
  with check (brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id));
create policy "placement lines update broker" on public.placement_lines for update to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id))
  with check (brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id));
create policy "placement lines delete broker" on public.placement_lines for delete to authenticated
  using (sent_on is null and brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id));

create policy "second_step" on public.placements as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.placement_lines as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

commit;

-- ── After applying ───────────────────────────────────────────────────────────
-- Read only:
--   select c.relname, c.relrowsecurity, count(p.*) from pg_class c
--     join pg_policies p on p.tablename = c.relname
--    where c.relname in ('placements', 'placement_lines') group by 1, 2;   -- true, 5 each
-- Then get_advisors (security): no new WARN.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop table public.placement_lines, public.placements;   -- loses every placement
--   drop function private.stamp_placement();
--   drop function private.mark_placement_sent();
--   alter table public.desk_underwriters drop constraint desk_underwriters_id_brokerage_key;
