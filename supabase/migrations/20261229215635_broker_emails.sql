-- Which brokers an email about a client or a lead goes to. APPLIED
-- 2026-12-29 (UTC) as version 20261229215635, with the owner's approval. Read back afterwards:
-- the functions' text and grants are this file's, the lead address is that brokerage's broker's,
-- and every demo request answers as the demo's.
--
-- Why: notify-enhancement and notify-lead wrote to one mailbox for every brokerage
-- (the BROKER_EMAIL secret), so with a second brokerage its clients' names and words would
-- reach the first one's broker.
--
--   request_broker_emails(request)  the sign-in addresses of the brokers of that client's
--                                   brokerage, and whether it is the demo (the demo's logins
--                                   have no mailbox: its emails keep going to BROKER_EMAIL)
--   lead_broker_emails()            the same for the brokerage that takes the website's leads
--
-- Only the server may call either. Ten addresses at most, and only one its owner has
-- confirmed. No row, table, policy or existing function changes. No DROP or DELETE.

begin;
set local lock_timeout = '5s';

create function private.broker_emails(p_brokerage uuid) returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(x.email order by x.created_at, x.email), '{}')
  from (
    select u.email::text as email, p.created_at
    from public.profiles p join auth.users u on u.id = p.id
    where p.brokerage_id = p_brokerage and p.role = 'broker' and u.email <> ''
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until < now())
    order by p.created_at, u.email
    limit 10
  ) x
$$;
revoke all on function private.broker_emails(uuid) from public, anon, authenticated;

create function public.request_broker_emails(p_request uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('demo', b.demo, 'emails', case when b.demo then '{}'::text[] else private.broker_emails(b.id) end)
  from public.enhancement_requests r
  join public.profiles c on c.id = r.owner and c.role = 'client'
  join public.brokerages b on b.id = c.brokerage_id
  where r.id = p_request
$$;
revoke all on function public.request_broker_emails(uuid) from public, anon, authenticated;
grant execute on function public.request_broker_emails(uuid) to service_role;

create function public.lead_broker_emails() returns text[]
language sql stable security definer set search_path = ''
as $$
  select private.broker_emails(b.id) from public.brokerages b where b.takes_leads and not b.demo
$$;
revoke all on function public.lead_broker_emails() from public, anon, authenticated;
grant execute on function public.lead_broker_emails() to service_role;

commit;

-- Checks: supabase/proposed/tests/broker_emails.sql, on a local copy of the schema.
-- Inverse: drop function public.request_broker_emails(uuid), public.lead_broker_emails(), private.broker_emails(uuid);
