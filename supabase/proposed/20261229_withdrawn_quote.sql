-- A chosen quote that is taken back: the client is told, where today it vanishes.
--
-- NOT APPLIED. Needs migrations/20261229033658_client_quotes.sql, and the owner's yes.
-- Checks on a local copy of the schema: supabase/proposed/tests/withdrawn_quote.sql.
--
-- Why: private.client_quote_rows() returns only the quotes shown now, or bound. When the
-- broker takes back the one the client chose, or closes the placement, the client's page
-- loses it without a word, and they may still think that cover is being arranged.
--
-- What it does: the same function also returns the client's newest choice when that quote
-- is no longer shown, as stage 'withdrawn'.
--   - Its terms come from the choice, as the client agreed to them. What the broker has
--     typed since stays theirs.
--   - 'withdrawn' covers every way out, so a decline is not told apart, and the reason,
--     the note and the underwriter are never returned.
--   - Not once another quote of the placement is bound: that is the news then.
--   - For 30 days from when it was taken back, by its stage or by the placement closing,
--     whichever came first. Moving it on to another such stage (Quoted, later Declined)
--     counts anew, and the desk says so. A newer choice ends it sooner.
-- choose_quote() refuses it as it does today, since only 'offered' can be chosen.
--
-- Replaces the body of one function. Its columns, its owner, who may call it, the view
-- over it and every row stay as they are. No DROP.

begin;

create or replace function private.client_quote_rows()
returns table (
  id uuid, placement_id uuid, asset_id uuid, asset_name text, cover text, request_id uuid,
  company_name text, market text, stage text, premium numeric, premium_period text, limits text,
  deductible text, leaves_out text, valid_until date, seen text, chosen_at timestamptz, chosen_changed boolean
)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select p.*
    from public.profiles me
    join public.placements p on p.owner = me.id and p.brokerage_id = me.brokerage_id
    where me.id = auth.uid() and me.role = 'client' and public.second_step_done()
  )
  select l.id, p.id, p.asset_id, p.asset_name, p.cover, p.request_id,
         l.company_name, l.market, l.stage, l.premium, l.premium_period, l.limits,
         l.deductible, l.leaves_out, l.valid_until, t.seen, c.chosen_at,
         c.id is not null and c.seen <> t.seen
  from mine p
  join public.placement_lines l on l.placement_id = p.id
  cross join lateral (
    select md5(jsonb_build_array(p.asset_name, p.cover, l.company_name, l.market, l.premium, l.premium_period,
                                 l.limits, l.deductible, l.leaves_out, l.valid_until)::text) as seen
  ) t
  left join lateral (
    select q.* from public.quote_choices q where q.placement_id = p.id order by q.id desc limit 1
  ) c on c.line_id = l.id
  where l.stage in ('bound', 'issued') or (l.stage = 'offered' and p.closed_at is null)
  union all
  select c.line_id, p.id, p.asset_id, p.asset_name, p.cover, p.request_id,
         c.company_name, c.market, 'withdrawn', c.premium, c.premium_period, c.limits,
         c.deductible, c.leaves_out, c.valid_until, c.seen, c.chosen_at, false
  from mine p
  cross join lateral (
    select q.* from public.quote_choices q where q.placement_id = p.id order by q.id desc limit 1
  ) c
  join public.placement_lines l on l.id = c.line_id
  where (l.stage <> 'offered' or p.closed_at is not null)
    and case when l.stage = 'offered' then p.closed_at else least(l.stage_at, p.closed_at) end > now() - interval '30 days'
    and not exists (select 1 from public.placement_lines b where b.placement_id = p.id and b.stage in ('bound', 'issued'))
$$;

commit;

-- ── Inverse ──────────────────────────────────────────────────────────────────
-- Run the `create function private.client_quote_rows()` of
-- migrations/20261229033658_client_quotes.sql again, as `create or replace function`.
