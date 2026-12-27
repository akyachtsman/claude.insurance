-- Access checks for migrations/20261227201441_shared_access.sql. Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
--
-- a  client, names people      b  another client          c  their broker
-- d  their underwriter         e  a broker elsewhere       f  named by a and by m; no profile
-- 9  an account nobody named   8  named, address not confirmed
-- 6  named by a, has an authenticator of their own
-- m  a client who uses two-step sign-in and names f
-- u  the published demo client
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@clients.test'), ('00000000-0000-0000-0000-00000000000b', 'b@clients.test'),
  ('00000000-0000-0000-0000-00000000000c', 'broker@ours.test'), ('00000000-0000-0000-0000-00000000000d', 'under@ours.test'),
  ('00000000-0000-0000-0000-00000000000e', 'broker@elsewhere.test'), ('00000000-0000-0000-0000-00000000000f', 'spouse@home.test'),
  ('00000000-0000-0000-0000-000000000009', 'stranger@home.test'), ('00000000-0000-0000-0000-000000000008', 'pending@home.test'),
  ('00000000-0000-0000-0000-000000000006', 'careful@home.test'), ('00000000-0000-0000-0000-000000000001', 'm@clients.test'),
  ('00000000-0000-0000-0000-000000000002', 'user@example.com');
update auth.users set email_confirmed_at = case when email <> 'pending@home.test' then now() end;
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'Ana', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'Ben', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000001', 'Mo', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002', 'Demo', 'client', '20000000-0000-0000-0000-000000000002');
insert into auth.mfa_factors (user_id, status) values
  ('00000000-0000-0000-0000-000000000006', 'verified'), ('00000000-0000-0000-0000-000000000001', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'business', 'Cafe'),
  ('30000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'personal', 'Me');
insert into public.entity_relationships (owner, from_entity, to_entity, role) values
  ('00000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', 'owner');
insert into public.assets (id, entity_id, type, name, attrs) values
  ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', 'home', 'Home', '{"state": "FL", "uw": {"claims": "two"}}'),
  ('40000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-00000000000b', 'home', 'Home', '{}');
insert into public.policies (id, asset_id, line, number, interests) values
  ('50000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'Homeowners', 'HO-123456789', '[["Mortgagee", "Bank · loan 99887766"]]'),
  ('50000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-00000000000b', 'Homeowners', 'HO-222', '[]');
insert into public.coverage_checklists (brokerage_id, state, choices) values ('20000000-0000-0000-0000-000000000001', 'FL', '{"home.flood": true}');
insert into public.enhancement_requests (owner, subject, message) values ('00000000-0000-0000-0000-00000000000a', 'S', 'M');

-- Runs `q` as one person and compares the outcome: its one value, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text, aal text default 'aal1') returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', aal)::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    execute q into got;
  exception when others then got := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.name_one(address text, extra_cols text default '', extra_vals text default '') returns text language sql as $$
  select format('with x as (insert into public.access_grants (email, name%s) values (%L, %L%s) returning 1) select count(*) from x',
                extra_cols, address, 'Someone', extra_vals) $$;
create function pg_temp.count_of(what text) returns text language sql as $$ select 'select count(*) from ' || what $$;

\t on
begin;
-- ── A client names people ───────────────────────────────────────────────────
select pg_temp.check_as('a', 'a client names their spouse', pg_temp.name_one('spouse@home.test'), '1');
select pg_temp.check_as('a', 'and sees them listed', pg_temp.count_of('public.access_grants'), '1');
select pg_temp.check_as('a', 'an address is kept in lower case', $$with x as (insert into public.access_grants (email, name) values ('  CPA@Firm.Test ', ' Pat ') returning email || '|' || name as v) select v from x$$, 'cpa@firm.test|Pat');
select pg_temp.check_as('a', 'the same person is not named twice', pg_temp.name_one('Spouse@home.test'), '23505');
select pg_temp.check_as('a', 'nor the client themselves', pg_temp.name_one('a@clients.test'), '23514');
select pg_temp.check_as('a', 'nor something that is not an address', pg_temp.name_one('not an address'), '23514');
select pg_temp.check_as('a', 'the owner is never the browser''s to set', pg_temp.name_one('x@home.test', ', owner', $$, '00000000-0000-0000-0000-00000000000b'$$), '42501');
select pg_temp.check_as('a', 'nor the opened stamp', pg_temp.name_one('x@home.test', ', first_opened_at', ', now()'), '42501');
select pg_temp.check_as('a', 'nor an end date at the start', pg_temp.name_one('x@home.test', ', ended_at', ', now()'), '42501');
select pg_temp.check_as('c', 'a broker shares nothing', pg_temp.name_one('x@home.test'), '42501');
select pg_temp.check_as('f', 'nor an account with no profile', pg_temp.name_one('x@home.test'), '42501');
select pg_temp.check_as('0', 'nor a visitor', pg_temp.name_one('x@home.test'), '42501');
select pg_temp.check_as('2', 'the demo client names no real address', pg_temp.name_one('real@home.test'), '23514');
select pg_temp.check_as('2', 'but may name an example.com one', pg_temp.name_one('partner@example.com'), '1');
select pg_temp.check_as('a', 'a name and address are not edited afterwards', $$with x as (update public.access_grants set email = 'other@home.test' returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('a', 'and a row is never deleted', $$with x as (delete from public.access_grants returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('b', 'another client sees none of it', pg_temp.count_of('public.access_grants'), '0');
select pg_temp.check_as('c', 'the client''s broker sees who was named', pg_temp.count_of('public.access_grants'), '2');
select pg_temp.check_as('d', 'an underwriter does not', pg_temp.count_of('public.access_grants'), '0');
select pg_temp.check_as('e', 'nor a broker elsewhere, beyond their own clients', $$select count(*) from public.access_grants where owner = '00000000-0000-0000-0000-00000000000a'$$, '0');
select pg_temp.check_as('c', 'a broker ends nobody''s access', $$with x as (update public.access_grants set ended_at = now() returning 1) select count(*) from x$$, '0');

-- ── What the person named reads ─────────────────────────────────────────────
select pg_temp.check_as('f', 'the spouse sees who shares with them', $$select owner_name || '|' || locked from public.shared_owners$$, 'Ana|false');
select pg_temp.check_as('f', 'the client''s entities', pg_temp.count_of('public.shared_entities'), '2');
select pg_temp.check_as('f', 'how they are owned', pg_temp.count_of('public.shared_relationships'), '1');
select pg_temp.check_as('f', 'the assets', pg_temp.count_of('public.shared_assets'), '1');
select pg_temp.check_as('f', 'and the policies', pg_temp.count_of('public.shared_policies'), '1');
select pg_temp.check_as('f', 'with the last four of the policy number', $$select number from public.shared_policies$$, '…6789');
select pg_temp.check_as('f', 'and no lender or loan number', $$select interests from public.shared_policies$$, '42703');
select pg_temp.check_as('f', 'the asset keeps its details', $$select attrs ->> 'state' from public.shared_assets$$, 'FL');
select pg_temp.check_as('f', 'but not the underwriting answers', $$select attrs ? 'uw' from public.shared_assets$$, 'false');
select pg_temp.check_as('f', 'the brokerage''s list of coverage rows', $$select choices ->> 'home.flood' from public.shared_checklists$$, 'true');
select pg_temp.check_as('f', 'nothing of a client who did not name them', $$select count(*) from public.shared_entities where owner <> '00000000-0000-0000-0000-00000000000a'$$, '0');
-- Only through the views: the tables themselves stay closed.
select pg_temp.check_as('f', 'the entities table stays closed to them', pg_temp.count_of('public.entities'), '0');
select pg_temp.check_as('f', 'and assets', pg_temp.count_of('public.assets'), '0');
select pg_temp.check_as('f', 'and policies', pg_temp.count_of('public.policies'), '0');
select pg_temp.check_as('f', 'and the list of people named', pg_temp.count_of('public.access_grants'), '0');
select pg_temp.check_as('f', 'and the client''s profile', pg_temp.count_of('public.profiles'), '0');
select pg_temp.check_as('f', 'and their requests', pg_temp.count_of('public.enhancement_requests'), '0');
select pg_temp.check_as('f', 'and what staff read', pg_temp.count_of('public.desk_policies'), '0');
-- Read only.
select pg_temp.check_as('f', 'they change no entity', $$with x as (update public.entities set name = 'x' returning 1) select count(*) from x$$, '0');
select pg_temp.check_as('f', 'add no asset to the client', $$with x as (insert into public.assets (entity_id, type, name) values ('30000000-0000-0000-0000-00000000000a', 'home', 'x') returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('f', 'delete nothing', $$with x as (delete from public.assets returning 1) select count(*) from x$$, '0');
select pg_temp.check_as('f', 'write through no view', $$with x as (update public.shared_entities set name = 'x' returning 1) select count(*) from x$$, '55000');
select pg_temp.check_as('f', 'file no request for the client', $$with x as (insert into public.enhancement_requests (owner, subject, message) values ('00000000-0000-0000-0000-00000000000a', 's', 'm') returning 1) select count(*) from x$$, '42501');
select pg_temp.check_as('f', 'and cannot keep their own access open', $$with x as (update public.access_grants set ended_at = null returning 1) select count(*) from x$$, '0');
-- Everyone else.
select pg_temp.check_as('9', 'an account nobody named sees no one', pg_temp.count_of('public.shared_owners'), '0');
select pg_temp.check_as('9', 'and no records', pg_temp.count_of('public.shared_policies'), '0');
select pg_temp.check_as('b', 'another client reads nothing shared', pg_temp.count_of('public.shared_entities'), '0');
select pg_temp.check_as('c', 'a broker is not a viewer', pg_temp.count_of('public.shared_entities'), '0');
select pg_temp.check_as('0', 'a visitor is refused', pg_temp.count_of('public.shared_entities'), '42501');
select pg_temp.check_as('0', 'on the list of people too', pg_temp.count_of('public.access_grants'), '42501');
select pg_temp.check_as('a', 'pending is named', pg_temp.name_one('pending@home.test'), '1');
select pg_temp.check_as('8', 'an address that was never confirmed opens nothing', pg_temp.count_of('public.shared_owners'), '0');
select pg_temp.check_as('8', 'no records either', pg_temp.count_of('public.shared_entities'), '0');
select pg_temp.check_as('a', 'the client reads their own records as before', $$select number || '|' || jsonb_array_length(interests) from public.policies$$, 'HO-123456789|1');
select pg_temp.check_as('a', 'and is nobody''s viewer', pg_temp.count_of('public.shared_entities'), '0');

-- ── When it was opened ──────────────────────────────────────────────────────
select pg_temp.check_as('a', 'not opened yet', $$select count(*) from public.access_grants where first_opened_at is not null$$, '0');
select pg_temp.check_as('9', 'a stranger opening changes nothing', $$select public.note_shared_open('00000000-0000-0000-0000-00000000000a') is null$$, 'true');
select pg_temp.check_as('a', 'still not opened', $$select count(*) from public.access_grants where first_opened_at is not null$$, '0');
select pg_temp.check_as('f', 'the spouse opens the records', $$select public.note_shared_open('00000000-0000-0000-0000-00000000000a') is null$$, 'true');
select pg_temp.check_as('a', 'the client sees that, on that person only', $$select string_agg(email, ',') from public.access_grants where first_opened_at is not null and last_opened_at is not null$$, 'spouse@home.test');
select pg_temp.check_as('0', 'a visitor cannot call it', $$select public.note_shared_open('00000000-0000-0000-0000-00000000000a') is null$$, '42501');

-- ── Two-step sign-in ────────────────────────────────────────────────────────
select pg_temp.check_as('a', 'careful is named', pg_temp.name_one('careful@home.test'), '1');
select pg_temp.check_as('6', 'a viewer who skipped their own second step sees no one', pg_temp.count_of('public.shared_owners'), '0');
select pg_temp.check_as('6', 'and no records', pg_temp.count_of('public.shared_entities'), '0');
select pg_temp.check_as('6', 'with the code they read them', pg_temp.count_of('public.shared_entities'), '2', 'aal2');
select pg_temp.check_as('1', 'a client with two-step sign-in names the spouse', pg_temp.name_one('spouse@home.test'), '1', 'aal2');
select pg_temp.check_as('f', 'the spouse is told those records are locked', $$select locked from public.shared_owners where owner_name = 'Mo'$$, 'true');
select pg_temp.check_as('f', 'and reads none of them', $$select count(*) from public.shared_entities where owner = '00000000-0000-0000-0000-000000000001'$$, '0');
select pg_temp.check_as('f', 'nor stamps them opened', $$select public.note_shared_open('00000000-0000-0000-0000-000000000001') is null$$, 'true');
select pg_temp.check_as('1', 'so they stay unopened', $$select count(*) from public.access_grants where first_opened_at is not null$$, '0', 'aal2');
select pg_temp.check_as('f', 'the other client''s records still open', $$select count(*) from public.shared_entities where owner = '00000000-0000-0000-0000-00000000000a'$$, '2');
select pg_temp.check_as('f', 'at the second step the locked ones open too', $$select count(*) from public.shared_entities where owner = '00000000-0000-0000-0000-000000000001'$$, '1', 'aal2');

-- ── Ending it ───────────────────────────────────────────────────────────────
select pg_temp.check_as('b', 'another client ends nobody''s access', $$with x as (update public.access_grants set ended_at = now() returning 1) select count(*) from x$$, '0');
select pg_temp.check_as('a', 'the client ends the spouse''s access, and the time is the database''s', $$with x as (update public.access_grants set ended_at = '2000-01-01' where email = 'spouse@home.test' returning ended_at) select (ended_at > now() - interval '1 minute')::text from x$$, 'true');
select pg_temp.check_as('f', 'the spouse reads nothing from that moment', $$select count(*) from public.shared_entities where owner = '00000000-0000-0000-0000-00000000000a'$$, '0');
select pg_temp.check_as('f', 'and is no longer told of them', $$select count(*) from public.shared_owners where owner_name = 'Ana'$$, '0');
select pg_temp.check_as('a', 'an ended row cannot be opened again', $$with x as (update public.access_grants set ended_at = null where email = 'spouse@home.test' returning 1) select count(*) from x$$, '0');
select pg_temp.check_as('a', 'it stays on the record', $$select count(*) from public.access_grants where email = 'spouse@home.test' and ended_at is not null$$, '1');
select pg_temp.check_as('a', 'the same person can be named again', pg_temp.name_one('spouse@home.test'), '1');
select pg_temp.check_as('f', 'and reads again', $$select count(*) from public.shared_entities where owner = '00000000-0000-0000-0000-00000000000a'$$, '2');

-- ── Limits ──────────────────────────────────────────────────────────────────
-- Ana has four open rows; six more fill the ten.
select pg_temp.check_as('a', 'ten people at a time', $$with x as (insert into public.access_grants (email, name) select 'p' || n || '@home.test', 'P' from generate_series(1, 6) n returning 1) select count(*) from x$$, '6');
select pg_temp.check_as('a', 'and not an eleventh', pg_temp.name_one('eleventh@home.test'), '54000');

-- ── The shape of it ─────────────────────────────────────────────────────────
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no reachable table is left out of the second step ' || coalesce(string_agg(c.relname, ', '), '')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'rule_settings'
  and (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') or has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE'))
  and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'second_step' and p.permissive = 'RESTRICTIVE');
select case when count(*) = 6 then 'ok   ' else 'FAIL ' end || 'every shared view runs as the person reading it [' || count(*) || ']'
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and c.relname like 'shared\_%'
  and coalesce(c.reloptions, '{}') @> array['security_invoker=true'];
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'the browser holds nothing it does not use on the new table and views ' || coalesce(string_agg(c.relname || ':' || r.role || ':' || p.priv, ', '), '')
from pg_class c
cross join (values ('anon'), ('authenticated')) r(role)
cross join (values ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'), ('DELETE'), ('INSERT'), ('UPDATE')) p(priv)
where c.relnamespace = 'public'::regnamespace and (c.relname = 'access_grants' or c.relname like 'shared\_%')
  -- On the table, INSERT and UPDATE are held for three named columns and one, never for the whole row.
  and has_table_privilege(r.role, c.oid, p.priv);
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'a visitor holds nothing on them ' || coalesce(string_agg(c.relname, ', '), '')
from pg_class c
where c.relnamespace = 'public'::regnamespace and (c.relname = 'access_grants' or c.relname like 'shared\_%')
  and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') or has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE'));
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no existing policy was touched: none but the new table''s names a grant ' || coalesce(string_agg(tablename || '.' || policyname, ', '), '')
from pg_policies where schemaname in ('public', 'storage') and tablename <> 'access_grants'
  and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'access_grants|viewable|shares\(';
-- A person who leaves takes their list with them.
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'a client who is removed leaves no one named' from public.access_grants where owner = '00000000-0000-0000-0000-00000000000a';
rollback;
