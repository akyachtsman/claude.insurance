-- Client quotes: a client reads the quotes their broker shows them, and says which one
-- they want.
--
-- APPLIED 2026-12-29 as version 20261229033658, with the owner's approval, on top of
-- 20261229014631_placements.sql. Read back afterwards: both Supabase Defaults queries
-- return no rows, and the security advisor shows nothing new. Probed with the demo logins
-- in a block that undid itself: the client saw the one quote shown and chose it, the
-- broker read the choice, the underwriter, another brokerage and the public got nothing.
-- Checks on a local copy of the schema: supabase/proposed/tests/client_quotes.sql.
--
-- Why: a quote reaches the client today as a message or a file, with nothing to compare.
--
-- What it does:
--   1. public.quote_choices: one row each time a client chooses, with the terms as they
--      stood then. The newest row of a placement is the choice. Nobody edits or deletes
--      one, so it is also the record of what the client agreed to. Its brokers read it.
--   2. public.client_quotes: what the client reads. A view over a function that names its
--      columns: the lines a broker marked 'offered', and the one that was then bound.
--      Never the underwriter, a note, a reason, a decline or a quote not shown yet.
--   3. public.choose_quote(): the client's only write. It takes the stamp the page read,
--      made from every term shown, so nobody agrees to terms they did not see. It binds
--      nothing: the broker does.
--
-- Adds one table, one view and three functions. Changes no existing row, column, policy
-- or grant. No DROP: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

create table public.quote_choices (
  id bigint generated always as identity primary key,
  placement_id uuid not null,
  brokerage_id uuid not null,
  line_id uuid not null references public.placement_lines(id) on delete cascade,
  chosen_at timestamptz not null default clock_timestamp(),
  seen text not null,
  asset_name text not null,
  cover text not null,
  company_name text not null,
  market text not null,
  premium numeric not null,
  premium_period text not null,
  limits text not null,
  deductible text not null,
  leaves_out text not null,
  valid_until date,
  foreign key (placement_id, brokerage_id) references public.placements (id, brokerage_id) on delete cascade
);
comment on table public.quote_choices is 'Which quote a client chose, with its terms at that moment. The newest row of a placement counts. Written only by choose_quote().';
create index quote_choices_placement_idx on public.quote_choices (placement_id, brokerage_id, id desc);
create index quote_choices_line_idx on public.quote_choices (line_id);
revoke all on public.quote_choices from public, anon, authenticated, service_role;
grant select on public.quote_choices to authenticated;
alter table public.quote_choices enable row level security;
-- Whoever sees the placement, whose own policies decide that: its brokers.
create policy "quote choices select broker" on public.quote_choices for select to authenticated
  using (brokerage_id = (select private.desk_brokerage()) and exists (select 1 from public.placements p where p.id = placement_id));
create policy "second_step" on public.quote_choices as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- SECURITY DEFINER because a client holds no policy on the placements. `seen` stands
-- for every term the client is shown, and only those: a broker's note does not change it.
-- choose_quote() asks it back and keeps it. `chosen_changed`: the terms are others since.
create function private.client_quote_rows()
returns table (
  id uuid, placement_id uuid, asset_id uuid, asset_name text, cover text, request_id uuid,
  company_name text, market text, stage text, premium numeric, premium_period text, limits text,
  deductible text, leaves_out text, valid_until date, seen text, chosen_at timestamptz, chosen_changed boolean
)
language sql stable security definer set search_path = ''
as $$
  select l.id, p.id, p.asset_id, p.asset_name, p.cover, p.request_id,
         l.company_name, l.market, l.stage, l.premium, l.premium_period, l.limits,
         l.deductible, l.leaves_out, l.valid_until, t.seen, c.chosen_at,
         c.id is not null and c.seen <> t.seen
  from public.profiles me
  join public.placements p on p.owner = me.id and p.brokerage_id = me.brokerage_id
  join public.placement_lines l on l.placement_id = p.id
  cross join lateral (
    select md5(jsonb_build_array(p.asset_name, p.cover, l.company_name, l.market, l.premium, l.premium_period,
                                 l.limits, l.deductible, l.leaves_out, l.valid_until)::text) as seen
  ) t
  left join lateral (
    select q.* from public.quote_choices q where q.placement_id = p.id order by q.id desc limit 1
  ) c on c.line_id = l.id
  where me.id = auth.uid() and me.role = 'client' and public.second_step_done()
    and (l.stage in ('bound', 'issued') or (l.stage = 'offered' and p.closed_at is null))
$$;
revoke all on function private.client_quote_rows() from public, anon;
grant execute on function private.client_quote_rows() to authenticated;
create view public.client_quotes with (security_invoker = true) as select * from private.client_quote_rows();
revoke all on public.client_quotes from public, anon, authenticated, service_role;
grant select on public.client_quotes to authenticated;

-- → when it was chosen, or null when the quote is not the one the page showed: changed,
-- taken back, past its date, closed, or another one bound. The day is the Pacific one, the
-- later of the two states served, so nobody is refused on the last day.
create function private.choose_quote(p_line uuid, p_seen text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  target uuid;
  q record;
  stamp constant timestamptz := clock_timestamp();
begin
  -- Whose it is, apart from whether it is still shown: one taken back is null, not an error.
  select p.id into target
  from public.profiles me
  join public.placements p on p.owner = me.id and p.brokerage_id = me.brokerage_id
  join public.placement_lines l on l.placement_id = p.id
  where l.id = p_line and me.id = auth.uid() and me.role = 'client' and public.second_step_done();
  if target is null then
    raise exception 'not a quote of yours' using errcode = '42501';
  end if;
  -- One choice at a time for a placement, then the line as it now stands.
  perform 1 from public.placements p where p.id = target for update;
  perform 1 from public.placement_lines l where l.id = p_line for update;
  select r.* into q from private.client_quote_rows() r where r.id = p_line;
  if not found or q.stage <> 'offered' or q.seen is distinct from p_seen
     or q.valid_until < (stamp at time zone 'America/Los_Angeles')::date
     or exists (select 1 from public.placement_lines l where l.placement_id = target and l.stage in ('bound', 'issued')) then
    return null;
  end if;
  if q.chosen_at is not null and not q.chosen_changed then return q.chosen_at; end if;
  if (select count(*) from public.quote_choices c where c.placement_id = target and c.chosen_at > stamp - interval '1 day') >= 100 then
    raise exception 'too many changes' using errcode = '54000';
  end if;
  insert into public.quote_choices (placement_id, brokerage_id, line_id, chosen_at, seen, asset_name, cover, company_name, market, premium, premium_period, limits, deductible, leaves_out, valid_until)
  select target, p.brokerage_id, q.id, stamp, q.seen, q.asset_name, q.cover, q.company_name, q.market, q.premium, q.premium_period, q.limits, q.deductible, q.leaves_out, q.valid_until
  from public.placements p where p.id = target;
  return stamp;
end $$;
-- What the app calls. `private` is not an exposed schema; this only passes through.
create function public.choose_quote(p_line uuid, p_seen text) returns timestamptz
language sql security invoker set search_path = ''
as $$ select private.choose_quote(p_line, p_seen) $$;
revoke all on function private.choose_quote(uuid, text) from public, anon;
revoke all on function public.choose_quote(uuid, text) from public, anon;
grant execute on function private.choose_quote(uuid, text) to authenticated;
grant execute on function public.choose_quote(uuid, text) to authenticated;

commit;

-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop function public.choose_quote(uuid, text);
--   drop function private.choose_quote(uuid, text);
--   drop view public.client_quotes;
--   drop function private.client_quote_rows();
--   drop table public.quote_choices;   -- loses the record of what clients chose
