-- Access checks for migrations/20261229023915_desk_records.sql. Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
insert into auth.users (id, email, last_sign_in_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid', now()), ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid', null),
  ('00000000-0000-0000-0000-00000000000c', 'broker@test.invalid', now()), ('00000000-0000-0000-0000-00000000000d', 'under@test.invalid', null),
  ('00000000-0000-0000-0000-00000000000e', 'elsewhere@test.invalid', null), ('00000000-0000-0000-0000-00000000000f', 'new@test.invalid', null),
  ('00000000-0000-0000-0000-000000000009', 'locked@test.invalid', null), ('00000000-0000-0000-0000-000000000008', 'demo@example.com', null),
  ('00000000-0000-0000-0000-000000000007', 'democlient@example.com', null);
-- "f" is a login that "c" added and that is no client yet.
update auth.users set raw_app_meta_data = '{"added_by": "00000000-0000-0000-0000-00000000000c"}' where id = '00000000-0000-0000-0000-00000000000f';
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Ours', false), ('20000000-0000-0000-0000-000000000002', 'Elsewhere', false),
  ('20000000-0000-0000-0000-000000000003', 'Published', true);
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000008', 'P', 'broker', '20000000-0000-0000-0000-000000000003'),
  ('00000000-0000-0000-0000-000000000007', 'Q', 'client', '20000000-0000-0000-0000-000000000003');
-- "9" has a confirmed authenticator and signs in here with the password only.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'A'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'personal', 'B'),
  ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000007', 'personal', 'Q');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'home', 'Not ours'),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'home', 'Demo home');

create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin
  -- The server's key names a role and no person.
  perform set_config('request.jwt.claims', case when who = 's' then '{"role": "service_role"}'
    else json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text end, true);
  execute 'set local role ' || case when who = '0' then 'anon' when who = 's' then 'service_role' else 'authenticated' end;
  begin
    execute q into got;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.add(id int, entity text, asset text, policy text, client text default 'a') returns text language sql as $$
  select format('select public.add_client_record(%L, %L, %s, %s, %s) is not null', '00000000-0000-0000-0000-00000000000' || client,
    '50000000-0000-0000-0000-00000000000' || id, quote_nullable(entity), quote_nullable(asset), quote_nullable(policy)) $$;
create function pg_temp.edit(changes text) returns text language sql as $$
  select format('select public.change_policy(%L, %L)', '50000000-0000-0000-0000-000000000001', changes) $$;
create function pg_temp.cover(seen text, facts text) returns text language sql as $$
  select format('select public.save_policy_cover(%L, %s, %L, %L) is not null', '50000000-0000-0000-0000-000000000001', seen,
    '{"home.flood": {"has": false, "value": ""}}', facts) $$;

\t on
begin;
\set home '{"id": "40000000-0000-0000-0000-000000000001"}'
\set me '{"id": "30000000-0000-0000-0000-000000000001"}'
\set pol '{"line": "Homeowners (HO-3)", "carrier": " Gulf Mutual ", "number": "HO-123456789", "effective_date": "2026-05-01", "renewal_date": "2027-05-01", "premium_amount": 2400, "premium_period": "yr", "interests": [["Loan", "99887766"]], "status": "cancelled"}'

-- ── Adding ──
select pg_temp.check_as(w, 'nobody else adds a policy: ' || w, pg_temp.add(1, null, :'home', :'pol'), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('8', 'nor the published demo broker to its own client', pg_temp.add(1, null, '{"id": "40000000-0000-0000-0000-000000000003"}', :'pol', '7'), '42501');
select pg_temp.check_as('c', 'the broker adds one', pg_temp.add(1, null, :'home', :'pol'), 'true');
select pg_temp.check_as('a', 'the client reads it, trimmed and active, with no lender', $$select concat_ws(' ', carrier, number, status, effective_date, premium_amount::int, interests, documents) from public.policies$$, 'Gulf Mutual HO-123456789 active 2026-05-01 2400 [] []');
select pg_temp.check_as('c', 'the desk shows four characters', 'select number from public.desk_policies', '…6789');
select pg_temp.check_as('c', 'it is in the log', $$select key || ' ' || (became ->> 'number') || ' ' || staff_name from public.coverage_log$$, 'policy.added 6789 C');
select pg_temp.check_as('c', 'the same form sent twice adds it once', pg_temp.add(1, null, :'home', :'pol'), '23505');
select pg_temp.check_as('c', 'not to another client''s asset', pg_temp.add(2, null, '{"id": "40000000-0000-0000-0000-000000000002"}', :'pol'), '42501');
select pg_temp.check_as('c', 'nor to another brokerage''s client', pg_temp.add(2, null, '{"id": "40000000-0000-0000-0000-000000000002"}', :'pol', 'b'), '42501');
select pg_temp.check_as('c', 'nor a new asset under another client''s entity', pg_temp.add(2, '{"id": "30000000-0000-0000-0000-000000000002"}', '{"type": "auto", "name": "Car"}', null), '42501');
select pg_temp.check_as('c', 'an asset alone', pg_temp.add(3, :'me', '{"type": "auto", "name": " Car ", "meta": "Car, truck or SUV", "value": 30000, "attrs": {"uw": {"state": "FL"}}}', null), 'true');
select pg_temp.check_as('a', 'the client has it', $$select concat_ws(' ', name, value, attrs) from public.assets where id = '50000000-0000-0000-0000-000000000003'$$, 'Car 30000 {"uw": {"state": "FL"}}');
select pg_temp.check_as('c', 'a new company, its asset and its policy together', pg_temp.add(4, '{"kind": "business", "name": "Cafe LLC", "subtype": "LLC"}', '{"type": "business", "name": "Cafe"}', :'pol'), 'true');
select pg_temp.check_as('a', 'filed under it', $$select e.name || ' ' || a.name from public.policies p join public.assets a on a.id = p.asset_id join public.entities e on e.id = a.entity_id where p.id = '50000000-0000-0000-0000-000000000004'$$, 'Cafe LLC Cafe');
select pg_temp.check_as('c', 'a refused policy leaves no company behind', pg_temp.add(5, '{"kind": "business", "name": "Ghost LLC"}', '{"type": "business", "name": "Ghost"}', '{"line": "BOP"}'), '22023');
select pg_temp.check_as('a', 'none', $$select count(*) from public.entities where name = 'Ghost LLC'$$, '0');
select pg_temp.check_as('c', 'refused: ' || coalesce(p, a, 'nothing to add'), pg_temp.add(6, e, a, p), w) from (values
  (null, :'home', '{"line": "Auto", "carrier": "X", "effective_date": "2027-01-01", "renewal_date": "2026-01-01"}', '22023'),
  (null, :'home', '{"line": "Auto", "carrier": "X", "premium_amount": -1}', '22023'), (null, :'home', '{"line": "Auto", "carrier": "X", "premium_amount": "NaN"}', '22023'),
  (null, :'home', '{"line": "Auto", "carrier": "X", "premium_period": "week"}', '23514'), (null, :'home', '{"line": " ", "carrier": "X"}', '22023'),
  (null, :'home', null, '22023'), (:'me', '{"type": "home", "name": " "}', null, '22023'), (:'me', '{"type": "home", "name": "H", "value": -5}', null, '22023'),
  (:'me', '{"type": "home", "name": "H", "attrs": []}', null, '22023'), ('{"kind": "personal", "name": "Second me"}', '{"type": "home", "name": "H"}', null, '22023'),
  (null, '{"type": "home", "name": "H"}', null, '22023'), (:'me', null, :'pol', '22023')) r (e, a, p, w);
select pg_temp.check_as(w, 'policies stay closed to a direct write: ' || w, $$with x as (insert into public.policies (asset_id, line) values ('40000000-0000-0000-0000-000000000001', 'x') returning 1) select count(*) from x$$, '42501') from unnest(array['a', 'c', '0']) w;

-- ── Correcting ──
select pg_temp.check_as(w, 'nobody else corrects it: ' || w, pg_temp.edit('{"carrier": {"was": "Gulf Mutual", "now": "X"}}'), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('c', 'the broker does', pg_temp.edit('{"carrier": {"was": "Gulf Mutual", "now": " Gulf Mutual Ins "}, "number": {"was": "…6789", "now": "HO-555554321"}, "premium_amount": {"was": 2400, "now": 2500.5}, "status": {"was": "active", "now": "cancelled"}, "form": {"was": null, "now": "HO-3"}}'), 'true');
select pg_temp.check_as('a', 'the client sees it', $$select concat_ws(' ', carrier, number, premium_amount, status, form, line, effective_date) from public.policies where id::text like '%1'$$, 'Gulf Mutual Ins HO-555554321 2500.5 cancelled HO-3 Homeowners (HO-3) 2026-05-01');
select pg_temp.check_as('c', 'the log has no whole number', $$select string_agg(concat_ws(' ', key, was, became), ', ' order by key) from public.coverage_log where key in ('policy.number', 'policy.carrier')$$, 'policy.carrier "Gulf Mutual" "Gulf Mutual Ins", policy.number "…6789" "…4321"');
select pg_temp.check_as('c', 'nor over a number not seen, though both end alike', pg_temp.edit('{"number": {"was": "…4321", "now": "FL-777774321"}}'), 'false');
select pg_temp.check_as('c', 'the change seen, it is saved', pg_temp.edit(format('{"number": {"was": "…4321", "seen": %s, "now": "FL-777774321"}}', (select max(id) from public.coverage_log where key = 'policy.number'))), 'true');
select pg_temp.check_as('c', 'a change over one not seen is refused', pg_temp.edit('{"carrier": {"was": "Gulf Mutual", "now": "Y"}}'), 'false');
select pg_temp.check_as('c', 'refused: ' || c, pg_temp.edit(c), '22023') from unnest(array[
  '{"interests": {"was": [], "now": [["Loan", "1"]]}}', '{"asset_id": {"was": "40000000-0000-0000-0000-000000000001", "now": "40000000-0000-0000-0000-000000000002"}}',
  '{"status": {"was": "cancelled", "now": "maybe"}}', '{"carrier": {"was": "Gulf Mutual Ins", "now": ""}}', '{"renewal_date": {"was": "2027-05-01", "now": "2026-01-01"}}']) c;

-- ── Record cover, opened before those corrections ──
select pg_temp.check_as(w, 'nobody else records its cover: ' || w, pg_temp.cover('null', '{}'), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('c', 'a premium corrected since is not overwritten', pg_temp.cover('null', '{"premium_amount": {"was": 2400, "now": 2200}}'), 'false');
select pg_temp.check_as('c', 'and no cover was saved', $$select terms_checked_at is null from public.desk_policies where id::text like '5%1'$$, 'true');
select pg_temp.check_as('c', 'only the dates and the premium', pg_temp.cover('null', '{"carrier": {"was": "Gulf Mutual Ins", "now": "X"}}'), '22023');
select pg_temp.check_as('c', 'nor covers typed for another insurer', pg_temp.cover('null', '{"carrier": {"was": "Gulf Mutual"}}'), 'false');
select pg_temp.check_as('c', 'the premium on file, it is saved', pg_temp.cover('null', '{"line": {"was": "Homeowners (HO-3)"}, "carrier": {"was": "Gulf Mutual Ins"}, "premium_amount": {"was": 2500.5, "now": 2600}}'), 'true');
select pg_temp.check_as('a', 'with the cover', $$select premium_amount || ' ' || terms::text || ' ' || effective_date from public.policies where id::text like '5%1'$$, '2600 {"home.flood": {"has": false, "value": ""}} 2026-05-01');
select pg_temp.check_as('c', 'covers saved since are not overwritten', pg_temp.cover('null', '{}'), 'false');

-- ── Clients ──
select pg_temp.check_as(w, 'may add clients: ' || w || ' ' || r, 'select public.may_add_clients()', r) from (values ('c', 'true'), ('a', 'false'), ('d', 'false'), ('9', 'false'), ('8', 'false'), ('f', 'false'), ('0', '42501')) v (w, r);
select pg_temp.check_as(w, 'add_client is the server''s alone: ' || w, $$select public.add_client('00000000-0000-0000-0000-00000000000c', 'new@test.invalid', 'New')$$, '42501') from unnest(array['a', 'c', '0']) w;
select pg_temp.check_as('s', 'not for ' || b, format($$select public.add_client('00000000-0000-0000-0000-00000000000%s', 'new@test.invalid', 'New')$$, b), '42501') from unnest(array['a', 'd', 'f', '8']) b;
select pg_temp.check_as('s', 'no name', $$select public.add_client('00000000-0000-0000-0000-00000000000c', 'new@test.invalid', ' ')$$, '22023');
select pg_temp.check_as('s', 'no login', $$select public.add_client('00000000-0000-0000-0000-00000000000c', 'nobody@test.invalid', 'N')$$, '22023');
select pg_temp.check_as('s', 'a client is added', $$select public.add_client('00000000-0000-0000-0000-00000000000c', ' NEW@test.invalid', ' New Person ') ->> 'id'$$, '00000000-0000-0000-0000-00000000000f');
select pg_temp.check_as('s', 'an address in use is not taken over: ' || e, format($$select public.add_client('00000000-0000-0000-0000-00000000000c', %L, 'X') is null$$, e), 'true') from unnest(array['new@test.invalid', 'b@test.invalid', 'broker@test.invalid']) e;
select pg_temp.check_as('f', 'the new client has a Me', $$select kind || ' ' || name from public.entities$$, 'personal New Person');
select pg_temp.check_as('c', 'the broker sees who has signed in', $$select string_agg(email || ' ' || joined, ', ' order by email) from public.desk_client_logins$$, 'a@test.invalid true, new@test.invalid false');
select pg_temp.check_as(w, 'nobody else sees a login: ' || w, 'select count(*) from public.desk_client_logins', '0') from unnest(array['a', 'd', '9', 'f', '8']) w;
select pg_temp.check_as('0', 'nor a visitor', 'select count(*) from public.desk_client_logins', '42501');
select pg_temp.check_as(w, 'nobody else renames a client: ' || w, $$select public.rename_client('00000000-0000-0000-0000-00000000000a', 'X')$$, '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('c', 'a blank name is refused', $$select public.rename_client('00000000-0000-0000-0000-00000000000a', ' ')$$, '22023');
select pg_temp.check_as('c', 'the broker does', $$select public.rename_client('00000000-0000-0000-0000-00000000000a', ' Ana ')::text$$, null);
select pg_temp.check_as('c', 'the client and their Me', $$select (select full_name from public.desk_clients where id::text like '%a') || ' ' || name from public.entities where owner::text like '%a' and kind = 'personal'$$, 'Ana Ana');
select pg_temp.check_as('c', 'nobody else', $$select string_agg(full_name, ', ' order by full_name) from public.desk_clients$$, 'Ana, New Person');
select pg_temp.check_as(w, 'nobody marks a brokerage: ' || w, $$with x as (update public.brokerages set demo = false where demo returning 1) select count(*) from x$$, '42501') from unnest(array['c', '8']) w;
rollback;
