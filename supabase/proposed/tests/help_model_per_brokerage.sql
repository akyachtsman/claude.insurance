-- Checks for help_model_per_brokerage. Run on a LOCAL copy of the schema only. Every line must start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '9']) w;
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Demo', true), ('20000000-0000-0000-0000-000000000002', 'One', false), ('20000000-0000-0000-0000-000000000003', 'Two', false);
insert into public.profiles (id, full_name, role, brokerage_id) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w, r, ('20000000-0000-0000-0000-00000000000' || b)::uuid
from (values ('a', 'broker', 1), ('b', 'broker', 2), ('c', 'client', 2), ('d', 'underwriter', 2), ('e', 'broker', 3), ('9', 'broker', 2)) v (w, r, b);
-- "9" has a confirmed authenticator and signs in with the password only; "f" has no profile.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
create function pg_temp.check_as(who text, label text, want text, q text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  if who = '0' then set local role anon; else set local role authenticated; end if;
  begin if q ~ '^update' then execute q; get diagnostics n = row_count; got := n::text; else execute q into got; end if; exception when others then got := sqlstate; end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ', wanted ' || coalesce(want, 'null') || ']';
end $$;
\t on
begin;
select pg_temp.check_as('b', 'a new brokerage starts on the default', 'claude-opus-5-6', 'select help_model from public.brokerages');
select pg_temp.check_as(w, 'refused or nothing changed: ' || w, want, $$update public.brokerages set help_model = 'claude-haiku-5-5'$$)
from (values ('a', '0'), ('c', '0'), ('d', '0'), ('9', '0'), ('f', '0'), ('0', '42501')) v (w, want);
select pg_temp.check_as('b', 'a broker sets their own', '1', $$update public.brokerages set help_model = 'claude-haiku-5-5'$$);
select pg_temp.check_as('b', 'and not another brokerage''s', '0', $$update public.brokerages set help_model = 'claude-haiku-5-5' where id = '20000000-0000-0000-0000-000000000003'$$);
select pg_temp.check_as('c', 'their client''s answers follow', 'claude-haiku-5-5', 'select help_model from public.brokerages');
select pg_temp.check_as('e', 'the other brokerage''s do not', 'claude-opus-5-6', 'select help_model from public.brokerages');
select pg_temp.check_as('a', 'nor the demo''s', 'claude-opus-5-6', 'select help_model from public.brokerages');
select pg_temp.check_as('f', 'someone with no brokerage has none', null, 'select help_model from public.brokerages');
select pg_temp.check_as('b', 'a model not on the list is refused', '23514', $$update public.brokerages set help_model = 'claude-opus-3'$$);
select pg_temp.check_as('b', 'no other column: ' || c, '42501', format('update public.brokerages set %s', c)) from unnest(array['name = ''X''', 'demo = false', 'takes_leads = true', 'id = gen_random_uuid()', 'created_at = now()']) c;
rollback;
