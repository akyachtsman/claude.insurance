-- Checks for add_client_own_logins. Run on a LOCAL copy of the schema only. Every line must start with "ok".
insert into public.brokerages (id, name) values ('20000000-0000-0000-0000-000000000001', 'One'), ('20000000-0000-0000-0000-000000000002', 'Two');
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@test.invalid', m::jsonb, um::jsonb from (values
  ('a', null, null), ('b', null, null), ('c', null, null), ('d', null, null),
  ('1', null, null), ('2', '{"added_by": "00000000-0000-0000-0000-00000000000b"}', null), ('3', '{"provider": "email"}', '{"added_by": "00000000-0000-0000-0000-00000000000a"}'),
  ('4', '{"added_by": "00000000-0000-0000-0000-00000000000d"}', null), ('5', '{"added_by": "not an id"}', null),
  ('6', '{"added_by": "00000000-0000-0000-0000-00000000000a"}', null), ('7', '{"added_by": "00000000-0000-0000-0000-00000000000c"}', null)) v (w, m, um);
insert into public.profiles (id, full_name, role, brokerage_id) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w, r, ('20000000-0000-0000-0000-00000000000' || b)::uuid
from (values ('a', 'broker', 1), ('b', 'broker', 2), ('c', 'broker', 1), ('d', 'client', 1)) v (w, r, b);
create function pg_temp.adds(label text, w text, want boolean) returns text language plpgsql as $$
declare got boolean;
begin
  set local role service_role;
  got := public.add_client('00000000-0000-0000-0000-00000000000a', w || '@test.invalid', 'N') is not null;
  reset role;
  got := got and exists (select 1 from public.profiles where id::text like '%' || w and brokerage_id::text like '%1' and role = 'client');
  if not want and exists (select 1 from public.profiles where id::text like '%000' || w) then label := 'FAIL has a profile: ' || label; end if;
  return case when got = want then 'ok   ' else 'FAIL ' end || label;
end $$;
\t on
select pg_temp.adds('a login nobody is named for is refused', '1', false);
select pg_temp.adds('one that another brokerage added is refused', '2', false);
select pg_temp.adds('what a person wrote about themselves counts for nothing', '3', false);
select pg_temp.adds('one naming a client of ours is refused', '4', false);
select pg_temp.adds('one naming nobody is refused', '5', false);
select pg_temp.adds('one this broker added is a client', '6', true);
select pg_temp.adds('and one a colleague added', '7', true);
