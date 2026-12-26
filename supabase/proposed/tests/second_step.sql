-- Access checks for migrations/20261226004514_second_step.sql. Run on a LOCAL copy of the schema
-- only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'f1@example.com'), ('00000000-0000-0000-0000-0000000000f2', 'f2@example.com'), ('00000000-0000-0000-0000-0000000000f3', 'f3@example.com');
insert into public.profiles (id, full_name) select id, email from auth.users where email like 'f%';
-- f1 has a confirmed authenticator, f2 none, f3 started and never confirmed one.
insert into auth.mfa_factors (user_id, status) values
  ('00000000-0000-0000-0000-0000000000f1', 'verified'), ('00000000-0000-0000-0000-0000000000f3', 'unverified');
-- f4 is a broker with a confirmed authenticator, in f1's brokerage.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f4', 'staff@example.com');
insert into public.brokerages (id, name) values ('20000000-0000-0000-0000-0000000000f1', 'B');
insert into public.profiles (id, full_name, role) values ('00000000-0000-0000-0000-0000000000f4', 'F4', 'broker');
update public.profiles set brokerage_id = '20000000-0000-0000-0000-0000000000f1' where id::text ~ 'f[14]$';
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-0000000000f4', 'verified');
insert into public.entities (owner, kind, name) select id, 'personal', 'Me' from auth.users where email like 'f%';

create function pg_temp.check_as(who text, aal text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', '00000000-0000-0000-0000-0000000000' || who)
    || case when aal is null then '{}'::jsonb else jsonb_build_object('aal', aal) end)::text, true);
  set local role authenticated;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;

\t on
begin;
select pg_temp.check_as('f1', 'aal1', 'a password alone reads no entities', 'select * from public.entities', '0');
select pg_temp.check_as('f1', 'aal1', 'nor the profile the Help desk checks', 'select * from public.profiles', '0');
select pg_temp.check_as('f1', null, 'a session with no level counts as the first step', 'select * from public.entities', '0');
select pg_temp.check_as('f1', 'aal1', 'a password alone writes nothing', $$insert into public.entities (owner, kind, name) values (auth.uid(), 'business', 'x')$$, '42501');
select pg_temp.check_as('f1', 'aal1', 'nor deletes', 'delete from public.entities', '0');
select pg_temp.check_as('f1', 'aal1', 'nor uploads', $$insert into storage.objects (bucket_id, name) values ('request-files', 'x/y')$$, '42501');
select pg_temp.check_as('f1', 'aal2', 'with the code they read their own', 'select * from public.entities', '1');
select pg_temp.check_as('f1', 'aal2', 'and write', $$insert into public.entities (owner, kind, name) values (auth.uid(), 'business', 'x')$$, '1');
select pg_temp.check_as('f2', 'aal1', 'someone without an authenticator is not affected', 'select * from public.entities', '1');
select pg_temp.check_as('f3', 'aal1', 'nor someone who never finished setting one up', 'select * from public.entities', '1');
select pg_temp.check_as('f2', 'aal2', 'a second step never opens another person''s records', $$select * from public.entities where owner <> auth.uid()$$, '0');
insert into public.assets (id, entity_id, type, name) select '30000000-0000-0000-0000-0000000000f1', id, 'home', 'H' from public.entities where owner::text like '%f1' and kind = 'personal';
insert into public.policies (asset_id, line, number, status) values ('30000000-0000-0000-0000-0000000000f1', 'Home', 'HO-123456', 'active');
select pg_temp.check_as('f4', 'aal1', 'a broker on a password alone reads no client policies', 'select * from public.desk_policies', '0');
select pg_temp.check_as('f4', 'aal1', 'nor their names', 'select * from public.desk_clients', '0');
select pg_temp.check_as('f4', 'aal1', 'nor their brokerage', 'select * from public.brokerages', '0');
select pg_temp.check_as('f4', 'aal2', 'with the code they read the client''s policies', 'select * from public.desk_policies', '1');
select pg_temp.check_as('f4', 'aal2', 'and their names', 'select * from public.desk_clients', '1');
-- Every table a signed-in person can reach has the policy.
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no reachable table is left out ' || coalesce(string_agg(c.relname, ', '), '')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'rule_settings'
  and (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') or has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE'))
  and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'second_step' and p.permissive = 'RESTRICTIVE');
rollback;
