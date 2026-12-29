-- Policy history: each renewal is a policy row of its own, pointing at the term before it.
-- APPLIED 2026-12-29 (UTC) as version 20261229055816, with the owner's approval; this header,
-- begin, commit and the footer were left out of the call. Read back afterwards: the five
-- functions' text is this file's, and the grants are as written. Probed live and rolled back:
-- the demo broker, a client and another brokerage's broker can renew nothing; a broker of a
-- private brokerage files their own client's renewal once, and not from a page that is out of
-- date. The advisors add no warning.
--
-- What it does:
--   1. public.policies.renews: the term this one follows. A trigger keeps the ones
--      that were not called off in one line, so which of them is in force is a matter of
--      their dates. No existing row changes.
--   2. desk_policies and shared_policies pass `renews` on. Who reads which row, and which
--      columns, is otherwise as before.
--   3. renew_policy: a broker files the next term of one of their own clients' policies. The
--      term on file is not touched. What the new term does not say is carried over from it,
--      the lender included, and is marked as not checked until the broker records its cover.
--   4. private.renewals_due: no reminder about a term whose next one is already on file.
--
-- A client still cannot write a policy, and the published demo broker login cannot renew one.
--
-- No DROP or DELETE anywhere.

begin;

-- ── 1. The chain ─────────────────────────────────────────────────────────────
alter table public.policies add column renews uuid references public.policies(id) on delete set null
  constraint policies_renews_other check (renews <> id);
create index policies_renews_idx on public.policies (renews);
comment on column public.policies.renews is 'The term before this one. Written only by renew_policy.';

-- One term may have several after it, all but one called off. Whichever way it is written (a
-- renewal filed, or one that was called off brought back), the terms that stand form one
-- line, each reached from the one before. The asset is locked, so two at once take turns.
create function private.one_line_of_terms() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  -- ENDED_STATUS in js/keep/logic/policies.js.
  ended constant text[] := array['cancelled', 'canceled', 'lapsed', 'expired', 'void', 'voided', 'terminated', 'non-renewed', 'nonrenewed', 'non renewed', 'rescinded'];
begin
  if coalesce(lower(btrim(new.status)), '') = any (ended) then return null; end if;
  perform 1 from public.assets a where a.id = new.asset_id for no key update;
  if exists (
    with recursive before as (
      select new.id, new.renews
      union select p.id, p.renews from public.policies p join before b on p.id = b.renews),
    after as (
      select new.id
      union select p.id from public.policies p join after a on p.renews = a.id),
    every as (
      select b.id from before b
      union select p.id from public.policies p join every e on p.renews = e.id)
    select 1 from public.policies p join every e on e.id = p.id
     where coalesce(lower(btrim(p.status)), '') <> all (ended)
       and p.id not in (select b.id from before b) and p.id not in (select a.id from after a)
  ) then
    raise exception 'another term already stands in its place' using errcode = '23505', constraint = 'policies_one_line', table = 'policies';
  end if;
  return null;
end
$$;
revoke all on function private.one_line_of_terms() from public, anon, authenticated;
create trigger policies_one_line after insert or update of status, renews on public.policies
  for each row when (new.renews is not null) execute function private.one_line_of_terms();

-- ── 2. The views ─────────────────────────────────────────────────────────────
create function private.policy_links() returns table (id uuid, renews uuid)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.renews
  from public.policies p
  join public.assets a on a.id = p.asset_id
  join public.entities e on e.id = a.entity_id
  where private.broker_for(e.owner) or e.owner in (select private.viewable())
$$;
revoke all on function private.policy_links() from public, anon;
grant execute on function private.policy_links() to authenticated;

create or replace view public.desk_policies with (security_invoker = true) as
  select r.*, t.terms, t.terms_checked_at, l.renews
  from private.desk_policy_rows() r join private.desk_policy_terms() t on t.id = r.id join private.policy_links() l on l.id = r.id;
create or replace view public.shared_policies with (security_invoker = true) as
  select r.*, l.renews from private.shared_policy_rows() r join private.policy_links() l on l.id = r.id;

-- ── 3. Filing a renewal ──────────────────────────────────────────────────────
-- `p_id` becomes the new term's id, so sending the same form twice files it once (23505).
--   p_new    { "line", "form", "carrier", "number", "named_insured", "effective_date",
--              "renewal_date", "auto_renew", "premium_amount", "premium_period" }. Without
--              "number" the number on file is kept: the desk never sees the whole of it.
--   p_terms  the cover the broker recorded for the new term, or null for "not checked yet".
--   p_seen   { "status", "line", "form", "carrier", "effective_date", "renewal_date", "premium_amount",
--              "premium_period", "named_insured", "auto_renew", "terms_checked_at" }: the term on
--              file as the broker's page read it
-- False: the term on file is not as read. The trigger above refuses a second next term.
create function private.renew_policy(p_policy uuid, p_id uuid, p_new jsonb, p_terms jsonb, p_seen jsonb) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  ours constant uuid := private.adding_brokerage();
  old public.policies;
  p public.policies;
  me public.profiles;
begin
  if ours is null or p_id is null then raise exception 'not a login that may renew policies' using errcode = '42501'; end if;
  select x.* into old
  from public.policies x
  join public.assets a on a.id = x.asset_id
  join public.entities e on e.id = a.entity_id
  where x.id = p_policy and private.broker_for(e.owner)
  for update of x;
  if not found then raise exception 'not a policy of this brokerage' using errcode = '42501'; end if;
  -- Sent twice, the first try is the answer (23505), whatever has changed since.
  if not exists (select 1 from public.policies n where n.id = p_id) and (
      exists (select 1 from unnest(array['status', 'line', 'form', 'carrier', 'effective_date', 'renewal_date', 'premium_period', 'named_insured', 'auto_renew']) k
               where coalesce(btrim(to_jsonb(old) ->> k), '') <> coalesce(btrim(p_seen ->> k), ''))
      or old.premium_amount is distinct from (p_seen ->> 'premium_amount')::numeric
      or old.terms_checked_at is distinct from (p_seen ->> 'terms_checked_at')::timestamptz) then return false; end if;

  p := old;
  p.id := p_id;
  p.renews := p_policy;
  p.created_at := now();
  p.status := 'active';
  p.billing_status := null;
  p.payment_plan := null; -- it can name last year's instalment
  p.documents := '[]';
  p.terms_checked_at := null;
  p.line := btrim(p_new ->> 'line');
  p.form := nullif(btrim(p_new ->> 'form'), '');
  p.carrier := btrim(p_new ->> 'carrier');
  -- A new insurer brings its own number, company code and discounts. The same one with its
  -- name typed another way ("Ins Co", "Ins. Co.") is not new.
  if regexp_replace(lower(p.carrier), '[^[:alnum:]]+', '', 'g') is distinct from regexp_replace(lower(old.carrier), '[^[:alnum:]]+', '', 'g') then
    p.number := null; p.naic := null; p.discounts := '[]';
  end if;
  p.number := coalesce(nullif(btrim(p_new ->> 'number'), ''), p.number);
  p.named_insured := nullif(btrim(p_new ->> 'named_insured'), '');
  p.effective_date := (p_new ->> 'effective_date')::date;
  p.renewal_date := (p_new ->> 'renewal_date')::date;
  p.auto_renew := coalesce((p_new ->> 'auto_renew')::boolean, false);
  p.premium_amount := (p_new ->> 'premium_amount')::numeric;
  p.premium_period := p_new ->> 'premium_period';
  if private.policy_problem(p) is not null then raise exception '%', private.policy_problem(p) using errcode = '22023'; end if;
  if p.effective_date is null or p.renewal_date is null then raise exception 'a term needs its dates' using errcode = '22023'; end if;
  if p.effective_date <= old.effective_date then
    raise exception 'the next term must start after this one' using errcode = '22023';
  end if;
  insert into public.policies select p.*;

  select * into me from public.profiles where id = auth.uid();
  insert into public.coverage_log (brokerage_id, staff_id, staff_name, policy_id, key, became)
  values (ours, me.id, coalesce(me.full_name, ''), p_id, 'policy.renewed',
    jsonb_build_object('line', p.line, 'carrier', p.carrier, 'number', right(p.number, 4), 'renews', p_policy));
  if p_terms is not null then perform private.save_policy_terms(p_id, null, p_terms); end if;
  return true;
end
$$;
create function public.renew_policy(p_policy uuid, p_id uuid, p_new jsonb, p_terms jsonb, p_seen jsonb) returns boolean
language sql security invoker set search_path = ''
as $$ select private.renew_policy(p_policy, p_id, p_new, p_terms, p_seen) $$;
revoke all on function private.renew_policy(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
revoke all on function public.renew_policy(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function private.renew_policy(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.renew_policy(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;

-- ── 4. Reminders ─────────────────────────────────────────────────────────────
-- As in 20261227195119, plus the last condition: no later term, however many are between, took
-- this one's place or is on file to do so without a gap.
create or replace function private.renewals_due()
returns table (client uuid, policy_id uuid, line text, carrier text, renewal_date date,
               days_left integer, days_ahead integer, auto_renew boolean)
language sql stable set search_path = ''
as $$
  select e.owner, p.id, p.line, p.carrier, p.renewal_date, left_.days, chosen.days, p.auto_renew
    from public.policies p
    join public.assets a on a.id = p.asset_id
    join public.entities e on e.id = a.entity_id
    join public.profiles c on c.id = e.owner
   cross join lateral (select (now() at time zone 'America/Los_Angeles')::date as today) clock
   cross join lateral (select p.renewal_date - clock.today as days) left_
   cross join lateral (select min(d) as days from unnest(c.reminder_schedule) d where d >= left_.days) chosen
   where c.role = 'client' and c.reminder_email
     and lower(trim(p.status)) = 'active'
     and (p.effective_date is null or p.effective_date <= clock.today)
     and left_.days >= 0
     and chosen.days - left_.days <= 3
     and not exists (select 1 from public.renewal_reminders r
                      where r.policy_id = p.id and r.renewal_date = p.renewal_date and r.days_ahead = chosen.days)
     and not exists (
       with recursive later as (
         select n.id, n.renews, n.status, n.effective_date from public.policies n where n.renews = p.id
         union
         select n.id, n.renews, n.status, n.effective_date from public.policies n join later l on n.renews = l.id)
       select 1 from later l where l.effective_date <= p.renewal_date
          and (lower(trim(l.status)) = 'active' or (l.effective_date <= clock.today
            and (lower(trim(l.status)) in ('expired', 'lapsed')
              -- Not renewed, right after this one and with nothing after it: never taken up.
              or (lower(trim(l.status)) in ('non-renewed', 'nonrenewed', 'non renewed')
                and (l.renews <> p.id or exists (select 1 from public.policies f where f.renews = l.id)))))))
$$;

commit;

-- ── Checks ───────────────────────────────────────────────────────────────────
-- tests/policy_history.sql, on a local copy of the schema.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   Earlier terms first need deleting or keeping as policies of their own: without `renews`
--   the app shows each as a lapsed policy.
--   drop function public.renew_policy(uuid, uuid, jsonb, jsonb, jsonb), private.renew_policy(uuid, uuid, jsonb, jsonb, jsonb);
--   drop view public.desk_policies, public.shared_policies and restore each from
--     20261226222340_coverage_values.sql and 20261227201441_shared_access.sql, grants included;
--   drop function private.policy_links();
--   restore private.renewals_due() from 20261227195119_renewal_reminders.sql;
--   drop trigger policies_one_line on public.policies; drop function private.one_line_of_terms();
--   alter table public.policies drop column renews;
