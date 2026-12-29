-- Access checks for migrations/20261229014631_placements.sql. Run on a LOCAL copy of the schema
-- only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '9']) w;
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001');
-- "9" has a confirmed authenticator and signs in here with the password only; "f" has no profile.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Lake house'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'home', 'Their house');
insert into public.enhancement_requests (id, owner, subject, message, kind) values
  ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'S', 'M', 'change'),
  ('60000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'S', 'M', 'claim'),
  ('60000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'S', 'M', 'change');
insert into public.desk_companies (id, brokerage_id, name, market) values
  ('70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Alder Mutual', 'surplus'),
  ('70000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Theirs', 'standard');
insert into public.desk_underwriters (id, brokerage_id, company_id, name, writes) values
  ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'Una Reed', '{home}'),
  ('80000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'Bo Lark', '{home}'),
  ('80000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', 'Ed Far', '{home}');

-- Runs `q` as one person and compares the rows it touched, or its error code.
create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;
create function pg_temp.is(label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin execute q into got; return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']'; end $$;
create function pg_temp.start(asset text, cover text default 'Homeowners', request text default null) returns text language sql as $$
  select format('insert into public.placements (asset_id, cover, request_id) values (%L, %L, %L)', '40000000-0000-0000-0000-00000000000' || asset, cover, '60000000-0000-0000-0000-00000000000' || request) $$;
create function pg_temp.approach(uw text) returns text language sql as $$
  select format('insert into public.placement_lines (placement_id, underwriter_id) select id, %L from public.placements where cover = ''Homeowners''', '80000000-0000-0000-0000-00000000000' || uw) $$;

\t on
begin;
-- Opening one.
select pg_temp.check_as(w, 'nobody else opens one: ' || w, pg_temp.start('1'), e) from (values ('a', '42501'), ('b', '23503'), ('d', '23503'), ('e', '23503'), ('f', '23503'), ('9', '23503'), ('0', '42501')) r (w, e);
select pg_temp.check_as('c', 'the broker opens one', pg_temp.start('1', 'Homeowners', '1'), '1');
select pg_temp.is('with the client and the name from the asset', $$select owner || ' ' || asset_name || ' ' || brokerage_id from public.placements$$, '00000000-0000-0000-0000-00000000000a Lake house 20000000-0000-0000-0000-000000000001');
select pg_temp.check_as('c', 'not the same cover twice while open', pg_temp.start('1', ' homeowners '), '23505');
select pg_temp.check_as('c', 'another cover, yes', pg_temp.start('1', 'Flood'), '1');
select pg_temp.check_as('c', 'not for another brokerage''s client', pg_temp.start('2'), '23503');
select pg_temp.check_as('c', 'not on a claim', pg_temp.start('1', 'X', '2'), '23503');
select pg_temp.check_as('c', 'nor on another client''s request', pg_temp.start('1', 'X', '3'), '23503');
select pg_temp.check_as('c', 'the client cannot be sent', $$insert into public.placements (asset_id, cover, owner) values ('40000000-0000-0000-0000-000000000001', 'X', '00000000-0000-0000-0000-00000000000b')$$, '42501');
select pg_temp.check_as('c', 'nor moved', $$update public.placements set asset_id = null$$, '42501');

-- Approaching underwriters.
select pg_temp.check_as('c', 'a line for an underwriter on the list', pg_temp.approach('1'), '1');
select pg_temp.is('with their name, company and market', $$select concat_ws(' ', underwriter_name, company_name, market, stage) from public.placement_lines$$, 'Una Reed Alder Mutual surplus ready');
select pg_temp.check_as('c', 'one line for each', pg_temp.approach('1'), '23505');
select pg_temp.check_as('c', 'not another brokerage''s underwriter', pg_temp.approach('2'), '23503');
select pg_temp.check_as('c', 'a name cannot be sent', $$insert into public.placement_lines (placement_id, underwriter_id, company_name) select id, '80000000-0000-0000-0000-000000000003', 'X' from public.placements$$, '42501');
select pg_temp.check_as('c', 'a second underwriter', pg_temp.approach('3'), '1');
create function pg_temp.una(what text) returns text language sql as $$ select 'update public.placement_lines set ' || what || ' where underwriter_name = ''Una Reed''' $$;
select pg_temp.check_as('c', 'sent needs its day', pg_temp.una($$stage = 'sent'$$), '23514');
select pg_temp.check_as('c', 'sent', pg_temp.una($$stage = 'sent', sent_on = '2026-12-01'$$), '1');
select pg_temp.check_as('c', 'quoted needs a premium', pg_temp.una($$stage = 'quoted'$$), '23514');
select pg_temp.check_as('c', 'answered before it was sent is refused', pg_temp.una($$answered_on = '2026-11-01'$$), '23514');
select pg_temp.check_as('c', 'quoted', pg_temp.una($$stage = 'quoted', answered_on = '2026-12-05', premium = 4200, limits = '$1,850,000 dwelling', deductible = '2% hurricane'$$), '1');
select pg_temp.check_as('c', 'declined needs a reason', pg_temp.una($$stage = 'declined'$$), '23514');
select pg_temp.check_as('c', 'declined', pg_temp.una($$stage = 'declined', reason = 'Roof age'$$), '1');
select pg_temp.check_as('c', 'an unknown stage is refused', pg_temp.una($$stage = 'maybe'$$), '23514');
select pg_temp.check_as('c', 'a premium that is not a number is refused', pg_temp.una($$premium = 'NaN'$$), '23514');
select pg_temp.check_as('c', 'the underwriter cannot be swapped', pg_temp.una($$underwriter_id = null$$), '42501');

-- Who sees them. Each person's own reads and writes touch nothing.
select pg_temp.check_as(w, t || ' is empty for ' || w, 'select * from public.' || t, case w when '0' then '42501' else '0' end) from unnest(array['a', 'b', 'd', 'e', 'f', '9', '0']) w, unnest(array['placements', 'placement_lines']) t;
select pg_temp.check_as(w, 'nor changed by ' || w, $$update public.placement_lines set note = 'x'$$, case w when '0' then '42501' else '0' end) from unnest(array['a', 'b', 'd', 'e', 'f', '9', '0']) w;
select pg_temp.check_as(w, 'nor closed by ' || w, $$update public.placements set closed_at = now()$$, case w when '0' then '42501' else '0' end) from unnest(array['a', 'b', 'd', 'e', 'f', '9', '0']) w;
select pg_temp.check_as(w, 'nor deleted by ' || w, $$delete from public.placements$$, case w when '0' then '42501' else '0' end) from unnest(array['a', 'b', 'd', 'e', 'f', '9', '0']) w;
select pg_temp.check_as('c', 'the broker sees both', 'select * from public.placement_lines', '2');
set local role service_role;
do $$ begin perform 1 from public.placements; raise notice 'FAIL the server reads them'; exception when insufficient_privilege then null; end $$;
reset role;

-- What was sent stays.
select pg_temp.check_as('c', 'nobody marks a placement unsent', $$update public.placements set sent_at = null$$, '42501');
select pg_temp.check_as('c', 'the day it was sent cannot be cleared', pg_temp.una($$stage = 'ready', sent_on = null$$), '23514');
select pg_temp.check_as('c', 'nor the line deleted', $$delete from public.placement_lines where underwriter_name = 'Una Reed'$$, '0');
select pg_temp.check_as('c', 'nor its placement', $$delete from public.placements where cover = 'Homeowners'$$, '0');
select pg_temp.check_as('c', 'a line not sent can go', $$delete from public.placement_lines where underwriter_name = 'Bo Lark'$$, '1');
select pg_temp.check_as('c', 'and a placement with nothing sent', $$delete from public.placements where cover = 'Flood'$$, '1');
select pg_temp.check_as('c', 'an underwriter can leave the list', $$delete from public.desk_underwriters where name = 'Una Reed'$$, '1');
select pg_temp.check_as('a', 'and the client can delete the asset', $$delete from public.assets$$, '1');
select pg_temp.is('and the record still names both', $$select asset_name || ' ' || underwriter_name || ' ' || reason from public.placements p join public.placement_lines l on l.placement_id = p.id$$, 'Lake house Una Reed Roof age');
select pg_temp.check_as('c', 'which the broker still reads', 'select * from public.placement_lines', '1');
update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000002' where full_name = 'A';
select pg_temp.is('one cover is still being placed when the client leaves', $$select count(*)::text from public.placements where closed_at is null$$, '1');
select pg_temp.check_as(w, 'a client who left is not read by ' || w, 'select * from public.placements', '0') from unnest(array['c', 'e']) w;
delete from auth.users where email = 'a@example.com';
select pg_temp.is('and an account that is removed takes its records', 'select count(*)::text from public.placement_lines', '0');
select pg_temp.is('row security is on', $$select string_agg(relrowsecurity::text, ' ') from pg_class where relname in ('placements', 'placement_lines')$$, 'true true');
rollback;

-- The client moved while a search was open: the new brokerage can start its own.
begin;
select pg_temp.check_as('c', 'a search is open', pg_temp.start('1'), '1');
update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000002' where full_name = 'A';
select pg_temp.check_as('e', 'the new brokerage starts the same cover', pg_temp.start('1'), '1');
select pg_temp.check_as('e', 'once', pg_temp.start('1'), '23505');
rollback;

-- Two brokers at once: one marks a line sent while the other deletes the placement.
-- Needs two sessions, so these rows are committed; the copy is thrown away after.
create extension if not exists dblink;
insert into public.placements (id, brokerage_id, asset_id, cover) values ('90000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Race');
insert into public.placement_lines (brokerage_id, placement_id, underwriter_id) values ('20000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001');
create function pg_temp.race() returns text language plpgsql as $$
declare got text; w text; conn text := format('host=%s port=%s dbname=%s user=%s', host(inet_server_addr()), inet_server_port(), current_database(), current_user);
begin
  foreach w in array array['sender', 'deleter'] loop
    perform dblink_connect(w, conn);
    perform dblink_exec(w, 'begin');
    perform * from dblink(w, $q$select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal1"}', true)$q$) r (x text);
    perform dblink_exec(w, 'set local role authenticated');
  end loop;
  perform dblink_exec('sender', $q$update public.placement_lines set stage = 'sent', sent_on = '2026-12-01' where placement_id = '90000000-0000-0000-0000-000000000001'$q$);
  perform dblink_send_query('deleter', $q$delete from public.placements where cover = 'Race'$q$);
  perform pg_sleep(0.5);
  got := case dblink_is_busy('deleter') when 1 then 'waited, ' else 'did not wait, ' end;
  perform dblink_exec('sender', 'commit');
  select got || r.x into got from dblink_get_result('deleter') r (x text);
  perform * from dblink_get_result('deleter') r (x text);
  perform dblink_exec('deleter', 'commit');
  perform dblink_disconnect('sender'); perform dblink_disconnect('deleter');
  return got;
end $$;
select pg_temp.is('a delete waits for the send, then deletes nothing', 'select pg_temp.race()', 'waited, DELETE 0');
select pg_temp.is('so the sent line is still there', $$select count(*)::text from public.placement_lines where sent_on is not null$$, '1');
