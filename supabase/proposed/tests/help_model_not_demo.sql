-- Checks for help_model_not_demo. Run on a LOCAL copy of the schema only. Every line must start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c']) w;
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Demo', true), ('20000000-0000-0000-0000-000000000002', 'Private', false);
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'client', '20000000-0000-0000-0000-000000000002');
create function pg_temp.check_as(who text, label text, want text, q text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  set local role authenticated;
  begin execute q; get diagnostics n = row_count; got := n::text; exception when others then got := sqlstate; end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ', wanted ' || want || ']';
end $$;
\t on
begin;
select pg_temp.check_as('a', 'the demo broker reads the model', '1', 'select * from public.help_settings');
select pg_temp.check_as('a', 'and changes nothing', '0', $$update public.help_settings set model = 'claude-haiku-5-5'$$);
select pg_temp.check_as('b', 'a private broker changes it', '1', $$update public.help_settings set model = 'claude-haiku-5-5'$$);
select pg_temp.check_as('c', 'a client does not', '0', $$update public.help_settings set model = 'claude-haiku-5-5'$$);
rollback;
