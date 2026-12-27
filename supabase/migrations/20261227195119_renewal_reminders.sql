-- Renewal reminder emails: who is due one, and the record that one was sent. APPLIED
-- 2026-12-27 as version 20261227195119, with the owner's approval. Read back afterwards:
-- the three functions' text is the same as this file's, their access lists name postgres
-- and, for the two in `public`, service_role only, the table has row security on, no
-- policies and no grants, and no existing row changed.
--
-- `renewal_reminders` holds one row for each reminder: this policy, this renewal date, this
-- many days ahead. The row is written before the email goes out, so no reminder is sent
-- twice, and a policy that renews to a new date starts again. Nobody signed in can reach
-- the table or the functions; only the notify-renewal Edge Function calls the two in
-- `public`, with the service key.

create table public.renewal_reminders (
  policy_id    uuid        not null references public.policies (id) on delete cascade,
  renewal_date date        not null,
  days_ahead   integer     not null,
  claimed_at   timestamptz not null default now(),
  primary key (policy_id, renewal_date, days_ahead)
);
alter table public.renewal_reminders enable row level security;
revoke all on public.renewal_reminders from public, anon, authenticated, service_role;
comment on table public.renewal_reminders is
  'One row per renewal reminder, written before its email is sent. Server only.';

-- The policies whose client is due a reminder today and has not had it.
--   In force: the same rule as policyKind() in js/keep/logic/policies.js.
--   Which reminder: the nearest day the client chose that has arrived. It stays due for
--   three days after, so a day the job missed is caught up, and a policy added 40 days
--   before it renews does not get the 60-day one.
create function private.renewals_due()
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
$$;
revoke execute on function private.renewals_due() from public, anon, authenticated, service_role;

-- The clients to email today, the nearest renewal first.
create function public.renewal_reminder_clients()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select client from private.renewals_due() group by client order by min(days_left), client
$$;
revoke execute on function public.renewal_reminder_clients() from public, anon, authenticated;
grant  execute on function public.renewal_reminder_clients() to service_role;

-- Takes everything one client is due, and returns what was taken. Two runs at once cannot
-- both take the same reminder: the second waits for the first, then finds it taken.
create function public.claim_renewal_reminders(p_client uuid)
returns table (line text, carrier text, renewal_date date, days_left integer, auto_renew boolean)
language sql security definer set search_path = ''
as $$
  with due as (select * from private.renewals_due() d where d.client = p_client),
  taken as (
    insert into public.renewal_reminders (policy_id, renewal_date, days_ahead)
    select due.policy_id, due.renewal_date, due.days_ahead from due
    on conflict do nothing
    returning policy_id
  )
  select due.line, due.carrier, due.renewal_date, due.days_left, due.auto_renew
    from due join taken using (policy_id)
   order by due.renewal_date, due.line
$$;
revoke execute on function public.claim_renewal_reminders(uuid) from public, anon, authenticated;
grant  execute on function public.claim_renewal_reminders(uuid) to service_role;

-- ── Inverse ─────────────────────────────────────────────────────────────────
--   drop function public.claim_renewal_reminders(uuid), public.renewal_reminder_clients(),
--     private.renewals_due();
--   drop table public.renewal_reminders;
