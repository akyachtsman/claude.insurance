-- Access checks for 20261229015251_policy_documents.sql. Run on a LOCAL copy of the schema
-- only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'broker@example.com'), ('00000000-0000-0000-0000-00000000000d', 'under@example.com'),
  ('00000000-0000-0000-0000-00000000000e', 'elsewhere@example.com'), ('00000000-0000-0000-0000-00000000000f', 'noprofile@example.com'),
  ('00000000-0000-0000-0000-000000000009', 'locked@example.com'), ('00000000-0000-0000-0000-000000000008', 'second@example.com'),
  ('00000000-0000-0000-0000-000000000007', 'spouse@example.com');
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000008', 'C2', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001');
-- "9" has a confirmed authenticator; it signs in with the password only unless told otherwise.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'home', 'Home');
insert into public.policies (id, asset_id, line, number) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'HO-1'),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'Homeowners', 'HO-2');

-- Runs `q` as one person and compares the outcome: its one value, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text, aal text default 'aal1') returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', aal)::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    if q ~* '^select' then execute q into got;
    else execute q; get diagnostics n = row_count; got := n::text; end if;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.add(policy int default 1, name text default 'ID card', cols text default '', vals text default '') returns text language sql as $$
  select format('insert into public.policy_documents (policy_id, kind, name, file_type%s) values (''50000000-0000-0000-0000-00000000000%s'', ''id_cards'', %L, ''application/pdf''%s)', cols, policy, name, vals) $$;
-- The newest document's path, read as the owner of the schema.
create function pg_temp.path() returns text language sql security definer as $$ select file_path from public.policy_documents order by added_at desc, id limit 1 $$;
create function pg_temp.up(path text default null) returns text language sql as $$
  select format('insert into storage.objects (bucket_id, name) values (''policy-files'', %L)', coalesce(path, pg_temp.path())) $$;
create function pg_temp.docs() returns text language sql as $$ select 'select count(*) from public.policy_documents' $$;
create function pg_temp.files() returns text language sql as $$ select 'select count(*) from storage.objects where bucket_id = ''policy-files''' $$;
create function pg_temp.file_it() returns text language sql as $$ select 'update public.policy_documents set filed_at = ''2000-01-01''' $$;
create function pg_temp.remove_it() returns text language sql as $$ select 'update public.policy_documents set removed_at = ''2000-01-01''' $$;
create function pg_temp.del() returns text language sql as $$ select 'delete from storage.objects where bucket_id = ''policy-files''' $$;

\t on
begin;
-- Adding a row.
select pg_temp.check_as(w, 'only the client''s broker starts a document: ' || w, pg_temp.add(), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9']) w;
select pg_temp.check_as('c', 'nor for a policy that is not there', pg_temp.add(9), '42501');
select pg_temp.check_as('c', 'a broker cannot choose ' || c, pg_temp.add(1, 'x', ', ' || c, ', ' || v), '42501') from (values
  ('file_path', '''x/y.pdf'''), ('owner', '''00000000-0000-0000-0000-00000000000b'''), ('filed_at', 'now()'), ('added_by', 'null'), ('id', 'gen_random_uuid()')) r (c, v);
select pg_temp.check_as('c', 'a kind that is not listed is refused', replace(pg_temp.add(), 'id_cards', 'passport'), '23514');
select pg_temp.check_as('c', 'a blank name is refused', pg_temp.add(1, '  '), '23514');
select pg_temp.check_as('c', 'a file type that is not listed is refused', replace(pg_temp.add(), 'application/pdf', 'text/html'), '23514');
select pg_temp.check_as('c', 'the broker starts one', pg_temp.add(1, '  ID card  '), '1');
select pg_temp.check_as('c', 'the owner, path and name are set for them',
  $$select (owner::text like '%a') || ' ' || (file_path = policy_id || '/' || id || '.pdf') || ' ' || name || ' ' || (added_by = auth.uid()) from public.policy_documents$$, 'true true ID card true');

-- Putting the file there.
select pg_temp.check_as('a', 'the client does not see an unfinished one', pg_temp.docs(), '0');
select pg_temp.check_as('c', 'it cannot be filed with no file', pg_temp.file_it(), '23514');
select pg_temp.check_as(w, 'nobody else uploads to its place: ' || w, pg_temp.up(), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('c', 'nor its broker anywhere else', pg_temp.up('50000000-0000-0000-0000-000000000001/other.pdf'), '42501');
select pg_temp.check_as('c', 'nor to a path named like the document', pg_temp.up('ID card'), '42501');
select pg_temp.check_as('c', 'its broker uploads the file', pg_temp.up(), '1');
select pg_temp.check_as('a', 'the client cannot open it yet', pg_temp.files(), '0');
select pg_temp.check_as('8', 'another broker cannot finish it', pg_temp.file_it(), '23514');
select pg_temp.check_as(w, 'nor can anyone else: ' || w, pg_temp.file_it(), n) from (values ('a', '0'), ('b', '0'), ('d', '0'), ('e', '0'), ('0', '42501'), ('9', '0')) r (w, n);
select pg_temp.check_as('c', 'its broker finishes it', pg_temp.file_it(), '1');
select pg_temp.check_as('c', 'at the database''s time', 'select filed_at > now() - interval ''1 day'' from public.policy_documents', 'true');
select pg_temp.check_as('c', 'a finished one takes no second file', pg_temp.up(), '42501');

-- Reading.
select pg_temp.check_as('a', 'the client names a spouse', $$insert into public.access_grants (email, name) values ('spouse@example.com', 'S')$$, '1');
select pg_temp.check_as('7', 'who reads the policy', 'select count(*) from public.shared_policies', '1');
select pg_temp.check_as(w, 'documents read by ' || w, pg_temp.docs(), n) from (values
  ('a', '1'), ('b', '0'), ('c', '1'), ('8', '1'), ('d', '0'), ('e', '0'), ('f', '0'), ('0', '42501'), ('9', '0'), ('7', '0')) r (w, n);
select pg_temp.check_as(w, 'files opened by ' || w, pg_temp.files(), n) from (values
  ('a', '1'), ('b', '0'), ('c', '1'), ('8', '1'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('7', '0')) r (w, n);
select pg_temp.check_as('9', 'with the code, a broker with two-step sign-in reads both', $$select (select count(*) from public.policy_documents) || ' ' || (select count(*) from storage.objects)$$, '1 1', 'aal2');

-- Changing and removing.
select pg_temp.check_as('c', 'nobody renames one', $$update public.policy_documents set name = 'x'$$, '42501');
select pg_temp.check_as('c', 'nor deletes the row', 'delete from public.policy_documents', '42501');
select pg_temp.check_as('c', 'nor moves the file', $$update storage.objects set name = 'x' where bucket_id = 'policy-files'$$, '0');
select pg_temp.check_as('c', 'nor deletes the file of one in use', pg_temp.del(), '0');
select pg_temp.check_as(w, 'only the broker removes one: ' || w, pg_temp.remove_it(), n) from (values ('a', '0'), ('b', '0'), ('d', '0'), ('e', '0'), ('7', '0'), ('0', '42501'), ('9', '0')) r (w, n);
select pg_temp.check_as('8', 'another broker of the brokerage can', pg_temp.remove_it(), '1');
select pg_temp.check_as('8', 'and it says who and when', $$select removed_by = auth.uid() and removed_at > now() - interval '1 day' and filed_at is not null from public.policy_documents$$, 'true');
select pg_temp.check_as('a', 'the client loses it at once', pg_temp.docs(), '0');
select pg_temp.check_as('a', 'and the file', pg_temp.files(), '0');
select pg_temp.check_as('c', 'it cannot be put back', 'update public.policy_documents set removed_at = null', '0');
select pg_temp.check_as('a', 'the client cannot delete the file', pg_temp.del(), '0');
select pg_temp.check_as('e', 'nor another brokerage', pg_temp.del(), '0');
select pg_temp.check_as('c', 'the broker can', pg_temp.del(), '1');
select pg_temp.check_as('c', 'a removed one takes no new file', pg_temp.up(), '42501');

-- The limit: 20 that take up room, a removed one's file included until it is deleted.
select count(*) filter (where o like 'ok%') || ' added' from (select pg_temp.check_as('c', 'x', pg_temp.add(1, 'n' || i), '1') o from generate_series(1, 20) i) t;
select pg_temp.check_as('c', 'the 21st is refused', pg_temp.add(), '54000');
select pg_temp.check_as('c', 'another policy is not affected', pg_temp.add(2), '1');
select pg_temp.check_as('c', 'a file goes up for one', (select pg_temp.up(file_path) from public.policy_documents where name = 'n1'), '1');
select pg_temp.check_as('c', 'removing it', $$update public.policy_documents set removed_at = now() where name = 'n1'$$, '1');
select pg_temp.check_as('c', 'frees nothing while its file is there', pg_temp.add(), '54000');
select pg_temp.check_as('c', 'deleting the file', pg_temp.del(), '1');
select pg_temp.check_as('c', 'does', pg_temp.add(), '1');

-- One removed before its file went up.
select pg_temp.check_as('c', 'a document removed unfinished', $$update public.policy_documents set removed_at = now() where name = 'n2'$$, '1');
select pg_temp.check_as('c', 'takes no file', (select pg_temp.up(file_path) from public.policy_documents where name = 'n2'), '42501');

-- The other bucket is as it was.
select pg_temp.check_as('c', 'this bucket''s rules open no other', $$insert into storage.objects (bucket_id, name) values ('request-files', 'x/y')$$, '42501');
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'nothing in the browser roles beyond the grants ' || coalesce(string_agg(grantee || ' ' || privilege_type, ', '), '')
from information_schema.table_privileges where table_name = 'policy_documents' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') and not (grantee = 'authenticated' and privilege_type = 'SELECT');
rollback;
