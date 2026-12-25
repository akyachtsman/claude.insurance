-- Checks for 20261225140000_keep_assets_with_policies.sql. Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
\t on
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@example.com');
insert into public.profiles (id, full_name, role) values ('00000000-0000-0000-0000-00000000000a', 'A', 'client') on conflict do nothing;
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'business', 'Cafe');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'With a policy'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'home', 'Without');
insert into public.policies (id, asset_id, line, status) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Home', 'active');

create function pg_temp.check_as_client(label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}', true);
  set local role authenticated;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;
select pg_temp.check_as_client('an asset with a policy stays', $$delete from public.assets where id = '40000000-0000-0000-0000-000000000001'$$, '23503');
select pg_temp.check_as_client('so does the entity that holds it', $$delete from public.entities where id = '30000000-0000-0000-0000-000000000001'$$, '23503');
select pg_temp.check_as_client('an asset without one can be deleted', $$delete from public.assets where id = '40000000-0000-0000-0000-000000000002'$$, '1');
select pg_temp.check_as_client('and so can an entity without one', $$delete from public.entities where id = '30000000-0000-0000-0000-000000000002'$$, '1');
select case when count(*) = 1 then 'ok   ' else 'FAIL ' end || 'the policy is still there' from public.policies where id = '50000000-0000-0000-0000-000000000001';
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'the owner can still remove a person and all they had' from public.policies where id = '50000000-0000-0000-0000-000000000001';
rollback;
