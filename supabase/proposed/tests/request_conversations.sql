-- Access checks for migrations/20261225184249_request_conversations.sql. Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'broker@example.com'), ('00000000-0000-0000-0000-00000000000d', 'under@example.com');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000e', 'elsewhere@example.com');
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002');

-- Runs `q` as one person and compares the outcome: a row count, or an error code.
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

\t on
begin;
insert into public.enhancement_requests (id, owner, subject, message, kind, status) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 's', 'm', 'change', 'underwriting'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 's', 'm', 'claim', 'underwriting'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 's', 'm', 'change', 'broker_review');
\set r1 '10000000-0000-0000-0000-000000000001'
select pg_temp.check_as('a', 'a client sends a claim', $$insert into public.enhancement_requests (owner, subject, message, kind) values (auth.uid(), 's', 'm', 'claim')$$, '1');
select pg_temp.check_as('a', 'an unknown kind is refused', $$insert into public.enhancement_requests (owner, subject, message, kind) values (auth.uid(), 's', 'm', 'x')$$, '23514');
select pg_temp.check_as('c', 'a broker cannot change the kind', $$update public.enhancement_requests set kind = 'claim' where id = '10000000-0000-0000-0000-000000000001'$$, '42501');
select pg_temp.check_as('c', 'a broker cannot approve a change', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000003'$$, '42501');
select pg_temp.check_as('c', 'nor take back one with the underwriter', $$update public.enhancement_requests set status = 'broker_review' where id = '10000000-0000-0000-0000-000000000001'$$, '42501');
select pg_temp.check_as('e', 'a broker elsewhere cannot finish a claim', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000002'$$, '0');
select pg_temp.check_as('c', 'a broker can finish a claim', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000002'$$, '1');
select pg_temp.check_as('c', 'nor reopen it', $$update public.enhancement_requests set status = 'broker_review' where id = '10000000-0000-0000-0000-000000000002'$$, '0');
select pg_temp.check_as('a', 'a client cannot finish their claim', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000002'$$, '0');
select pg_temp.check_as('a', 'the owner writes', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000001', 'hello')$$, '1');
select pg_temp.check_as('c', 'the broker replies', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000001', 'reply')$$, '1');
select pg_temp.check_as('d', 'the underwriter replies', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000001', 'reply')$$, '1');
select pg_temp.check_as('b', 'another client cannot write', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000001', 'x')$$, '42501');
select pg_temp.check_as('b', 'another client reads nothing', $$select * from public.request_messages$$, '0');
select pg_temp.check_as('e', 'a broker elsewhere reads nothing', $$select * from public.request_messages$$, '0');
select pg_temp.check_as('d', 'an underwriter cannot write before it reaches them', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000003', 'x')$$, '42501');
select pg_temp.check_as('a', 'the owner reads all three', $$select * from public.request_messages$$, '3');
select pg_temp.check_as('0', 'a visitor is refused', $$select * from public.request_messages$$, '42501');
select pg_temp.check_as('a', 'the role cannot be sent', $$insert into public.request_messages (request_id, body, author_role) values ('10000000-0000-0000-0000-000000000001', 'x', 'broker')$$, '42501');
select pg_temp.check_as('a', 'the author cannot be sent', $$insert into public.request_messages (request_id, body, author) values ('10000000-0000-0000-0000-000000000001', 'x', '00000000-0000-0000-0000-00000000000c')$$, '42501');
select pg_temp.check_as('a', 'an empty message is refused', $$insert into public.request_messages (request_id, body) values ('10000000-0000-0000-0000-000000000001', '  ')$$, '23514');
select pg_temp.check_as('a', 'a file of another request is refused', $$insert into public.request_messages (request_id, file_path, file_name) values ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003/x.pdf', 'x.pdf')$$, '23514');
select pg_temp.check_as('a', 'a message cannot be edited', $$update public.request_messages set body = 'x'$$, '42501');
select pg_temp.check_as('a', 'a message cannot be deleted', $$delete from public.request_messages$$, '42501');
select set_config('storage.operation', 'object.upload', true) is not null as set \gset
select pg_temp.check_as('a', 'the owner uploads', $$insert into storage.objects (bucket_id, name) values ('request-files', '10000000-0000-0000-0000-000000000001/u/x.pdf')$$, '1');
select pg_temp.check_as('b', 'another client cannot upload there', $$insert into storage.objects (bucket_id, name) values ('request-files', '10000000-0000-0000-0000-000000000001/u/y.pdf')$$, '42501');
select pg_temp.check_as('a', 'a file outside a request folder is refused', $$insert into storage.objects (bucket_id, name) values ('request-files', 'y.pdf')$$, '42501');
select pg_temp.check_as('c', 'the broker reads the file', $$select * from storage.objects$$, '1');
select pg_temp.check_as('b', 'another client cannot read it', $$select * from storage.objects$$, '0');
select pg_temp.check_as('0', 'a visitor cannot read it', $$select * from storage.objects$$, '0');
select pg_temp.check_as('a', 'a sent file cannot be deleted', $$delete from storage.objects$$, '0');
select case when string_agg(author_role, ',' order by body, author_role) = 'client,broker,underwriter' then 'ok   ' else 'FAIL ' end || 'roles are stamped from the profile' from public.request_messages;
rollback;
