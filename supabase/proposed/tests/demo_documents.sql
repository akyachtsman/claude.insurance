-- Access checks for 20261229041837_demo_documents.sql. Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'demo@example.com'), ('00000000-0000-0000-0000-00000000000d', 'broker@example.com');
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Demo', true), ('20000000-0000-0000-0000-000000000002', 'Real', false);
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'broker', '20000000-0000-0000-0000-000000000002');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'home', 'Home');
insert into public.policies (id, asset_id, line, number) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'HO-1'),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'Homeowners', 'HO-2');
-- One on file with its file; one started before the rule and never finished; one removed
-- whose file was left behind.
alter table public.policy_documents disable trigger user;
insert into public.policy_documents (id, policy_id, owner, kind, name, file_type, file_path, added_by, filed_at) values
  ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'id_cards', 'On file', 'application/pdf', 'p1/on-file.pdf', '00000000-0000-0000-0000-00000000000c', now()),
  ('60000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'id_cards', 'Started', 'application/pdf', 'p1/started.pdf', '00000000-0000-0000-0000-00000000000c', null);
insert into public.policy_documents (id, policy_id, owner, kind, name, file_type, file_path, added_by, filed_at, removed_at) values
  ('60000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'id_cards', 'Removed', 'application/pdf', 'p1/removed.pdf', '00000000-0000-0000-0000-00000000000c', now(), now());
alter table public.policy_documents enable trigger user;
insert into storage.objects (bucket_id, name) values ('policy-files', 'p1/on-file.pdf'), ('policy-files', 'p1/removed.pdf');

create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  set local role authenticated;
  begin
    if q ~* '^select' then execute q into got;
    else execute q; get diagnostics n = row_count; got := n::text; end if;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.add(policy int) returns text language sql as $$
  select format('insert into public.policy_documents (policy_id, kind, name, file_type) values (''50000000-0000-0000-0000-00000000000%s'', ''id_cards'', ''New'', ''application/pdf'')', policy) $$;

\t on
begin;
select pg_temp.check_as('c', 'the demo broker sees what is on file', 'select count(*) from public.policy_documents', '3');
select pg_temp.check_as('c', 'and can open the file', 'select count(*) from storage.objects where name = ''p1/on-file.pdf''', '1');
select pg_temp.check_as('c', 'the demo broker cannot start a document', pg_temp.add(1), '42501');
select pg_temp.check_as('c', 'nor for another brokerage', pg_temp.add(2), '42501');
select pg_temp.check_as('c', 'nor finish one', 'update public.policy_documents set filed_at = now() where name = ''Started''', '0');
select pg_temp.check_as('c', 'nor remove one', 'update public.policy_documents set removed_at = now()', '0');
select pg_temp.check_as('c', 'nor delete a file', 'delete from storage.objects where bucket_id = ''policy-files''', '0');
select pg_temp.check_as('c', 'nor write over one', 'insert into storage.objects (bucket_id, name) values (''policy-files'', ''p1/on-file.pdf'')', '42501');
select pg_temp.check_as('c', 'nor send the file of one started before', 'insert into storage.objects (bucket_id, name) values (''policy-files'', ''p1/started.pdf'')', '42501');
select pg_temp.check_as('c', 'nor put a file at a made-up address', 'insert into storage.objects (bucket_id, name) values (''policy-files'', ''p1/any.pdf'')', '42501');
select pg_temp.check_as('a', 'the demo client still reads theirs', 'select count(*) from public.policy_documents', '1');
select pg_temp.check_as('a', 'and still adds none', pg_temp.add(1), '42501');
select pg_temp.check_as('d', 'a real broker still starts one', pg_temp.add(2), '1');
select pg_temp.check_as('d', 'sends its file', format('insert into storage.objects (bucket_id, name) values (''policy-files'', %L)', (select file_path from public.policy_documents where name = 'New')), '1');
select pg_temp.check_as('d', 'files it', 'update public.policy_documents set filed_at = now()', '1');
select pg_temp.check_as('d', 'removes it', 'update public.policy_documents set removed_at = now()', '1');
select pg_temp.check_as('d', 'and deletes its file', 'delete from storage.objects where bucket_id = ''policy-files''', '1');
rollback;
