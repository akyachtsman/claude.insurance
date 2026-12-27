-- Access checks for migrations/20261227200813_policy_reads.sql. Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'broker@example.com'), ('00000000-0000-0000-0000-00000000000d', 'under@example.com'),
  ('00000000-0000-0000-0000-00000000000e', 'elsewhere@example.com'), ('00000000-0000-0000-0000-00000000000f', 'noprofile@example.com'),
  ('00000000-0000-0000-0000-000000000009', 'locked@example.com');
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001');
-- "9" has a confirmed authenticator and signs in here with the password only.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home');
insert into public.policies (id, asset_id, line, number, interests, effective_date, renewal_date, premium_amount, premium_period) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'HO-123456789', '[["Mortgagee", "Bank · loan 99887766"]]', '2026-01-05', '2027-01-05', 2100, 'yr');

-- Runs `q` as one person and compares the outcome: its one value, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    execute q into got;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
-- A save of the record, with the stamp the row has now unless one is given.
create function pg_temp.save(facts text, terms text default '{"home.dwelling": {"has": true, "value": "$700,000"}}', seen text default null) returns text language sql as $$
  select format('select public.save_policy_record(%L, %s, %L, %s) is not null', '50000000-0000-0000-0000-000000000001',
    coalesce(quote_literal(seen), quote_nullable((select terms_checked_at::text from public.policies where id = '50000000-0000-0000-0000-000000000001'))), terms, facts) $$;
create function pg_temp.facts() returns text language sql as $$ select 'select concat_ws('' '', effective_date, renewal_date, premium_amount, premium_period) from public.desk_policies' $$;

\t on
begin;
select pg_temp.check_as('c', 'covers alone leave the dates and premium', pg_temp.save('null, null, null, null'), 'true');
select pg_temp.check_as('c', 'as they were', pg_temp.facts(), '2026-01-05 2027-01-05 2100 yr');
select pg_temp.check_as('c', 'the broker saves a new term', pg_temp.save($$'2027-01-05', '2028-01-05', 2410.5, null$$), 'true');
select pg_temp.check_as('c', 'which the desk shows', pg_temp.facts(), '2027-01-05 2028-01-05 2410.5 yr');
select pg_temp.check_as('a', 'and the client', $$select premium_amount from public.policies$$, '2410.5');
select pg_temp.check_as('c', 'one log line for each change', $$select string_agg(key, ' ' order by key) from public.coverage_log where key like 'policy.%'$$, 'policy.effective_date policy.premium_amount policy.renewal_date');
select pg_temp.check_as('c', 'with what it was', $$select (was #>> '{}') || ' to ' || (became #>> '{}') || ' by ' || staff_name from public.coverage_log where key = 'policy.premium_amount'$$, '2100 to 2410.5 by C');
select pg_temp.check_as(w, 'nobody else saves it: ' || w, pg_temp.save($$'2030-01-01', '2031-01-01', 1, 'mo'$$), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9']) w;
select pg_temp.check_as('c', 'a save over a change not seen is refused', pg_temp.save($$'2030-01-01', '2031-01-01', 1, 'mo'$$, '{}', '2020-01-01'), 'false');
select pg_temp.check_as('c', 'refused: ' || f, pg_temp.save(f, '{}'), e) from (values
  ($$null, '2026-01-01', null, null$$, '22023'), ($$'2029-01-01', null, null, null$$, '22023'), ($$null, null, -1, null$$, '22023'),
  ($$null, null, 'NaN', null$$, '22023'), ($$null, null, 100000000, null$$, '22023'), ($$null, null, null, 'week'$$, '23514')) r (f, e);
select pg_temp.check_as('c', 'a refused save keeps the covers too', $$select terms -> 'home.dwelling' ->> 'value' from public.desk_policies$$, '$700,000');
select pg_temp.check_as('c', 'and the dates', pg_temp.facts(), '2027-01-05 2028-01-05 2410.5 yr');
select pg_temp.check_as('c', 'a bad value is still refused', pg_temp.save('null, null, null, null', '{"home.x": {"has": true, "value": "loan 99887766"}}'), '23514');

-- The count of reads is the server's alone.
select pg_temp.check_as(w, 'policy_reads is closed to ' || w, $$select count(*) from public.policy_reads$$, '42501') from unnest(array['a', 'c', 'd', '0']) w;
select pg_temp.check_as('c', 'nor written', $$with x as (insert into public.policy_reads (staff) values ('00000000-0000-0000-0000-00000000000c') returning 1) select count(*) from x$$, '42501');
set local role service_role;
insert into public.policy_reads (staff) values ('00000000-0000-0000-0000-00000000000c');
select case when count(*) = 1 then 'ok   ' else 'FAIL ' end || 'the server counts one' from public.policy_reads;
delete from public.policy_reads;
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'and hands it back' from public.policy_reads;
reset role;
select case when relrowsecurity then 'ok   ' else 'FAIL ' end || 'row security is on' from pg_class where oid = 'public.policy_reads'::regclass;
rollback;
