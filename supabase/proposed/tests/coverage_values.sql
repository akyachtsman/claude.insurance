-- Access checks for migrations/20261226222340_coverage_values.sql. Run on a LOCAL copy of the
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
insert into public.policies (id, asset_id, line, number, interests) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'HO-123456789', '[["Mortgagee", "Bank · loan 99887766"]]');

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
-- A save by `who`, with the stamp the row has now unless one is given.
create function pg_temp.terms(entries text, seen text default null) returns text language sql as $$
  select format('select public.save_policy_terms(%L, %s, %L) is not null', '50000000-0000-0000-0000-000000000001',
    coalesce(quote_literal(seen), quote_nullable((select terms_checked_at::text from public.policies where id = '50000000-0000-0000-0000-000000000001'))), entries) $$;
create function pg_temp.list(choices text, st text default 'FL', seen text default null) returns text language sql as $$
  select format('select public.save_coverage_checklist(%L, %s, %L) is not null', st,
    coalesce(quote_literal(seen), quote_nullable((select updated_at::text from public.coverage_checklists where state = st and brokerage_id = '20000000-0000-0000-0000-000000000001'))), choices) $$;

\t on
begin;
-- The values
select pg_temp.check_as('c', 'the broker saves values', pg_temp.terms('{"home.dwelling": {"has": true, "value": "$700,000"}, "home.flood": {"has": false, "value": ""}}'), 'true');
select pg_temp.check_as('a', 'the client reads them', $$select terms -> 'home.dwelling' ->> 'value' from public.policies$$, '$700,000');
select pg_temp.check_as('a', 'the client cannot save them', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('a', 'nor write the column', $$with x as (update public.policies set terms = '{}' returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('b', 'another client of the brokerage reads none', $$select count(*) from public.policies$$, '0');
select pg_temp.check_as('b', 'nor saves any', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('d', 'an underwriter cannot save them', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('e', 'nor a broker from elsewhere', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('e', 'who reads none either', $$select count(*) from public.desk_policies$$, '0');
select pg_temp.check_as('f', 'an account with no profile cannot save', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('0', 'nor a visitor', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('9', 'nor a broker who skipped the second step', pg_temp.terms('{}'), '42501');
select pg_temp.check_as('c', 'the broker reads the values', $$select terms -> 'home.flood' ->> 'has' from public.desk_policies$$, 'false');
select pg_temp.check_as('c', 'and still not the lender', $$select count(*) from public.policies$$, '0');
select pg_temp.check_as('c', 'the view has no interests column', $$select interests from public.desk_policies$$, '42703');
select pg_temp.check_as('c', 'nor the whole policy number', $$select number from public.desk_policies$$, '…6789');
select pg_temp.check_as('c', 'a save over a change not seen is refused', pg_temp.terms('{}', '2020-01-01'), 'false');
select pg_temp.check_as('c', 'the values are as they were', $$select count(*) from public.desk_policies, jsonb_object_keys(terms)$$, '2');
select pg_temp.check_as('c', 'the log has one line a value', $$select count(*) || ' by ' || min(staff_name) from public.coverage_log$$, '2 by C');
select pg_temp.check_as('c', 'the same values again are a check', pg_temp.terms('{"home.dwelling": {"has": true, "value": "$700,000"}, "home.flood": {"has": false, "value": ""}}'), 'true');
select pg_temp.check_as('c', 'which is one more line', $$select count(*) || ' ' || count(key) from public.coverage_log$$, '3 2');
select pg_temp.check_as('c', 'a value is taken away', pg_temp.terms('{"home.dwelling": {"has": true, "value": "$700,000"}}'), 'true');
select pg_temp.check_as('c', 'and the log keeps what it was', $$select (was ->> 'has') || ' ' || (became is null) from public.coverage_log where key = 'home.flood' order by id desc limit 1$$, 'false true');
select pg_temp.check_as('a', 'the client cannot read the log', $$select count(*) from public.coverage_log$$, '0');
select pg_temp.check_as('d', 'nor an underwriter', $$select count(*) from public.coverage_log$$, '0');
select pg_temp.check_as('e', 'nor a broker from elsewhere', $$select count(*) from public.coverage_log$$, '0');
select pg_temp.check_as('9', 'nor a broker who skipped the second step', $$select count(*) from public.coverage_log$$, '0');
select pg_temp.check_as('0', 'nor a visitor', $$select count(*) from public.coverage_log$$, '42501');
select pg_temp.check_as('c', 'nobody writes a line by hand', $$with x as (insert into public.coverage_log (brokerage_id, staff_name, state) values ('20000000-0000-0000-0000-000000000001', 'x', 'FL') returning 1) select count(*) from x$$, '42501');
-- What a value may be
select pg_temp.check_as('c', 'a bad value is refused: ' || v, pg_temp.terms(v), '23514') from unnest(array[
  '[]', '{"dwelling": {"has": true, "value": ""}}', '{"home.x": true}', '{"home.x": [{"has": true, "value": ""}]}', '{"home.x": {"value": ""}}', '{"home.x": {"has": true}}', '{"home.x": {"has": "yes", "value": ""}}',
  '{"home.x": {"has": true, "value": 5}}', '{"home.x": {"has": true, "value": "", "by": "me"}}', '{"home.x": {"has": true, "value": "loan 99887766"}}',
  '{"home.x": {"has": true, "value": "' || repeat('x', 121) || '"}}', 'null']) v;
select pg_temp.check_as('c', 'a policy that is not there', $$select public.save_policy_terms('50000000-0000-0000-0000-000000000009', null, '{}')$$, '42501');

-- The checklist
select pg_temp.check_as('c', 'the broker saves the Florida list', pg_temp.list('{"home.mold": false, "home.cyber": true}'), 'true');
select pg_temp.check_as('a', 'a client reads it', $$select state || ' ' || (choices ->> 'home.mold') from public.coverage_checklists$$, 'FL false');
select pg_temp.check_as('d', 'an underwriter reads it', $$select count(*) from public.coverage_checklists$$, '1');
select pg_temp.check_as('e', 'another brokerage does not', $$select count(*) from public.coverage_checklists$$, '0');
select pg_temp.check_as('f', 'nor an account with no profile', $$select count(*) from public.coverage_checklists$$, '0');
select pg_temp.check_as('0', 'nor a visitor', $$select count(*) from public.coverage_checklists$$, '42501');
select pg_temp.check_as('9', 'nor a broker who skipped the second step', $$select count(*) from public.coverage_checklists$$, '0');
select pg_temp.check_as(w, 'nobody else saves it: ' || w, pg_temp.list('{}'), '42501') from unnest(array['a', 'd', 'f', '0', '9']) w;
select pg_temp.check_as('c', 'nor writes the table by hand', $$with x as (update public.coverage_checklists set choices = '{}' returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('c', 'a list not seen is refused', pg_temp.list('{}', 'FL', '2020-01-01'), 'false');
select pg_temp.check_as('c', 'and one believed to be missing', $$select public.save_coverage_checklist('FL', null, '{}') is not null$$, 'false');
select pg_temp.check_as('c', 'California is its own list', pg_temp.list('{"home.mold": true}', 'CA'), 'true');
select pg_temp.check_as('c', 'Florida is as it was', $$select choices ->> 'home.mold' from public.coverage_checklists where state = 'FL'$$, 'false');
select pg_temp.check_as('e', 'another brokerage keeps its own', $$select public.save_coverage_checklist('FL', null, '{"home.mold": true}') is not null$$, 'true');
select pg_temp.check_as('c', 'which changes nothing here', $$select string_agg(state || (choices ->> 'home.mold'), ' ' order by state) from public.coverage_checklists$$, 'CAtrue FLfalse');
select pg_temp.check_as('c', 'its changes are logged', $$select count(*) from public.coverage_log where state is not null$$, '3');
select pg_temp.check_as('c', 'a bad list is refused: ' || v, pg_temp.list(v), '23514') from unnest(array['[]', '{"mold": true}', '{"home.mold": "no"}', '{"home.mold": [true]}']) v;
select pg_temp.check_as('c', 'and a bad state', pg_temp.list('{}', 'Florida'), '23514');

-- After the policy is gone, its lines stay.
delete from public.policies;
select pg_temp.check_as('c', 'the log outlives the policy', $$select count(*) > 0 from public.coverage_log where policy_id is not null$$, 'true');
rollback;
