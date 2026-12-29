-- Checks for the withdrawn quote (migrations/20261229215224_withdrawn_quote.sql). Run on a LOCAL copy of the
-- schema only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '9']) w;
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000009', 'L', 'broker', '20000000-0000-0000-0000-000000000001');
-- "9" has a confirmed authenticator and signs in here with the password only; "f" has no profile.
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Lake house'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'home', 'Their house');
insert into public.enhancement_requests (id, owner, subject, message, kind) values
  ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'S', 'M', 'change'),
  ('60000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'S', 'M', 'claim'),
  ('60000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'S', 'M', 'change');
insert into public.desk_companies (id, brokerage_id, name, market) values
  ('70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Alder Mutual', 'surplus'),
  ('70000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Theirs', 'standard');
insert into public.desk_underwriters (id, brokerage_id, company_id, name, writes) values
  ('80000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'Una Reed', '{home}'),
  ('80000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 'Bo Lark', '{home}'),
  ('80000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', 'Ed Far', '{home}');

-- Runs `q` as one person and compares the rows it touched, or its error code.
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
create function pg_temp.is(label text, q text, want text) returns text language plpgsql as $$
declare got text;
begin execute q into got; return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']'; end $$;
insert into public.placements (id, brokerage_id, asset_id, cover, note) values
  ('90000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'our note'),
  ('90000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'Theirs', '');
insert into public.placement_lines (id, brokerage_id, placement_id, underwriter_id, stage, sent_on, premium, limits, deductible, leaves_out, reason, note)
select ('a0000000-0000-0000-0000-00000000000' || n)::uuid, ('20000000-0000-0000-0000-00000000000' || b)::uuid, ('90000000-0000-0000-0000-00000000000' || b)::uuid,
       ('80000000-0000-0000-0000-00000000000' || u)::uuid, 'offered', '2026-12-01', premium, 'Dwelling: $1,850,000', '2% hurricane', 'Flood', 'a reason', 'a note'
from (values (1, 1, 1, 4200), (2, 1, 3, 5100), (3, 2, 2, 900)) v (n, b, u, premium);
create function pg_temp.line(n int, what text) returns text language sql as $$ select format('update public.placement_lines set %s where id = %L', what, 'a0000000-0000-0000-0000-00000000000' || n) $$;
create function pg_temp.pick(n int, seen text default null) returns text language sql as $$
  select format('select 1 where public.choose_quote(%L, %s) is not null', 'a0000000-0000-0000-0000-00000000000' || n, coalesce(seen, format('(select seen from public.client_quotes where id = %L)', 'a0000000-0000-0000-0000-00000000000' || n))) $$;
-- The stamp as the owner of the database reads it, for someone who cannot read it themselves.
create function pg_temp.stamp(n int) returns text language sql as $$ select quote_literal(md5(jsonb_build_array(p.asset_name, p.cover, l.company_name, l.market, l.premium, l.premium_period, l.limits, l.deductible, l.leaves_out, l.valid_until)::text))
  from public.placement_lines l join public.placements p on p.id = l.placement_id where l.id = ('a0000000-0000-0000-0000-00000000000' || n)::uuid $$;

\t on
begin;
create function pg_temp.told(who text, label text, want text) returns text language sql as $$
  select pg_temp.check_as(who, label, $q$select * from public.client_quotes where stage = 'withdrawn'$q$, want) $$;
select pg_temp.told('a', 'nothing is withdrawn at first', '0');
select pg_temp.check_as('c', 'a quote nobody chose is taken back', pg_temp.line(2, $$stage = 'quoted'$$), '1');
select pg_temp.told('a', 'and the client is told nothing', '0');
select pg_temp.check_as('c', 'it is shown again', pg_temp.line(2, $$stage = 'offered'$$), '1');
select pg_temp.check_as('a', 'the client chooses one', pg_temp.pick(1), '1');
select pg_temp.told('a', 'which is not withdrawn', '0');

-- Every way it can leave the client's page, but a bind.
create function pg_temp.out(v text) returns setof text language plpgsql as $$
begin
  return next pg_temp.check_as('c', 'the chosen one becomes ' || v, pg_temp.line(1, format('stage = %L', v)), '1');
  return next pg_temp.told('a', '  the client is told', '1');
  return next pg_temp.check_as('a', '  once, beside the other', 'select * from public.client_quotes', '2');
  return next pg_temp.check_as('a', '  and cannot choose it', pg_temp.pick(1), '0');
  return next pg_temp.check_as('c', '  shown again', pg_temp.line(1, $q$stage = 'offered'$q$), '1');
  return next pg_temp.told('a', '  it is not withdrawn', '0');
  return next pg_temp.check_as('a', '  and is still their choice', 'select * from public.client_quotes where chosen_at is not null', '1');
end $$;
select pg_temp.out(s) from unnest(array['sent', 'details', 'quoted', 'declined', 'not_taken']) s;
select pg_temp.told(w, 'nobody else is told: ' || w, e) from (values ('b', '0'), ('c', '0'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('0', '42501')) r (w, e);

-- What they are told: the terms they agreed to, and nothing the broker has typed since.
select pg_temp.check_as('c', 'declined, with other terms, a reason and a note', pg_temp.line(1, $$stage = 'declined', premium = 9999, limits = 'later', deductible = 'later', leaves_out = 'later', valid_until = '2030-01-01', reason = 'secret', note = 'secret'$$), '1');
create function pg_temp.reads(who text, q text) returns text language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  set local role authenticated;
  execute q into got;
  reset role;
  return got;
end $$;
select case when got = want then 'ok   ' else 'FAIL ' end || 'the client reads what they chose [' || got || ']'
from (select pg_temp.reads('a', $$select concat_ws('|', cover, company_name, market, stage, premium, premium_period, limits, deductible, leaves_out, coalesce(valid_until::text, 'none'), chosen_changed) from public.client_quotes where stage = 'withdrawn'$$) as got,
  'Homeowners|Alder Mutual|surplus|withdrawn|4200|yr|Dwelling: $1,850,000|2% hurricane|Flood|none|f' as want) r;
select case when got !~ 'secret|later|9999|2030|declined|Una' then 'ok   ' else 'FAIL ' end || 'and nothing of the broker''s'
from (select pg_temp.reads('a', $$select string_agg(q::text, ' ') from public.client_quotes q$$) as got) r;

-- Their next choice ends it.
select pg_temp.check_as('a', 'the client chooses the other', pg_temp.pick(2), '1');
select pg_temp.told('a', 'the first is no longer news', '0');

-- A closed placement takes back what was shown.
select pg_temp.check_as('c', 'the placement closes', $$update public.placements set closed_at = now()$$, '1');
select pg_temp.told('a', 'the client is told', '1');
select pg_temp.check_as('a', 'and sees no other quote', 'select * from public.client_quotes', '1');
select pg_temp.check_as('c', 'it opens again', $$update public.placements set closed_at = null$$, '1');
select pg_temp.told('a', 'and nothing is withdrawn', '0');

-- Once another is bound, that is the news.
select pg_temp.check_as('c', 'the chosen one is not taken', pg_temp.line(2, $$stage = 'not_taken'$$), '1');
select pg_temp.told('a', 'the client is told', '1');
select pg_temp.check_as('c', 'the other is bound', pg_temp.line(1, $$stage = 'bound'$$), '1');
select pg_temp.told('a', 'and the withdrawn one goes', '0');
select pg_temp.check_as('a', 'leaving the bound one', $$select * from public.client_quotes where stage = 'bound'$$, '1');
select pg_temp.check_as('c', 'its policy is issued', pg_temp.line(1, $$stage = 'issued'$$), '1');
select pg_temp.told('a', 'and it stays gone', '0');
select pg_temp.check_as('c', 'the bind falls through', pg_temp.line(1, $$stage = 'declined', reason = 'x'$$), '1');
select pg_temp.told('a', 'and the client is told again', '1');

-- For 30 days, counted from when it was taken back.
update public.placement_lines set stage_at = now() - interval '29 days';
select pg_temp.told('a', 'after 29 days it is still there', '1');
update public.placement_lines set stage_at = now() - interval '31 days';
select pg_temp.told('a', 'after 31 it is gone', '0');
select pg_temp.check_as('c', 'a new note on it', pg_temp.line(2, $$note = 'x'$$), '1');
select pg_temp.told('a', 'does not bring it back', '0');
select pg_temp.check_as('c', 'nor does closing the placement', $$update public.placements set closed_at = now()$$, '1');
select pg_temp.told('a', 'after it was long gone', '0');
update public.placements set closed_at = now() - interval '31 days';
select pg_temp.check_as('c', 'a line tidied up', pg_temp.line(2, $$stage = 'declined', reason = 'x'$$), '1');
select pg_temp.told('a', 'after the placement closed long ago is no news', '0');
update public.placements set closed_at = null;
select pg_temp.told('a', 'in an open one it counts anew', '1');
update public.placement_lines set stage = 'offered' where id::text like '%2';
update public.placement_lines set stage_at = now() - interval '90 days';
update public.placements set closed_at = now() - interval '29 days';
select pg_temp.told('a', 'a placement closed 29 days ago still tells', '1');
update public.placements set closed_at = now() - interval '31 days';
select pg_temp.told('a', 'one closed 31 days ago does not', '0');
update public.placements set closed_at = now();

-- The same gates as the quotes themselves.
select pg_temp.told('a', 'told while it is recent', '1');
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-00000000000a', 'verified');
select pg_temp.told('a', 'not before their second step', '0');
delete from auth.mfa_factors where user_id = '00000000-0000-0000-0000-00000000000a';
update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000002' where full_name = 'A';
select pg_temp.told('a', 'nor after they leave the brokerage', '0');
rollback;

select pg_temp.is('only a signed-in person may call it', $$select proacl::text from pg_proc where oid = 'private.client_quote_rows()'::regprocedure$$, '{postgres=X/postgres,authenticated=X/postgres}');
select pg_temp.is('it still runs as its owner with no search path', $$select prosecdef::text || array_to_string(proconfig, ',') from pg_proc where oid = 'private.client_quote_rows()'::regprocedure$$, 'truesearch_path=""');
