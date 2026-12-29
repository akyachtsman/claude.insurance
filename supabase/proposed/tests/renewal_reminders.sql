-- Checks for migrations/20261227195119_renewal_reminders.sql (applied). Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
\t on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'c@example.com');
insert into public.profiles (id, full_name, role) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client'), ('00000000-0000-0000-0000-00000000000b', 'B', 'client'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker');
insert into public.entities (id, owner, kind, name)
  select ('20000000-0000-0000-0000-00000000000' || x)::uuid, ('00000000-0000-0000-0000-00000000000' || x)::uuid, 'personal', x from unnest('{a,b,c}'::text[]) x;
insert into public.assets (id, entity_id, type, name)
  select ('30000000-0000-0000-0000-00000000000' || x)::uuid, ('20000000-0000-0000-0000-00000000000' || x)::uuid, 'home', x from unnest('{a,b,c}'::text[]) x;

create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function pg_temp.pol(n int, who text, days int, status text default 'active', starts int default -100) returns void language sql as $$
  insert into public.policies (id, asset_id, line, carrier, status, effective_date, renewal_date)
  values (format('40000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid, ('30000000-0000-0000-0000-00000000000' || who)::uuid,
          'L' || n, 'X', status, pg_temp.today() + starts, pg_temp.today() + days) $$;
create function pg_temp.is(label text, got text, want text) returns text language sql as $$
  select case when got is not distinct from want then 'ok   ' || label else format('FAIL %s: got %s, want %s', label, got, want) end $$;
-- What one policy, alone, is due: "<reminder>@<days left>", or null.
create function pg_temp.due(days int, status text default 'active', starts int default -100) returns text language plpgsql as $$
declare got text;
begin
  perform pg_temp.pol(99, 'a', days, status, starts);
  select d.days_ahead || '@' || d.days_left into got from private.renewals_due() d where d.line = 'L99';
  delete from public.policies where line = 'L99';
  return got;
end $$;

select pg_temp.is('nothing is due 61 days out', pg_temp.due(61), null);
select pg_temp.is('60 days out gets the 60-day one', pg_temp.due(60), '60@60');
select pg_temp.is('a missed day is caught up three days later', pg_temp.due(57), '60@57');
select pg_temp.is('and not after that', pg_temp.due(56), null);
select pg_temp.is('a policy added at 40 days waits for 30', pg_temp.due(40), null);
select pg_temp.is('14 days', pg_temp.due(14), '14@14');
select pg_temp.is('7 days', pg_temp.due(7), '7@7');
select pg_temp.is('3 days, between two reminders', pg_temp.due(3), null);
select pg_temp.is('1 day', pg_temp.due(1), '1@1');
select pg_temp.is('the day itself, when the day before was missed', pg_temp.due(0), '1@0');
select pg_temp.is('nothing after it has passed', pg_temp.due(-1), null);
select pg_temp.is('a status typed " Active "', pg_temp.due(14, ' Active '), '14@14');
select pg_temp.is('a cancelled policy', pg_temp.due(14, 'cancelled'), null);
select pg_temp.is('a policy with no status', pg_temp.due(14, null), null);
select pg_temp.is('cover that has not started', pg_temp.due(14, 'active', 1), null);
select pg_temp.is('cover with no start date', pg_temp.due(14, 'active', null), '14@14');

update public.profiles set reminder_schedule = '{30}' where id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.is('a day the client did not choose', pg_temp.due(14), null);
update public.profiles set reminder_schedule = '{}' where id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.is('no days chosen', pg_temp.due(30), null);
update public.profiles set reminder_schedule = default, reminder_email = false where id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.is('reminders turned off', pg_temp.due(14), null);
update public.profiles set reminder_email = true where id = '00000000-0000-0000-0000-00000000000a';

select pg_temp.pol(1, 'a', 30) \g /dev/null
select pg_temp.pol(2, 'a', 14) \g /dev/null
select pg_temp.pol(3, 'a', 40) \g /dev/null
select pg_temp.pol(4, 'b', 7) \g /dev/null
select pg_temp.pol(5, 'c', 7) \g /dev/null
set local role service_role;
select pg_temp.is('clients only, nearest renewal first', string_agg(right(x::text, 1), ','), 'b,a') from public.renewal_reminder_clients() x;
select pg_temp.is('one client''s policies, together', string_agg(line || '@' || days_left, ','), 'L2@14,L1@30') from public.claim_renewal_reminders('00000000-0000-0000-0000-00000000000a');
select pg_temp.is('and only once', count(*)::text, '0') from public.claim_renewal_reminders('00000000-0000-0000-0000-00000000000a');
select pg_temp.is('the other client is still due', string_agg(right(x::text, 1), ','), 'b') from public.renewal_reminder_clients() x;
reset role;
update public.policies set renewal_date = renewal_date + 16 where line = 'L2';
select pg_temp.is('a new renewal date starts again', string_agg(line || '@' || days_left, ','), 'L2@30') from public.claim_renewal_reminders('00000000-0000-0000-0000-00000000000a');
delete from public.policies where line = 'L1';
select pg_temp.is('a deleted policy takes its record with it', count(*)::text, '2') from public.renewal_reminders;

create function pg_temp.refused(who text, what text) returns text language plpgsql as $$
begin
  execute format('set local role %I', who);
  execute what;
  reset role;
  return 'FAIL ' || who || ' may: ' || what;
exception when insufficient_privilege then
  reset role;
  return 'ok   ' || who || ' may not: ' || what;
end $$;
select pg_temp.refused(who, what)
  from unnest('{anon,authenticated}'::text[]) who,
       unnest(array['select * from public.renewal_reminders', 'insert into public.renewal_reminders values (gen_random_uuid(), now(), 1)',
                    'select public.renewal_reminder_clients()', 'select public.claim_renewal_reminders(gen_random_uuid())',
                    'select private.renewals_due()']) what;
select pg_temp.refused('service_role', 'delete from public.renewal_reminders');
rollback;
