-- Checks for broker_emails. Run on a LOCAL copy of the schema only. Every line must start with "ok".
insert into public.brokerages (id, name, demo, takes_leads) values
  ('20000000-0000-0000-0000-000000000001', 'One', false, false), ('20000000-0000-0000-0000-000000000002', 'Two', false, true),
  ('20000000-0000-0000-0000-000000000003', 'Demo', true, false), ('20000000-0000-0000-0000-000000000004', 'No broker', false, false);
insert into auth.users (id, email, email_confirmed_at, banned_until, deleted_at) values
  ('00000000-0000-0000-0000-00000000000a', 'client1@test.invalid', now(), null, null), ('00000000-0000-0000-0000-00000000000b', 'client2@test.invalid', now(), null, null),
  ('00000000-0000-0000-0000-00000000000c', 'broker1@test.invalid', now(), null, null), ('00000000-0000-0000-0000-00000000000d', 'broker2@test.invalid', now(), null, null),
  ('00000000-0000-0000-0000-00000000000e', 'second1@test.invalid', now(), null, null), ('00000000-0000-0000-0000-00000000000f', 'under1@test.invalid', now(), null, null),
  ('00000000-0000-0000-0000-000000000001', 'unproven@test.invalid', null, null, null), ('00000000-0000-0000-0000-000000000002', 'banned@test.invalid', now(), now() + interval '1 day', null),
  ('00000000-0000-0000-0000-000000000003', 'gone@test.invalid', now(), null, now()), ('00000000-0000-0000-0000-000000000004', 'demobroker@test.invalid', now(), null, null),
  ('00000000-0000-0000-0000-000000000005', 'democlient@test.invalid', now(), null, null), ('00000000-0000-0000-0000-000000000006', 'client4@test.invalid', now(), null, null);
insert into public.profiles (id, full_name, role, brokerage_id, created_at) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w, r, ('20000000-0000-0000-0000-00000000000' || b)::uuid, '2026-01-01'::timestamptz + n * interval '1 day'
from (values ('a', 'client', 1, 1), ('b', 'client', 2, 2), ('c', 'broker', 1, 3), ('d', 'broker', 2, 4), ('e', 'broker', 1, 5), ('f', 'underwriter', 1, 6),
  ('1', 'broker', 1, 7), ('2', 'broker', 1, 8), ('3', 'broker', 1, 9), ('4', 'broker', 3, 10), ('5', 'client', 3, 11), ('6', 'client', 4, 12)) v (w, r, b, n);
insert into public.enhancement_requests (id, owner, kind, subject, message) select ('70000000-0000-0000-0000-00000000000' || w)::uuid, ('00000000-0000-0000-0000-00000000000' || w)::uuid, 'change', 's', 'm' from unnest(array['a', 'b', '5', '6', 'c']) w;
create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', case when length(who) = 1 then json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text else '' end, true);
  execute 'set local role ' || case who when 'server' then 'service_role' when 'visitor' then 'anon' else 'authenticated' end;
  begin execute q into got; exception when others then got := sqlstate; end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ', wanted ' || coalesce(want, 'null') || ']';
end $$;
\t on
select pg_temp.check_as('server', label, format('select public.request_broker_emails(%L)::text', ('70000000-0000-0000-0000-00000000000' || w)::uuid), want) from (values
  ('a', 'both brokers of the client''s brokerage, and none who is unproven, banned or gone', '{"demo": false, "emails": ["broker1@test.invalid", "second1@test.invalid"]}'),
  ('b', 'the other brokerage''s client reaches only its own broker', '{"demo": false, "emails": ["broker2@test.invalid"]}'),
  ('5', 'the demo is marked, with no address', '{"demo": true, "emails": []}'),
  ('6', 'a brokerage with no broker has none, not another''s', '{"demo": false, "emails": []}'),
  ('c', 'a request that is not a client''s has no answer', null), ('9', 'nor one that does not exist', null)) v (w, label, want);
select pg_temp.check_as('server', 'leads go to the brokerage that takes them', 'select public.lead_broker_emails()::text', '{broker2@test.invalid}');
begin;
update public.brokerages set takes_leads = false;
select pg_temp.check_as('server', 'and to nobody when none does', 'select public.lead_broker_emails()::text', null);
rollback;
begin;
insert into auth.users (id, email) select ('00000000-0000-0000-0001-0000000000' || lpad(n::text, 2, '0'))::uuid, 'many' || n || '@test.invalid' from generate_series(1, 15) n;
insert into public.profiles (id, full_name, role, brokerage_id) select id, 'M', 'broker', '20000000-0000-0000-0000-000000000002' from auth.users where email like 'many%';
select pg_temp.check_as('server', 'ten at most', 'select cardinality(public.lead_broker_emails())', '10');
rollback;
select pg_temp.check_as(w, w || ' calls neither: ' || q, 'select ' || q, '42501')
from unnest(array['a', 'c', 'd', 'f', 'visitor']) w, unnest(array['public.request_broker_emails(''70000000-0000-0000-0000-00000000000a'')', 'public.lead_broker_emails()', 'private.broker_emails(''20000000-0000-0000-0000-000000000001'')']) q;
select pg_temp.check_as('server', 'the server asks by request, never by brokerage', 'select private.broker_emails(''20000000-0000-0000-0000-000000000001'')', '42501');
