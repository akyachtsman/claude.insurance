-- Checks for migrations/20261227003809_step_emails.sql (applied). Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
\t on
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@example.com'), ('00000000-0000-0000-0000-00000000000b', 'b@example.com'), ('00000000-0000-0000-0000-00000000000c', 'c@example.com');
insert into public.brokerages (id, name) values ('10000000-0000-0000-0000-000000000001', 'One');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'broker', '10000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'underwriter', '10000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.enhancement_requests (id, owner, subject, message) values
  ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'S', 'M'),
  ('60000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'Other', 'M');

create function pg_temp.claim(label text, event text, want boolean) returns text language plpgsql as $$
declare got boolean;
begin
  set local role service_role;
  got := public.claim_notification('60000000-0000-0000-0000-000000000001', event) is not null;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label;
end $$;
create function pg_temp.stage(s text) returns void language sql as $$
  update public.enhancement_requests set status = s where id = '60000000-0000-0000-0000-000000000001' $$;
create function pg_temp.say(who text, n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-00000000000%s"}', who), true);
  insert into public.request_messages (id, request_id, body, created_at)
  values (format('70000000-0000-0000-0000-00000000000%s', n)::uuid, '60000000-0000-0000-0000-000000000001', 'x', now() + n * interval '1 second');
  perform set_config('request.jwt.claims', '', true);
end $$;

select pg_temp.claim('a new request can be announced', 'requested', true);
select pg_temp.claim('and only once', 'requested', false);
select pg_temp.claim('a stage it has not reached cannot', 'broker_review', false);
select pg_temp.claim('nor a decision nobody made', 'approved', false);
select pg_temp.claim('nor a message nobody wrote', 'message', false);
select pg_temp.claim('nor an unknown event', 'anything', false);
select pg_temp.stage('broker_review') \g /dev/null
select pg_temp.claim('broker review can', 'broker_review', true);
select pg_temp.claim('only once', 'broker_review', false);
select pg_temp.stage('underwriting') \g /dev/null
select pg_temp.claim('a stage it has left cannot', 'broker_review', false);
select pg_temp.claim('underwriting can', 'underwriting', true);
select pg_temp.say('a', 1) \g /dev/null
select pg_temp.claim('the client''s own message cannot', 'message', false);
select pg_temp.say('b', 2) \g /dev/null
select pg_temp.claim('the broker''s can', 'message', true);
select pg_temp.claim('only once', 'message', false);
select pg_temp.say('a', 3) \g /dev/null
select pg_temp.claim('and not again after the client answers', 'message', false);
select pg_temp.say('c', 4) \g /dev/null
select pg_temp.claim('the next staff message can', 'message', true);
select pg_temp.stage('declined') \g /dev/null
select pg_temp.claim('a declined request is never announced as approved', 'approved', false);
select pg_temp.claim('its decline can be announced', 'declined', true);
select pg_temp.claim('only once', 'declined', false);
select case when string_agg(event, ' ' order by event) = 'broker_review declined message:70000000-0000-0000-0000-000000000002 message:70000000-0000-0000-0000-000000000004 requested underwriting'
  then 'ok   ' else 'FAIL ' end || 'one row for each email' from public.enhancement_notifications where request_id = '60000000-0000-0000-0000-000000000001';
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'the other request has none' from public.enhancement_notifications where request_id = '60000000-0000-0000-0000-000000000002';

create function pg_temp.refused(label text, as_role text, q text, want text) returns text language plpgsql as $$
declare got text := 'allowed';
begin
  execute format('set local role %I', as_role);
  begin execute q; exception when others then got := sqlstate; end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']';
end $$;
select pg_temp.refused('a signed-in person cannot take a claim', 'authenticated', $$select public.claim_notification('60000000-0000-0000-0000-000000000002', 'requested')$$, '42501');
select pg_temp.refused('nor can a visitor', 'anon', $$select public.claim_notification('60000000-0000-0000-0000-000000000002', 'requested')$$, '42501');
select pg_temp.refused('an unknown event cannot be stored', 'service_role', $$insert into public.enhancement_notifications (request_id, event) values ('60000000-0000-0000-0000-000000000002', 'message:x')$$, '23514');
rollback;
