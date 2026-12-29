-- Access checks for migrations/20261229055816_policy_history.sql. Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.invalid', now()), ('00000000-0000-0000-0000-00000000000b', 'b@test.invalid', now()),
  ('00000000-0000-0000-0000-00000000000c', 'broker@test.invalid', now()), ('00000000-0000-0000-0000-00000000000d', 'under@test.invalid', now()),
  ('00000000-0000-0000-0000-00000000000e', 'elsewhere@test.invalid', now()), ('00000000-0000-0000-0000-00000000000f', 'viewer@test.invalid', now()),
  ('00000000-0000-0000-0000-000000000009', 'locked@test.invalid', now()), ('00000000-0000-0000-0000-000000000008', 'demo@example.com', now()),
  ('00000000-0000-0000-0000-000000000007', 'democlient@example.com', now());
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Ours', false), ('20000000-0000-0000-0000-000000000002', 'Elsewhere', false),
  ('20000000-0000-0000-0000-000000000003', 'Published', true);
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000008', 'P', 'broker', '20000000-0000-0000-0000-000000000003'),
  ('00000000-0000-0000-0000-000000000007', 'Q', 'client', '20000000-0000-0000-0000-000000000003');
-- "9" has a confirmed authenticator and signs in here with the password only.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'A'),
  ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000007', 'personal', 'Q');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home'),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'home', 'Demo home');
-- The first term, in its last weeks.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
insert into public.policies (id, asset_id, status, line, form, carrier, naic, number, named_insured, effective_date, renewal_date, premium_amount,
  premium_period, billing_status, payment_plan, discounts, coverages, interests, documents, terms, terms_checked_at)
select x.id::uuid, x.asset::uuid, 'active', 'Homeowners (HO-3)', 'HO-3', 'Gulf Mutual', '12345', 'HO-123456789', 'A', pg_temp.today() - 353, pg_temp.today() + 12, 2400,
  'yr', 'Paid in full', 'Annual', '["Loyalty"]', '[{"label": "Dwelling", "limit": "$500,000"}]', '[["Loan", "99887766"]]', '["Declarations page"]', '{"home.flood": {"has": false, "value": ""}}', now()
from (values ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001'), ('50000000-0000-0000-0000-000000000009', '40000000-0000-0000-0000-000000000003')) x (id, asset);

create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    execute q into got;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.new(over jsonb default '{}') returns text language sql as $$
  select (jsonb_build_object('line', 'Homeowners (HO-3)', 'carrier', ' Gulf mutual. ', 'effective_date', pg_temp.today() + 12, 'renewal_date', pg_temp.today() + 377,
    'premium_amount', 2700, 'premium_period', 'yr') || over)::text $$;
-- The term on file as the page would have read it, changed by `over`.
create function pg_temp.renew(policy int, id int, new text, terms text default null, over jsonb default '{}') returns text language sql as $$
  select format('select public.renew_policy(%L, %L, %L, %s, %L)', '50000000-0000-0000-0000-00000000000' || policy, '50000000-0000-0000-0000-00000000000' || id, new, quote_nullable(terms),
    coalesce((select jsonb_build_object('status', p.status, 'line', p.line, 'form', p.form, 'carrier', p.carrier, 'effective_date', p.effective_date, 'renewal_date', p.renewal_date,
      'premium_amount', p.premium_amount, 'premium_period', p.premium_period, 'named_insured', p.named_insured, 'auto_renew', p.auto_renew, 'terms_checked_at', p.terms_checked_at) from public.policies p where p.id::text like '%' || policy), '{}') || over) $$;
create function pg_temp.due() returns text language sql as $$ select coalesce(string_agg(d.days_left::text, ','), 'none') from private.renewals_due() d where d.client::text like '%a' $$;

\t on
begin;
select case when pg_temp.due() = '12' then 'ok   ' else 'FAIL ' end || 'before the renewal, a reminder can be due [' || pg_temp.due() || ']';

-- ── Who may ──
select pg_temp.check_as(w, 'nobody else renews it: ' || w, pg_temp.renew(1, 2, pg_temp.new()), '42501') from unnest(array['a', 'b', 'd', 'e', 'f', '0', '9', '8']) w;
select pg_temp.check_as('8', 'nor the published demo broker its own client''s', pg_temp.renew(9, 2, pg_temp.new()), '42501');
select pg_temp.check_as('c', 'refused: ' || n::text, pg_temp.renew(1, 2, pg_temp.new(n)), '22023') from unnest(array[
  jsonb_build_object('effective_date', null), jsonb_build_object('renewal_date', null), jsonb_build_object('effective_date', pg_temp.today() - 353),
  jsonb_build_object('effective_date', pg_temp.today() - 400), jsonb_build_object('renewal_date', pg_temp.today() + 12), '{"carrier": " "}', '{"premium_amount": -1}']) n;
select pg_temp.check_as('c', 'terms that hold an account number are refused, and nothing is filed', pg_temp.renew(1, 2, pg_temp.new(), '{"home.dwelling": {"has": true, "value": "1234567"}}'), '23514');
select pg_temp.check_as('c', 'nor over a term that is not as the page read it: ' || o::text, pg_temp.renew(1, 2, pg_temp.new(), null, o), 'false')
  from unnest(array['{"status": "quoted"}', '{"line": "Flood"}', '{"form": null}', '{"carrier": "Other"}', '{"effective_date": "2020-01-01"}', '{"renewal_date": null}', '{"premium_amount": 2401}', '{"premium_amount": null}', '{"premium_period": "mo"}', '{"named_insured": "B"}', '{"auto_renew": true}', '{"terms_checked_at": null}']::jsonb[]) o;
select pg_temp.check_as('c', 'nothing was', 'select count(*) from public.desk_policies', '1');

-- ── An early renewal ──
select pg_temp.check_as('c', 'the broker files the next term', pg_temp.renew(1, 2, pg_temp.new()), 'true');
select pg_temp.check_as('c', 'the same form sent twice files it once', pg_temp.renew(1, 2, pg_temp.new()), '23505');
select pg_temp.check_as('c', 'a second next term is not filed', pg_temp.renew(1, 3, pg_temp.new()), '23505');
select pg_temp.check_as('a', 'the term in force is untouched', $$select concat_ws(' ', premium_amount, billing_status, renews is null, terms_checked_at is not null, status) from public.policies where id::text like '%1'$$, '2400 Paid in full t t active');
select pg_temp.check_as('a', 'the new one carries over what was not said, unchecked', $$select concat_ws(' ', carrier, naic, number, premium_amount, payment_plan is null, discounts, billing_status is null, coverages #>> '{0,limit}', interests #>> '{0,1}', documents, terms ? 'home.flood', terms_checked_at is null, renews) from public.policies where id::text like '%2'$$,
  'Gulf mutual. 12345 HO-123456789 2700 t ["Loyalty"] t $500,000 99887766 [] t t 50000000-0000-0000-0000-000000000001');
select pg_temp.check_as('c', 'the desk sees the link, never the lender', $$select (to_jsonb(p) ->> 'renews') || ' ' || (to_jsonb(p) ? 'interests') || ' ' || number from public.desk_policies p where renews is not null$$, '50000000-0000-0000-0000-000000000001 false …6789');
select pg_temp.check_as('c', 'it is in the log, with four characters of the number', $$select key || ' ' || (became ->> 'number') || ' ' || staff_name from public.coverage_log$$, 'policy.renewed 6789 C');
select case when pg_temp.due() = 'none' then 'ok   ' else 'FAIL ' end || 'no reminder about a term already renewed [' || pg_temp.due() || ']';
select pg_temp.check_as('c', 'the next term called off', $$select public.change_policy('50000000-0000-0000-0000-000000000002', '{"status": {"was": "active", "now": "cancelled"}}')$$, 'true');
select case when pg_temp.due() = '12' then 'ok   ' else 'FAIL ' end || 'brings the reminder back [' || pg_temp.due() || ']';

select pg_temp.check_as('c', 'the same form again still answers for the first try', pg_temp.renew(1, 2, pg_temp.new(), null, '{"carrier": "Other"}'), '23505');
savepoint called_off;
select pg_temp.check_as('c', 'one that was called off can be filed anew', pg_temp.renew(1, 3, pg_temp.new()), 'true');
select pg_temp.check_as('c', 'once', pg_temp.renew(1, 5, pg_temp.new()), '23505');
select pg_temp.check_as('c', 'and the first can then not be brought back beside it', $$select public.change_policy('50000000-0000-0000-0000-000000000002', '{"status": {"was": "cancelled", "now": "active"}}')$$, '23505');
select pg_temp.check_as('c', 'both stay on file', $$select string_agg(status, ' ' order by id) from public.desk_policies where renews is not null$$, 'cancelled active');
select case when pg_temp.due() = 'none' then 'ok   ' else 'FAIL ' end || 'and the reminder stops again [' || pg_temp.due() || ']';
rollback to savepoint called_off;

-- ── A renewal that ran and was stopped, and the one filed after it ──
update public.policies set effective_date = pg_temp.today() - 60, status = 'cancelled' where id::text like '%2';
select case when pg_temp.due() = '12' then 'ok   ' else 'FAIL ' end || 'stopped, with nothing after it, a reminder is due [' || pg_temp.due() || ']';
update public.policies set effective_date = pg_temp.today() + 12, status = 'non-renewed' where id::text like '%2';
select case when pg_temp.due() = '12' then 'ok   ' else 'FAIL ' end || 'so is one when the renewal was declined before its start [' || pg_temp.due() || ']';
update public.policies set effective_date = pg_temp.today() - 60 where id::text like '%2';
select case when pg_temp.due() = '12' then 'ok   ' else 'FAIL ' end || 'and when it was declined after its start [' || pg_temp.due() || ']';
update public.policies set status = 'expired' where id::text like '%2';
select case when pg_temp.due() = 'none' then 'ok   ' else 'FAIL ' end || 'and none once it ran its course [' || pg_temp.due() || ']';
update public.policies set status = 'cancelled' where id::text like '%2';
select pg_temp.check_as('c', 'another follows the stopped one', pg_temp.renew(2, 6, pg_temp.new(jsonb_build_object('effective_date', pg_temp.today() - 10))), 'true');
select case when pg_temp.due() = 'none' then 'ok   ' else 'FAIL ' end || 'no reminder about a term replaced two terms ago [' || pg_temp.due() || ']';
-- The stopped one, 2, has 6 after it: nothing may stand beside 6, whichever comes last.
select pg_temp.check_as('c', 'the first is not renewed past the stopped one', pg_temp.renew(1, 3, pg_temp.new()), '23505');
select pg_temp.check_as('c', 'the one after the stopped one is called off', $$select public.change_policy('50000000-0000-0000-0000-000000000006', '{"status": {"was": "active", "now": "cancelled"}}')$$, 'true');
select pg_temp.check_as('c', 'then the first is', pg_temp.renew(1, 3, pg_temp.new()), 'true');
select pg_temp.check_as('c', 'and that one can not come back beside it', $$select public.change_policy('50000000-0000-0000-0000-000000000006', '{"status": {"was": "cancelled", "now": "active"}}')$$, '23505');
select pg_temp.check_as('c', 'the term after goes on being filed', pg_temp.renew(3, 7, pg_temp.new(jsonb_build_object('effective_date', pg_temp.today() + 377, 'renewal_date', pg_temp.today() + 742))), 'true');
update public.policies set status = 'active' where id::text like '%3';
select case when count(*) = 3 then 'ok   ' else 'FAIL ' end || 'a term is still written with one before it and one after' from public.policies where status = 'active' and id::text similar to '%(1|3|7)' and asset_id::text like '%1';
rollback to savepoint called_off;
update public.policies set effective_date = pg_temp.today() - 60 where id::text like '%2';
select pg_temp.check_as('c', 'another follows the stopped one again', pg_temp.renew(2, 6, pg_temp.new(jsonb_build_object('effective_date', pg_temp.today() - 10))), 'true');
update public.policies set status = 'non-renewed' where renews is not null;
select case when pg_temp.due() = 'none' then 'ok   ' else 'FAIL ' end || 'nor when both after it were not renewed, since the first had one after it [' || pg_temp.due() || ']';
rollback to savepoint called_off;

-- ── The term after, with its cover and another insurer ──
select pg_temp.check_as('c', 'with the cover read from its PDF', pg_temp.renew(2, 4, pg_temp.new(jsonb_build_object('carrier', 'Palm Mutual', 'effective_date', pg_temp.today() + 377, 'renewal_date', pg_temp.today() + 742)),
  '{"home.flood": {"has": true, "value": "$250,000"}}'), 'true');
select pg_temp.check_as('a', 'checked, and without the old insurer''s number or discounts', $$select concat_ws(' ', terms #>> '{home.flood,value}', terms_checked_at is not null, number is null, naic is null, discounts) from public.policies where id::text like '%4'$$, '$250,000 t t t []');

-- ── Reading ──
select pg_temp.check_as(w, 'policies on the desk: ' || w, 'select count(*) from public.desk_policies', n) from (values ('c', '3'), ('a', '0'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('8', '1'), ('0', '42501')) v (w, n);
select pg_temp.check_as(w, 'links: ' || w, 'select count(*) from private.policy_links()', n) from (values ('c', '3'), ('a', '0'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('8', '1'), ('0', '42501')) v (w, n);
select pg_temp.check_as('a', 'the client names a viewer', $$with x as (insert into public.access_grants (email, name) values ('viewer@test.invalid', 'V') returning 1) select count(*) from x$$, '1');
select pg_temp.check_as('f', 'who reads each term and the links', 'select count(*) || '' '' || count(renews) from public.shared_policies', '3 2');
select pg_temp.check_as('f', 'and cannot renew', pg_temp.renew(4, 5, pg_temp.new()), '42501');
select pg_temp.check_as(w, 'the link is closed to a direct write: ' || w, $$with x as (update public.policies set renews = null returning 1) select count(*) from x$$, '42501') from unnest(array['a', 'c', '0']) w;
rollback;
