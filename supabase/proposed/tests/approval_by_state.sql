-- Checks for migrations/20261225230633_approval_by_state.sql (applied). Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
\t on
begin;
insert into public.brokerages (id, name) values ('10000000-0000-0000-0000-000000000001', 'One'), ('10000000-0000-0000-0000-000000000002', 'Two');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000b', 'b@example.com'), ('00000000-0000-0000-0000-00000000000c', 'c@example.com'), ('00000000-0000-0000-0000-00000000000d', 'd@example.com');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000b', 'B', 'broker', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'client', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'broker', '10000000-0000-0000-0000-000000000002');

create function pg_temp.as_user(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-00000000000%s"}', who), true);
  set local role authenticated;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;
select pg_temp.as_user('b', 'a broker adds a company without it', $$insert into public.desk_companies (name, states) values ('Plain', '{CA}')$$, '1');
select case when count(*) filter (where by_state = '{}') = 1 then 'ok   ' else 'FAIL ' end || 'and it holds no answer by state' from public.desk_companies where name = 'Plain';
select pg_temp.as_user('b', 'a broker adds one with answers by state', $$insert into public.desk_companies (name, states, by_state) values ('Alder', '{CA,FL}', '{"CA":{"network":"in","since":"2024","partner":""},"FL":{"network":"none"}}')$$, '1');
select pg_temp.as_user('b', 'and changes them', $$update public.desk_companies set by_state = '{"FL":{"network":"partner","partner":"Birch"}}' where name = 'Alder'$$, '1');
select pg_temp.as_user('b', 'an unknown answer is refused', $$update public.desk_companies set by_state = '{"CA":{"network":"yes"}}' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'a missing answer is refused', $$update public.desk_companies set by_state = '{"CA":{"since":"2024"}}' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'one wrong answer among right ones is refused', $$update public.desk_companies set by_state = '{"CA":{"network":"in"},"FL":{"network":null}}' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'an answer that is not an object is refused', $$update public.desk_companies set by_state = '{"CA":"in"}' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'a key that is not a state code is refused', $$update public.desk_companies set by_state = '{"California":{"network":"in"}}' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'a list is refused', $$update public.desk_companies set by_state = '[]' where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'an oversized note is refused', $$update public.desk_companies set by_state = jsonb_build_object('CA', jsonb_build_object('network', 'in', 'partner', repeat('x', 2100))) where name = 'Alder'$$, '23514');
select pg_temp.as_user('b', 'the brokerage still cannot be sent', $$update public.desk_companies set brokerage_id = '10000000-0000-0000-0000-000000000002' where name = 'Alder'$$, '42501');
select pg_temp.as_user('d', 'another brokerage changes nothing', $$update public.desk_companies set by_state = '{}'$$, '0');
select pg_temp.as_user('c', 'nor does a client', $$update public.desk_companies set by_state = '{}'$$, '0');
select case when count(*) filter (where by_state #>> '{FL,partner}' = 'Birch') = 1 then 'ok   ' else 'FAIL ' end || 'the last good change stands' from public.desk_companies where name = 'Alder';
rollback;
