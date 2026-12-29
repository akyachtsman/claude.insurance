-- Access checks for 20261229_client_quotes.sql, on top of 20261229014631_placements.sql. Run on a LOCAL copy
-- of the schema only: it writes rows. Every line of output must start with "ok".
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
-- Who reads quotes. Only the client, and only their own.
select pg_temp.check_as(w, 'quotes for ' || w, 'select * from public.client_quotes', e) from (values ('a', '2'), ('b', '1'), ('c', '0'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('0', '42501')) r (w, e);
select pg_temp.check_as(w, 'choices for ' || w, 'select * from public.quote_choices', case w when '0' then '42501' else '0' end) from unnest(array['a', 'b', 'c', 'd', 'e', 'f', '9', '0']) w;
select pg_temp.check_as('a', 'the client still reads no placement', 'select * from public.placements', '0');
select pg_temp.check_as('a', 'nor a line', 'select * from public.placement_lines', '0');
select pg_temp.is('the columns a client gets, and no others', $$select string_agg(column_name, ' ' order by ordinal_position) from information_schema.columns where table_name = 'client_quotes'$$,
  'id placement_id asset_id asset_name cover request_id company_name market stage premium premium_period limits deductible leaves_out valid_until seen chosen_at chosen_changed');
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-00000000000b', 'verified');
select pg_temp.check_as('b', 'a client who skipped their second step reads none', 'select * from public.client_quotes', '0');
select pg_temp.check_as('b', 'and chooses none', pg_temp.pick(3, pg_temp.stamp(3)), '42501');

-- Only what the broker shows.
create function pg_temp.at(v text, seen_by_client text) returns setof text language plpgsql as $$
begin
  perform pg_temp.check_as('c', '', pg_temp.line(1, format('stage = %L', v)), '1');
  return next pg_temp.is(v || ' is ' || case seen_by_client when '1' then 'shown' else 'kept back' end, $q$select count(*)::text from public.placement_lines where id::text like '%1' and stage = '$q$ || v || '''', '1');
  return next pg_temp.check_as('a', '  to the client', $q$select * from public.client_quotes where id::text like '%1'$q$, seen_by_client);
end $$;
select pg_temp.at(s, e) from (values ('sent', '0'), ('details', '0'), ('quoted', '0'), ('declined', '0'), ('not_taken', '0'), ('bound', '1'), ('issued', '1'), ('offered', '1')) v (s, e);
rollback;

begin;
-- Choosing.
select pg_temp.check_as(w, 'nobody else chooses: ' || w, pg_temp.pick(1, pg_temp.stamp(1)), '42501') from unnest(array['b', 'c', 'd', 'e', 'f', '9', '0']) w;
select pg_temp.check_as('a', 'not a quote for someone else', pg_temp.pick(3, pg_temp.stamp(3)), '42501');
select pg_temp.check_as('a', 'not one they did not see as it is', pg_temp.pick(1, '''2026-01-01'''), '0');
select pg_temp.check_as('a', 'nor with no stamp', pg_temp.pick(1, 'null'), '0');
select pg_temp.check_as('a', 'the client chooses one', pg_temp.pick(1), '1');
select pg_temp.check_as('a', 'and sees it is chosen', 'select * from public.client_quotes where chosen_at is not null and not chosen_changed', '1');
select pg_temp.check_as('a', 'choosing it again', pg_temp.pick(1), '1');
select pg_temp.is('adds no second record', 'select count(*)::text from public.quote_choices', '1');
select pg_temp.is('with the terms as they stood', $$select concat_ws('|', brokerage_id, asset_name, cover, company_name, market, premium, premium_period, limits, deductible, leaves_out) from public.quote_choices$$, '20000000-0000-0000-0000-000000000001|Lake house|Homeowners|Alder Mutual|surplus|4200|yr|Dwelling: $1,850,000|2% hurricane|Flood');
select pg_temp.check_as(w, 'who reads the choice: ' || w, 'select * from public.quote_choices', e) from (values ('a', '0'), ('b', '0'), ('c', '1'), ('d', '0'), ('e', '0'), ('f', '0'), ('9', '0'), ('0', '42501')) r (w, e);
select pg_temp.check_as(w, 'nobody writes one directly: ' || w, $$insert into public.quote_choices (placement_id) values (null)$$, '42501') from unnest(array['a', 'c', '0']) w;
select pg_temp.check_as(w, 'nor changes one: ' || w, $$update public.quote_choices set premium = 1$$, '42501') from unnest(array['a', 'c', '0']) w;
select pg_temp.check_as(w, 'nor deletes one: ' || w, $$delete from public.quote_choices$$, '42501') from unnest(array['a', 'c', '0']) w;
select pg_temp.check_as('a', 'changing their mind', pg_temp.pick(2), '1');
select pg_temp.check_as('a', 'leaves one chosen, the other', $$select * from public.client_quotes where chosen_at is not null and id::text like '%2'$$, '1');
select pg_temp.check_as('a', 'and no more than one', 'select * from public.client_quotes where chosen_at is not null', '1');

-- The broker changes the terms afterwards.
select pg_temp.check_as('c', 'a new note', pg_temp.line(2, $$note = 'x'$$), '1');
select pg_temp.check_as('a', 'does not undo the choice', 'select * from public.client_quotes where chosen_at is not null and not chosen_changed', '1');
select pg_temp.check_as('c', 'a new premium', pg_temp.line(2, 'premium = 6000'), '1');
select pg_temp.check_as('a', 'is flagged', 'select * from public.client_quotes where chosen_changed', '1');
select pg_temp.check_as('a', 'and can be chosen anew', pg_temp.pick(2), '1');
select pg_temp.check_as('a', 'which settles it', 'select * from public.client_quotes where chosen_changed', '0');
select pg_temp.is('three records in all', 'select count(*)::text from public.quote_choices', '3');
-- Each term the client is shown: changing it flags the choice, refuses the page they had, and is chosen anew.
create function pg_temp.moved(what text, q text) returns setof text language plpgsql as $$
declare old text := pg_temp.stamp(2);
begin
  return next pg_temp.check_as('c', 'the broker changes ' || what, q, '1');
  return next pg_temp.check_as('a', '  flagged', 'select * from public.client_quotes where chosen_changed', '1');
  return next pg_temp.check_as('a', '  not by the page they had', pg_temp.pick(2, old), '0');
  return next pg_temp.check_as('a', '  chosen anew', pg_temp.pick(2), '1');
  return next pg_temp.check_as('a', '  and settled', 'select * from public.client_quotes where chosen_changed', '0');
end $$;
select pg_temp.moved(split_part(x, ' ', 1), pg_temp.line(2, x)) from unnest(array['premium = 6100', $$premium_period = 'mo'$$, $$limits = 'Less'$$, $$deductible = '5%'$$, $$leaves_out = 'Wind'$$, $$valid_until = '2099-01-05'$$]) x;
select pg_temp.moved('cover', $$update public.placements set cover = 'Flood only' where cover = 'Homeowners'$$);
select pg_temp.is('and the record says so', 'select cover || valid_until from public.quote_choices order by id desc limit 1', 'Flood only2099-01-05');
create function pg_temp.noted() returns setof text language plpgsql as $$
declare old text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}', true);
  select quote_literal(seen) into old from public.client_quotes where id::text like '%1';
  return next pg_temp.check_as('c', 'a note while they read', pg_temp.line(1, $q$note = 'y', reason = 'z'$q$), '1');
  return next pg_temp.check_as('a', 'does not refuse them', pg_temp.pick(1, old), '1');
end $$;
select pg_temp.noted();

-- Taken back or closed is "no longer offered", not someone else's.
select pg_temp.check_as('c', 'a quote is taken back', pg_temp.line(1, $$stage = 'quoted'$$), '1');
select pg_temp.check_as('a', 'choosing it is refused quietly', pg_temp.pick(1, pg_temp.stamp(1)), '0');
select pg_temp.check_as('c', 'offered again', pg_temp.line(1, $$stage = 'offered'$$), '1');
select pg_temp.check_as('c', 'then the placement closes', $$update public.placements set closed_at = now()$$, '1');
select pg_temp.check_as('a', 'choosing is refused quietly', pg_temp.pick(1, pg_temp.stamp(1)), '0');
select pg_temp.check_as('c', 'and it opens again', $$update public.placements set closed_at = null$$, '1');

-- What cannot be chosen any more.
select pg_temp.check_as('c', 'past its date', pg_temp.line(1, $$valid_until = (now() at time zone 'America/Los_Angeles')::date - 1$$), '1');
select pg_temp.check_as('a', 'it is refused', pg_temp.pick(1), '0');
select pg_temp.check_as('c', 'on its last day', pg_temp.line(1, $$valid_until = (now() at time zone 'America/Los_Angeles')::date$$), '1');
select pg_temp.check_as('a', 'it is not', pg_temp.pick(1), '1');
select pg_temp.check_as('c', 'one is bound', pg_temp.line(1, $$stage = 'bound'$$), '1');
select pg_temp.check_as('a', 'the bound one is not chosen again', pg_temp.pick(1), '0');
select pg_temp.check_as('a', 'nor the other', pg_temp.pick(2), '0');
select pg_temp.check_as('c', 'the placement closes', $$update public.placements set closed_at = now()$$, '1');
select pg_temp.check_as('a', 'the bound one stays, the other goes', 'select * from public.client_quotes', '1');
insert into public.quote_choices (placement_id, brokerage_id, line_id, seen, asset_name, cover, company_name, market, premium, premium_period, limits, deductible, leaves_out)
  select placement_id, brokerage_id, id, 'x', 'X', 'X', 'X', 'standard', 1, 'yr', '', '', '' from public.placement_lines, generate_series(1, 100) where id::text like '%2';
update public.placements set closed_at = null;
update public.placement_lines set stage = 'offered' where id::text like '%1';
select pg_temp.check_as('a', 'choosing back and forth ends', pg_temp.pick(1), '54000');
update public.quote_choices set chosen_at = chosen_at - interval '1 day';
select pg_temp.check_as('a', 'until the next day', pg_temp.pick(1), '1');

-- A client who leaves the brokerage, or is no longer a client.
update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000002' where full_name = 'A';
select pg_temp.check_as('a', 'a client who left sees no old quotes', 'select * from public.client_quotes', '0');
select pg_temp.check_as(w, 'and their choices are read by nobody: ' || w, 'select * from public.quote_choices', '0') from unnest(array['c', 'e']) w;
update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000001', role = 'broker' where full_name = 'A';
select pg_temp.check_as('a', 'a broker gets no client quotes', 'select * from public.client_quotes', '0');
select pg_temp.is('row security is on', $$select relrowsecurity::text from pg_class where relname = 'quote_choices'$$, 'true');
rollback;

-- Every table a signed-in person can reach asks for the second step.
select pg_temp.is('the new table asks for the second step', $$select count(*)::text from pg_policies where tablename = 'quote_choices' and policyname = 'second_step' and permissive = 'RESTRICTIVE'$$, '1');
