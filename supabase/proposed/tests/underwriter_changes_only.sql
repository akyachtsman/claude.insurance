-- Access checks for migrations/20261226011739_underwriter_changes_only.sql. Run on a LOCAL copy of the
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
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 's', 'm', 'claim', 'underwriting');
select pg_temp.check_as('d', 'an underwriter cannot settle a claim', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000002'$$, '0');
select pg_temp.check_as('d', 'nor close one', $$update public.enhancement_requests set status = 'declined' where id = '10000000-0000-0000-0000-000000000002'$$, '0');
select pg_temp.check_as('d', 'they still read both', $$select * from public.enhancement_requests$$, '2');
select pg_temp.check_as('d', 'and approve a change', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000001'$$, '1');
select pg_temp.check_as('c', 'the broker still settles the claim', $$update public.enhancement_requests set status = 'approved' where id = '10000000-0000-0000-0000-000000000002'$$, '1');
rollback;
