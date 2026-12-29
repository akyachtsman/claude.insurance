-- Access checks for the leads inbox (migrations/20261229015306_leads_inbox.sql). Run on a LOCAL copy of the schema only:
-- it writes rows. Every line of output must start with "ok".
insert into public.brokerages (id, name, demo, takes_leads) values
  ('20000000-0000-0000-0000-000000000001', 'Real', false, false), ('20000000-0000-0000-0000-000000000002', 'Demo', true, false),
  ('20000000-0000-0000-0000-000000000003', 'Other', false, false);
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || n)::uuid, n || '@example.com' from unnest(array['a','b','c','d','e','f']) n;
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000003'),
  ('00000000-0000-0000-0000-00000000000f', 'F', 'client', '20000000-0000-0000-0000-000000000003');
insert into public.entities (owner, kind, name) values ('00000000-0000-0000-0000-00000000000a', 'personal', 'A'), ('00000000-0000-0000-0000-00000000000f', 'personal', 'F');

-- Runs `q` as one person and compares the outcome: a row count, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', case when who in ('0', 's') then '{}' else json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text end, true);
  execute 'set local role ' || case who when '0' then 'anon' when 's' then 'service_role' else 'authenticated' end;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;
create function pg_temp.is(label text, got text, want text) returns text language sql as
$$ select case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']' $$;

\t on
begin;
-- A visitor.
select pg_temp.check_as('0', 'a visitor sends a lead', $$insert into public.leads (domain, profile, needs, contact_name, contact_email, contact_phone, source) values ('commercial', '{"answers":{"home_status":{"value":"own"},"vehicle_count":{"value":"2"}}}', '[]', 'Real Person', 'real@person.test', null, 'web')$$, '1');
select pg_temp.check_as('0', 'and reads none', 'select id from public.leads', '42501');
select pg_temp.check_as('0', 'cannot file one as a sample', $$insert into public.leads (domain, contact_name, contact_email, sample) values ('residential', 'x', 'x@example.com', true)$$, '42501');
select pg_temp.check_as('0', 'nor set its status', $$insert into public.leads (domain, contact_name, contact_email, status) values ('residential', 'x', 'x@example.com', 'closed')$$, '42501');
select pg_temp.check_as('0', 'nor send a huge one', $$insert into public.leads (domain, profile, contact_name, contact_email) values ('residential', jsonb_build_object('a', repeat('x', 9000)), 'x', 'x@example.com')$$, '23514');
select pg_temp.check_as('0', 'nor claim the emails', 'select * from public.claim_new_leads()', '42501');

-- Nobody takes leads yet.
select pg_temp.check_as('b', 'before a brokerage is marked, its broker reads no lead', 'select id from public.leads', '0');
select pg_temp.check_as('c', 'the demo broker reads the four samples', 'select id from public.leads', '4');
select pg_temp.check_as('c', 'and no real lead', 'select id from public.leads where not sample', '0');
select pg_temp.check_as('c', 'nor through an update', $$update public.leads set status = 'closed' where not sample$$, '0');
select pg_temp.check_as('c', 'nor makes one a sample', $$update public.leads set sample = true$$, '42501');

-- The demo brokerage can never be marked, and a sample is never a real person.
do $$ begin update public.brokerages set takes_leads = true where demo; raise exception 'allowed'; exception when check_violation then null; end $$;
select pg_temp.is('the demo brokerage cannot take leads', (select count(*)::text from public.brokerages where takes_leads), '0');
do $$ begin update public.leads set sample = true where contact_email = 'real@person.test'; raise exception 'allowed'; exception when check_violation then null; end $$;
select pg_temp.is('a real person cannot be a sample', (select sample::text from public.leads where contact_email = 'real@person.test'), 'false');

update public.brokerages set takes_leads = true where name = 'Real';
do $$ begin update public.brokerages set takes_leads = true where name = 'Other'; raise exception 'allowed'; exception when unique_violation then null; end $$;
select pg_temp.check_as('b', 'its broker reads the real lead and no sample', 'select id from public.leads', '1');
select pg_temp.check_as('c', 'the demo broker still reads only samples', 'select id from public.leads where not sample', '0');
select pg_temp.check_as('d', 'an underwriter reads none', 'select id from public.leads', '0');
select pg_temp.check_as('a', 'a client reads none', 'select id from public.leads', '0');
select pg_temp.check_as('e', 'another brokerage reads none', 'select id from public.leads', '0');
select pg_temp.check_as('b', 'when a lead was announced is not shown', 'select notified_at from public.leads', '42501');
select pg_temp.check_as('b', 'the broker marks it contacted', $$update public.leads set status = 'contacted' where not sample$$, '1');
select pg_temp.check_as('b', 'but not as a client by hand', $$update public.leads set status = 'client' where not sample$$, '42501');
select pg_temp.check_as('b', 'nor changes who it is', $$update public.leads set contact_name = 'x'$$, '42501');
select pg_temp.check_as('b', 'nor deletes it', 'delete from public.leads', '42501');

-- Becoming a client.
create temp table l as select id, sample from public.leads; grant select on l to authenticated;
select pg_temp.check_as('0', 'a visitor cannot link a lead', $$select public.lead_invited(gen_random_uuid(), gen_random_uuid())$$, '42501');
select pg_temp.check_as('c', 'the demo broker cannot link a real lead', $$select 1 from l where not sample and public.lead_invited(id, '00000000-0000-0000-0000-00000000000a')$$, '0');
select pg_temp.check_as('b', 'nor a broker to another brokerage''s client', $$select 1 from l where not sample and public.lead_invited(id, '00000000-0000-0000-0000-00000000000f')$$, '0');
select pg_temp.check_as('b', 'a sample cannot be linked', $$select 1 from l where sample and public.lead_invited(id, '00000000-0000-0000-0000-00000000000a')$$, '0');
select pg_temp.check_as('b', 'the broker links it to their client', $$select 1 from l where not sample and public.lead_invited(id, '00000000-0000-0000-0000-00000000000a')$$, '1');
select pg_temp.is('the answers became a home and two vehicles', (select string_agg(a.name, ', ' order by a.name) from public.assets a join public.entities e on e.id = a.entity_id where e.owner::text like '%0a'), 'Home, Vehicle 1, Vehicle 2');
select pg_temp.is('and a business', (select count(*)::text from public.entities where owner::text like '%0a' and kind = 'business'), '1');
select pg_temp.check_as('b', 'not twice', $$select 1 from l where not sample and public.lead_invited(id, '00000000-0000-0000-0000-00000000000a')$$, '0');
select pg_temp.check_as('b', 'and it can no longer be moved', $$update public.leads set status = 'closed' where not sample$$, '0');

-- A stolen password alone.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-00000000000b', 'verified');
select pg_temp.check_as('b', 'without the second step the broker reads none', 'select id from public.leads', '0');

-- The email's claim.
select pg_temp.check_as('b', 'a broker cannot claim the emails', 'select * from public.claim_new_leads()', '42501');
select pg_temp.check_as('s', 'the function sees one is waiting', 'select 1 where public.new_leads_waiting()', '1');
select pg_temp.check_as('0', 'a visitor cannot ask', 'select public.new_leads_waiting()', '42501');
select pg_temp.check_as('s', 'the function claims the one real lead', 'select * from public.claim_new_leads()', '1');
select pg_temp.check_as('s', 'once', 'select * from public.claim_new_leads()', '0');
select pg_temp.check_as('s', 'and reads no table', 'select id from public.leads', '42501');
insert into public.leads (domain, contact_name, contact_email, notified_at) select 'residential', 'n', 'n@person.test', now() - make_interval(mins => n) from generate_series(1, 5) n;
insert into public.leads (domain, contact_name, contact_email) values ('residential', 'late', 'late@person.test');
select pg_temp.check_as('s', 'six emails in an hour is the most, so the next lead waits', 'select * from public.claim_new_leads()', '0');
select pg_temp.check_as('s', 'and the mailbox is not opened', 'select 1 where public.new_leads_waiting()', '0');
update public.leads set notified_at = notified_at - interval '2 hours' where not sample;
select pg_temp.check_as('s', 'and goes out later', 'select * from public.claim_new_leads()', '1');
rollback;
