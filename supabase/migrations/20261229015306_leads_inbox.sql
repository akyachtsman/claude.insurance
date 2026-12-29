-- The leads inbox: brokers read what visitors send from the public questionnaire. APPLIED
-- 2026-12-29 (UTC) as version 20261229015306, with the owner's approval; this header and the footer were left out
-- of the call. Read back afterwards: the five functions' text is this file's, and the grants, policies and checks are
-- as written. Probed live and rolled back: with a real lead in the table the demo broker reads the four samples and
-- no real one, and the lead is claimed for an email once. The advisors add one warning, that a signed-in person can
-- call lead_invited(): intended, it checks the caller itself.
--
-- Access checks: supabase/proposed/tests/leads_inbox.sql.
--
-- A lead holds a real person's name, email and phone, and the demo broker login is
-- published, so who may read one is decided here and never by the page:
--   a real lead     only a broker of the brokerage marked `takes_leads`, and a brokerage
--                   marked `demo` can never be that one. None is marked today, so nobody
--                   signed in can read a real lead until the owner marks one.
--   a sample lead   only a broker of the demo brokerage. Each is invented, and the table
--                   refuses one with a phone or an address outside example.com. No
--                   visitor can make one: `anon` holds no insert on `sample`.
--
-- What it does:
--   1. brokerages.demo and brokerages.takes_leads, set by the owner only.
--   2. leads: sample, status, client_id, notified_at. A broker may change `status` alone.
--   3. lead_invited(lead, client): marks a lead as a client's, and puts what they told the
--      questionnaire they have (home, vehicles, business) into the new account.
--   4. claim_new_leads(): what the notify-lead Edge Function emails, once for each lead.
--   5. Four invented leads for the demo.
--
-- To start reading real leads, once a private brokerage exists:
--   update public.brokerages set takes_leads = true where id = '<that brokerage>';

-- ── 1. Which brokerage ───────────────────────────────────────────────────────
alter table public.brokerages add column if not exists demo boolean not null default false;
alter table public.brokerages add column takes_leads boolean not null default false;
alter table public.brokerages add constraint brokerages_demo_takes_no_leads check (not (demo and takes_leads));
create unique index brokerages_one_takes_leads on public.brokerages (takes_leads) where takes_leads;
comment on column public.brokerages.demo is 'Its logins are published in the public repository. Never holds a real person.';
comment on column public.brokerages.takes_leads is 'Its brokers read the leads from the website. One brokerage at most, never the demo.';
update public.brokerages set demo = true where name = 'Harborline demo';

-- May the signed-in person read real leads (false) or sample leads (true)?
create function private.reads_leads(samples boolean) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p join public.brokerages b on b.id = p.brokerage_id
     where p.id = auth.uid() and p.role = 'broker'
       and case when samples then b.demo else b.takes_leads and not b.demo end)
$$;
revoke all on function private.reads_leads(boolean) from public, anon;
grant execute on function private.reads_leads(boolean) to authenticated;

-- ── 2. Leads ─────────────────────────────────────────────────────────────────
alter table public.leads
  add column sample boolean not null default false,
  add column status text not null default 'new' check (status in ('new', 'contacted', 'client', 'closed')),
  add column client_id uuid references public.profiles (id) on delete set null,
  add column notified_at timestamptz,
  add constraint leads_sample_is_invented check (not sample or (contact_email like '%@example.com' and contact_phone is null)),
  -- Anyone can send one, and a broker's page reads them all.
  add constraint leads_size check (octet_length(profile::text) <= 8000 and octet_length(needs::text) <= 4000 and char_length(source) <= 40);
create index leads_client_idx on public.leads (client_id);
create index leads_unannounced_idx on public.leads (created_at) where notified_at is null;

grant select (id, created_at, domain, profile, needs, contact_name, contact_email, contact_phone, sample, status, client_id)
  on public.leads to authenticated;
grant update (status) on public.leads to authenticated;

create policy "leads select broker" on public.leads for select to authenticated
  using ((not sample and (select private.reads_leads(false))) or (sample and (select private.reads_leads(true))));
-- `client` is set by lead_invited alone, and is final.
create policy "leads update broker" on public.leads for update to authenticated
  using (status <> 'client' and ((not sample and (select private.reads_leads(false))) or (sample and (select private.reads_leads(true)))))
  with check (status <> 'client' and ((not sample and (select private.reads_leads(false))) or (sample and (select private.reads_leads(true)))));
create policy "second_step" on public.leads as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 3. A lead becomes a client ───────────────────────────────────────────────
-- Called once the invitation has made the client's profile and their own entity. True when
-- it was done; false when the lead or the client is not this broker's, the lead is a sample,
-- or it already was one.
-- Only what the person said they have is written. A range is not a value, so none is filled in.
create function public.lead_invited(p_lead uuid, p_client uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  answers jsonb;
  is_business boolean;
  own_entity uuid;
begin
  if not public.second_step_done() or not private.broker_for(p_client) then return false; end if;
  update public.leads l set status = 'client', client_id = p_client
   where l.id = p_lead and l.status <> 'client' and not l.sample and private.reads_leads(false)
  returning coalesce(l.profile -> 'answers', '{}'::jsonb), l.domain = 'commercial' into answers, is_business;
  if not found then return false; end if;

  -- An account that already holds something is left as it is.
  if exists (select 1 from public.assets a join public.entities e on e.id = a.entity_id where e.owner = p_client) then
    return true;
  end if;
  select e.id into own_entity from public.entities e
   where e.owner = p_client and e.kind = 'personal' order by e.created_at, e.id limit 1;
  if own_entity is not null then
    insert into public.assets (entity_id, type, name)
    select own_entity, 'home', 'Home' where answers #>> '{home_status,value}' = 'own'
    union all
    select own_entity, 'auto', 'Vehicle ' || n
      from generate_series(1, case answers #>> '{vehicle_count,value}' when '1' then 1 when '2' then 2 when '3plus' then 3 else 0 end) n;
  end if;
  if is_business then
    insert into public.entities (owner, kind, name) values (p_client, 'business', 'Business');
  end if;
  return true;
end $$;
revoke all on function public.lead_invited(uuid, uuid) from public, anon;
grant execute on function public.lead_invited(uuid, uuid) to authenticated;

-- ── 4. Telling the broker ────────────────────────────────────────────────────
-- The real leads nobody has been emailed about. Anyone can send leads, so an hour gets 6
-- emails and a day 30: past that a lead waits here for the next one.
create function private.leads_due() returns setof uuid
language sql stable set search_path = ''
as $$
  select w.id from public.leads w
   where w.notified_at is null and not w.sample
     and (select count(distinct l.notified_at) filter (where l.notified_at > now() - interval '1 hour') < 6
             and count(distinct l.notified_at) < 30
            from public.leads l where l.notified_at > now() - interval '1 day' and not l.sample)
   order by w.created_at limit 20
$$;
revoke all on function private.leads_due() from public, anon, authenticated, service_role;

-- Is there anything to send? Asked first, so that only a waiting lead opens the mailbox.
create function public.new_leads_waiting() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.leads_due()) $$;
revoke all on function public.new_leads_waiting() from public, anon, authenticated;
grant execute on function public.new_leads_waiting() to service_role;

-- Takes them, so each is announced once at most. The lock keeps two calls from both
-- counting 5 emails, or both taking the same lead.
create function public.claim_new_leads()
returns table (contact_name text, contact_email text, contact_phone text, domain text, needs jsonb)
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('claim_new_leads'));
  return query
    update public.leads l set notified_at = now()
     where l.id in (select private.leads_due())
    returning l.contact_name, l.contact_email, l.contact_phone, l.domain, l.needs;
end $$;
revoke all on function public.claim_new_leads() from public, anon, authenticated;
grant execute on function public.claim_new_leads() to service_role;

-- ── 5. The demo's leads, all invented ────────────────────────────────────────
insert into public.leads (domain, profile, needs, contact_name, contact_email, source, sample, status, created_at, notified_at) values
  ('residential', '{"answers":{"home_status":{"value":"own"},"home_value":{"value":"over_750k","amount":1000000},"vehicle_count":{"value":"2","amount":2},"dependents":{"value":"yes"},"flood_risk":{"value":"yes"},"quake_risk":{"value":"no"}}}',
   '[{"id":"home","priority":"high"},{"id":"auto","priority":"high"},{"id":"life","priority":"high"},{"id":"flood","priority":"high"},{"id":"umbrella","priority":"medium"}]',
   'Dana Whitfield', 'dana.whitfield@example.com', 'sample', true, 'new', now() - interval '3 hours', now()),
  ('commercial', '{"answers":{"home_status":{"value":"rent"},"home_value":{"value":"under_250k","amount":200000},"vehicle_count":{"value":"1","amount":1},"dependents":{"value":"no"},"flood_risk":{"value":"unsure"},"quake_risk":{"value":"yes"},"industry":{"value":"food"},"employee_count":{"value":"6_20","amount":12},"revenue":{"value":"250k_2m","amount":1000000},"has_premises":{"value":"yes"},"serves_alcohol":{"value":"yes"}},"domains":["residential","commercial"]}',
   '[{"id":"renters","priority":"high"},{"id":"auto","priority":"high"},{"id":"general-liability","priority":"high"},{"id":"bop","priority":"high"},{"id":"workers-comp","priority":"high"},{"id":"liquor-liability","priority":"high"},{"id":"earthquake","priority":"medium"},{"id":"flood","priority":"medium"},{"id":"employment-practices","priority":"medium"}]',
   'Marcus Ito', 'marcus.ito@example.com', 'sample', true, 'new', now() - interval '1 day', now()),
  ('commercial', '{"answers":{"industry":{"value":"technology","professional":true},"employee_count":{"value":"1_5","amount":3},"revenue":{"value":"250k_2m","amount":1000000},"has_premises":{"value":"no"},"handles_data":{"value":"yes"}}}',
   '[{"id":"general-liability","priority":"high"},{"id":"workers-comp","priority":"high"},{"id":"professional-liability","priority":"high"},{"id":"cyber","priority":"high"},{"id":"employment-practices","priority":"medium"}]',
   'Priya Raman', 'priya.raman@example.com', 'sample', true, 'contacted', now() - interval '4 days', now()),
  ('residential', '{"answers":{"home_status":{"value":"own"},"home_value":{"value":"250k_750k","amount":500000},"vehicle_count":{"value":"3plus","amount":3},"dependents":{"value":"no"},"flood_risk":{"value":"no"},"quake_risk":{"value":"unsure"}}}',
   '[{"id":"home","priority":"high"},{"id":"auto","priority":"high"},{"id":"umbrella","priority":"medium"},{"id":"earthquake","priority":"medium"}]',
   'Luis Ortega', 'luis.ortega@example.com', 'sample', true, 'closed', now() - interval '12 days', now());

-- ── Inverse ──────────────────────────────────────────────────────────────────
--   delete from public.leads where sample;
--   drop function public.claim_new_leads(), public.new_leads_waiting(), private.leads_due(), public.lead_invited(uuid, uuid);
--   drop policy "leads select broker", "leads update broker" and "second_step" on public.leads;
--   revoke select, update on public.leads from authenticated;
--   drop the columns and constraints added to public.leads, then private.reads_leads(boolean);
--   drop column takes_leads (and demo, unless another migration uses it) on public.brokerages.
