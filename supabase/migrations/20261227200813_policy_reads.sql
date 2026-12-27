-- Reading a policy from its PDF, and letting a broker correct its dates and premium.
--
-- APPLIED 2026-12-27 on the owner's explicit approval, as version 20261227200813. Every
-- statement as below; this header, the footer and the comments were left out of the call.
-- Both function bodies match this file by hash. Probed live and rolled back: the broker
-- saves, each change is logged, and a stale save or a renewal on the start date is
-- refused; the client, the underwriter, an account with no profile and anon cannot save;
-- only the server reaches policy_reads. get_advisors: one new note, that policy_reads
-- has row security and no policy, which is intended.
--
-- What it does:
--   1. public.policy_reads: one row for each PDF read, who and when, nothing about the
--      file or the policy. It exists so the `policy-read` function can cap what is
--      spent. Server-only: nobody signed in can reach it.
--   2. save_policy_record: what save_policy_terms does, and in the same transaction the
--      policy's start date, renewal date, premium and premium period. A null leaves what
--      is on file, so nothing can be blanked. Each change is one line in coverage_log.
--      It widens what staff may write on a client's policy from the recorded covers to
--      these four columns, for a broker of that client's own brokerage only.
--
-- The demo broker login is published, so anyone can change the demo client's dates and
-- premium, as they already can its recorded covers.
--
-- No DROP anywhere: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

create table public.policy_reads (
  id uuid primary key default gen_random_uuid(),
  staff uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now()
);
create index policy_reads_staff_idx on public.policy_reads (staff, read_at desc);
create index policy_reads_read_at_idx on public.policy_reads (read_at desc);
revoke all on public.policy_reads from anon, authenticated, service_role;
grant select, insert, delete on public.policy_reads to service_role;
alter table public.policy_reads enable row level security;
comment on table public.policy_reads is 'Counts PDF reads for the spend caps of the policy-read function. Server-only.';

-- save_policy_terms checks the brokerage, the role and the second step, locks the row,
-- refuses a save over a version not read (null), and logs the covers.
create function private.save_policy_record(
  p_policy uuid, p_seen timestamptz, p_terms jsonb,
  p_effective date, p_renewal date, p_premium numeric, p_period text
) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  stamp constant timestamptz := private.save_policy_terms(p_policy, p_seen, p_terms);
  old public.policies;
  now_on public.policies;
  me public.profiles;
begin
  if stamp is null then return null; end if;
  select * into old from public.policies where id = p_policy;

  update public.policies p set
    effective_date = coalesce(p_effective, p.effective_date),
    renewal_date = coalesce(p_renewal, p.renewal_date),
    premium_amount = coalesce(p_premium, p.premium_amount),
    premium_period = coalesce(p_period, p.premium_period)
  where p.id = p_policy
  returning * into now_on;

  if (p_effective is not null or p_renewal is not null) and now_on.renewal_date <= now_on.effective_date then
    raise exception 'the renewal date must be after the start date' using errcode = '22023';
  end if;
  if p_premium is not null and (p_premium < 0 or p_premium >= 100000000) then
    raise exception 'the premium is out of range' using errcode = '22023';
  end if;

  select * into me from public.profiles where id = auth.uid();
  insert into public.coverage_log (at, brokerage_id, staff_id, staff_name, policy_id, key, was, became)
  select stamp, me.brokerage_id, me.id, coalesce(me.full_name, ''), p_policy, c.key, c.was, c.became
  from (values
    ('policy.effective_date', to_jsonb(old.effective_date), to_jsonb(now_on.effective_date)),
    ('policy.renewal_date', to_jsonb(old.renewal_date), to_jsonb(now_on.renewal_date)),
    ('policy.premium_amount', to_jsonb(old.premium_amount), to_jsonb(now_on.premium_amount)),
    ('policy.premium_period', to_jsonb(old.premium_period), to_jsonb(now_on.premium_period))
  ) c (key, was, became)
  where c.was is distinct from c.became;
  return stamp;
end
$$;

create function public.save_policy_record(
  p_policy uuid, p_seen timestamptz, p_terms jsonb,
  p_effective date, p_renewal date, p_premium numeric, p_period text
) returns timestamptz
language sql security invoker set search_path = ''
as $$ select private.save_policy_record(p_policy, p_seen, p_terms, p_effective, p_renewal, p_premium, p_period) $$;

revoke all on function private.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text) from public, anon;
revoke all on function public.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text) from public, anon;
grant execute on function private.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text) to authenticated;
grant execute on function public.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text) to authenticated;

commit;

-- ── Checks ───────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/policy_reads.sql, on a local copy of the schema.
--
-- ── Inverse ──────────────────────────────────────────────────────────────────
--   drop function public.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text);
--   drop function private.save_policy_record(uuid, timestamptz, jsonb, date, date, numeric, text);
--   drop table public.policy_reads;
