-- Checks for live_signals. Run on a LOCAL copy of the schema only. Every line must start with "ok".
-- a, b  clients of brokerage 1    c its broker    d its underwriter    e broker of brokerage 2, which takes leads
-- f  a client of brokerage 2      8  views a's records                  4  broker of the demo brokerage
update public.brokerages set demo = false, takes_leads = false; -- those the migrations bring
insert into public.brokerages (id, name, demo, takes_leads) values
  ('20000000-0000-0000-0000-000000000001', 'One', false, false), ('20000000-0000-0000-0000-000000000002', 'Two', false, true), ('20000000-0000-0000-0000-000000000003', 'Demo', true, false);
insert into auth.users (id, email, email_confirmed_at) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@test.invalid', now() from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '8', '4']) w;
insert into public.profiles (id, full_name, role, brokerage_id) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, upper(w), r, ('20000000-0000-0000-0000-00000000000' || b)::uuid
from (values ('a', 'client', 1), ('b', 'client', 1), ('c', 'broker', 1), ('d', 'underwriter', 1), ('e', 'broker', 2), ('f', 'client', 2), ('4', 'broker', 3)) v (w, r, b);
insert into public.entities (id, owner, kind, name) select ('10000000-0000-0000-0000-00000000000' || w)::uuid, ('00000000-0000-0000-0000-00000000000' || w)::uuid, 'personal', 'Me' from unnest(array['a', 'b', 'f']) w;
insert into public.assets (id, entity_id, type, name) select ('30000000-0000-0000-0000-00000000000' || w)::uuid, ('10000000-0000-0000-0000-00000000000' || w)::uuid, 'home', 'Home ' || w from unnest(array['a', 'b', 'f']) w;

-- Who was told since the last time this was asked, by the last character of each channel.
create function pg_temp.told(label text, want text) returns text language plpgsql as $$
declare got text;
begin
  select string_agg(distinct split_part(topic, ':', 1) || ' ' || right(topic, 1), ', ') into got from realtime.messages;
  delete from realtime.messages;
  perform set_config('announce.told', '', true);
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ', wanted ' || coalesce(want, 'null') || ']';
end $$;
create function pg_temp.check_as(who text, label text, q text, want text, on_channel text default '') returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  perform set_config('realtime.topic', on_channel, true);
  execute 'set local role ' || case who when '0' then 'anon' else 'authenticated' end;
  begin execute q into got; exception when others then got := sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ', wanted ' || coalesce(want, 'null') || ']';
end $$;
\t on
select pg_temp.check_as('a', 'a names who may view', $$with x as (insert into public.access_grants (email, name) values ('8@test.invalid', 'Eight') returning 1) select count(*) from x$$, '1');
select pg_temp.told('the set-up told everybody, staff of their own profile too', 'client 4, client a, client b, client c, client d, client e, client f, desk 1, desk 2, desk 3');
begin;
update public.assets set name = 'New' where id = '30000000-0000-0000-0000-00000000000a';
update public.assets set name = 'Newer' where id = '30000000-0000-0000-0000-00000000000a';
select case when count(*) = 2 then 'ok   ' else 'FAIL ' end || 'two saves in one transaction tell each channel once [' || count(*) || ']' from realtime.messages;
select case when bool_and(payload = '{"table": "assets"}' and private and event = 'changed') then 'ok   ' else 'FAIL ' end || 'a signal names the table and no more, on a private channel' from realtime.messages;
select pg_temp.told('an asset tells its client and their brokerage, no other', 'client a, desk 1');
update public.entities set name = 'Mine' where owner = '00000000-0000-0000-0000-00000000000f';
select pg_temp.told('an entity, at the other brokerage', 'client f, desk 2');
insert into public.policies (id, asset_id, line, status) values ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', 'Homeowners', 'active');
select pg_temp.told('a policy', 'client a, desk 1');
update public.profiles set reminder_email = not reminder_email where id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.told('a profile', 'client b, desk 1');
select pg_temp.check_as('a', 'a client lists a thing', $$with x as (insert into public.inventory_items (asset_id, name, room) values ('30000000-0000-0000-0000-00000000000a', 'Watch', 'Bedroom') returning 1) select count(*) from x$$, '1');
select pg_temp.told('the home inventory tells the client alone', 'client a');
insert into public.enhancement_requests (id, owner, kind, subject, message) values ('70000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'change', 's', 'm');
select pg_temp.told('a request', 'client a, desk 1');
insert into public.leads (domain, profile, needs, contact_name, contact_email, sample) values ('residential', '{}', '{}', 'L', 'l@example.com', true);
select pg_temp.told('a sample lead tells the demo brokerage', 'desk 3');
insert into public.leads (domain, profile, needs, contact_name, contact_email) values ('residential', '{}', '{}', 'L', 'l@test.invalid');
select pg_temp.told('a real one, the brokerage that takes them', 'desk 2');
update public.access_grants set ended_at = now();
select pg_temp.told('sharing that ends', 'client a, desk 1');
rollback;
begin;
delete from public.policies; delete from public.assets where id = '30000000-0000-0000-0000-00000000000a';
select pg_temp.told('a removed asset', 'client a, desk 1');
rollback;

-- Every table a signed-in person can read either tells, or is named here with why it need not.
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no table is left out: ' || coalesce(string_agg(t.tablename, ', '), 'none')
from pg_tables t where t.schemaname = 'public'
  and exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename and p.cmd in ('SELECT', 'ALL') and p.permissive = 'PERMISSIVE')
  and not exists (select 1 from pg_trigger g where g.tgrelid = ('public.' || quote_ident(t.tablename))::regclass and g.tgname = 'announce')
  -- Settings that change with a deploy, or that only one page shows, to the one who changes them.
  and t.tablename not in ('brokerages', 'help_settings', 'outreach_campaigns', 'rule_settings', 'help_queries');

-- Who may listen, asked as Realtime asks it: can this person read a message on the channel?
begin;
insert into realtime.messages (topic, extension, payload, event, private) values ('any', 'broadcast', '{}', 'x', true);
select pg_temp.check_as(w, w || ' on ' || c || ' of ' || o, 'select count(*) from realtime.messages', want, c || ':' || case c when 'client' then '00000000-0000-0000-0000-00000000000' else '20000000-0000-0000-0000-00000000000' end || o)
from (values ('a', 'client', 'a', '1'), ('a', 'client', 'b', '0'), ('a', 'desk', '1', '0'), ('8', 'client', 'a', '1'), ('8', 'client', 'b', '0'), ('8', 'desk', '1', '0'),
  ('c', 'desk', '1', '1'), ('c', 'desk', '2', '0'), ('c', 'client', 'a', '0'), ('d', 'desk', '1', '1'), ('d', 'desk', '2', '0'), ('e', 'desk', '2', '1'), ('e', 'desk', '1', '0'), ('e', 'client', 'a', '0'),
  ('f', 'client', 'f', '1'), ('f', 'desk', '2', '0'), ('4', 'desk', '3', '1'), ('4', 'desk', '1', '0'), ('0', 'client', 'a', '0'), ('0', 'desk', '1', '0')) v (w, c, o, want);
select pg_temp.check_as('c', 'nobody sends on one', $$with x as (insert into realtime.messages (topic, extension) values ('desk:20000000-0000-0000-0000-000000000001', 'broadcast') returning 1) select count(*) from x$$, '42501', 'desk:20000000-0000-0000-0000-000000000001');
update public.access_grants set ended_at = now();
select pg_temp.check_as('8', 'sharing has ended', 'select count(*) from realtime.messages', '0', 'client:00000000-0000-0000-0000-00000000000a');
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-00000000000c', 'verified');
select pg_temp.check_as('c', 'nor without the second step', 'select count(*) from realtime.messages', '0', 'desk:20000000-0000-0000-0000-000000000001');
rollback;

-- A client's name, over the one the broker saw.
begin;
select pg_temp.check_as('c', 'an older page is refused', $$select public.rename_client('00000000-0000-0000-0000-00000000000a', 'New', 'Older')$$, 'false');
select pg_temp.check_as('c', 'the page as it is now is not', $$select public.rename_client('00000000-0000-0000-0000-00000000000a', 'New', 'A')$$, 'true');
select case when full_name = 'New' then 'ok   ' else 'FAIL ' end || 'and it is saved [' || full_name || ']' from public.profiles where id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check_as(w, w || ' neither renames nor learns the name: ' || seen, format('select public.rename_client(%L, %L, %L)', '00000000-0000-0000-0000-00000000000a', 'X', seen), '42501')
from unnest(array['a', 'b', 'd', 'e', 'f', '0']) w, unnest(array['New', 'Wrong']) seen;
rollback;
