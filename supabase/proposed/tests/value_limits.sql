-- What the database refuses to store, whatever the page sends: the longest value goes in, one more
-- character does not. Run on a LOCAL copy of the schema only: it writes rows. Every line of output must
-- start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c']) w;
insert into public.brokerages (id, name) values ('20000000-0000-0000-0000-000000000001', 'Ours');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me');
insert into public.assets (id, entity_id, type, name) values
  ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', 'home', 'Home'),
  ('40000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-00000000000b', 'home', 'Home');
insert into public.desk_companies (id, brokerage_id, name) values ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Alder');

-- Runs `q` as one person ('0' is a visitor) and undoes it: a row count, or an error code.
create function pg_temp.outcome(who text, q text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', case when who = '0' then '' else json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text end, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    execute q; get diagnostics n = row_count;
    raise exception using errcode = 'ZZ000', message = n::text;
  exception when sqlstate 'ZZ000' then got := sqlerrm; when others then got := sqlstate;
  end;
  reset role;
  return got;
end $$;
create function pg_temp.check_as(who text, label text, q text, want text) returns text language sql as $$
  select case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ']' from pg_temp.outcome(who, q) got $$;
-- One row of `tbl` with `cols` set to these SQL values, over the ones a good row needs.
create function pg_temp.ins(tbl text, vals jsonb) returns text language sql as $$
  select format('insert into public.%s (%s) values (%s)', tbl, string_agg(k, ', ' order by k), string_agg(v, ', ' order by k))
  from jsonb_each_text((case tbl
    when 'leads' then '{"domain": "''residential''", "contact_name": "''N''", "contact_email": "''n@example.com''"}'
    when 'desk_companies' then '{"name": "''Birch''"}'
    when 'desk_underwriters' then '{"company_id": "''50000000-0000-0000-0000-000000000001''", "name": "''U''", "writes": "''{home}''"}'
    when 'outreach_messages' then '{"owner": "''00000000-0000-0000-0000-00000000000a''", "campaign": "''uninsured''", "subject": "''S''", "body": "''B''"}'
    when 'outreach_decisions' then '{"asset_id": "''40000000-0000-0000-0000-00000000000a''", "asset_name": "''Home''", "finding": "''flood''", "title": "''T''", "decision": "''declined''"}'
    when 'enhancement_requests' then '{"owner": "''00000000-0000-0000-0000-00000000000a''", "subject": "''S''", "message": "''M''"}'
    when 'request_messages' then '{"request_id": "''60000000-0000-0000-0000-000000000001''", "body": "''B''"}'
    end)::jsonb || vals) e(k, v) $$;
insert into public.enhancement_requests (id, owner, subject, message) values ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'S', 'M');

\t on
-- Text columns: exactly the limit goes in, one more is refused; where a value is needed, blank is refused.
select pg_temp.check_as(who, tbl || '.' || col || ' ' || t.label, pg_temp.ins(tbl, jsonb_build_object(col, format('repeat(''x'', %s)', t.n))),
  -- A visitor's lead meets the row policy first, which holds the name's limit too.
  case when col = 'contact_name' and t.want <> '1' then '42501' else t.want end)
from (values
  ('0', 'leads', 'contact_name', 120, true), ('0', 'leads', 'contact_email', 200, false), ('0', 'leads', 'contact_phone', 40, false),
  ('a', 'enhancement_requests', 'subject', 200, true), ('a', 'enhancement_requests', 'message', 4000, true), ('a', 'enhancement_requests', 'context', 300, false),
  ('a', 'request_messages', 'body', 4000, true),
  ('c', 'desk_companies', 'name', 120, true), ('c', 'desk_companies', 'partner', 120, false), ('c', 'desk_companies', 'since', 20, false), ('c', 'desk_companies', 'strength', 20, false),
  ('c', 'desk_underwriters', 'name', 120, true), ('c', 'desk_underwriters', 'title', 120, false), ('c', 'desk_underwriters', 'phone', 40, false),
  ('c', 'desk_underwriters', 'about', 1000, false), ('c', 'desk_underwriters', 'submit', 500, false),
  ('c', 'outreach_messages', 'subject', 200, true), ('c', 'outreach_messages', 'body', 4000, true), ('c', 'outreach_messages', 'asset_name', 200, false),
  ('a', 'outreach_decisions', 'asset_name', 200, true), ('a', 'outreach_decisions', 'finding', 200, true), ('a', 'outreach_decisions', 'title', 200, true), ('a', 'outreach_decisions', 'reason', 1000, false)
) v(who, tbl, col, lim, needed)
cross join lateral (values ('takes ' || lim, lim, '1'), ('refuses ' || lim + 1, lim + 1, '23514'), ('refuses blank', 0, '23514')) t(label, n, want)
where needed or t.n > 0;

-- Everything else a column accepts or refuses.
select pg_temp.check_as(who, tbl || ' ' || vals, pg_temp.ins(tbl, vals::jsonb), want) from (values
  ('0', 'leads', '{"domain": "''marine''"}', '42501'),
  ('0', 'leads', '{"contact_email": "null"}', '42501'),
  ('0', 'leads', '{"contact_email": "null", "contact_phone": "''5551234''"}', '1'),
  ('c', 'desk_companies', '{"kind": "''bank''"}', '23514'),
  ('c', 'desk_companies', '{"market": "''grey''"}', '23514'),
  ('c', 'desk_companies', '{"network": "''maybe''"}', '23514'),
  ('c', 'desk_companies', '{"name": "''   ''"}', '23514'),
  ('c', 'desk_companies', '{"name": "'' ALDER ''"}', '23505'),
  ('c', 'desk_underwriters', '{"writes": "''{}''"}', '23514'),
  ('c', 'desk_underwriters', '{"days": "365"}', '1'),
  ('c', 'desk_underwriters', '{"days": "366"}', '23514'),
  ('c', 'desk_underwriters', '{"days": "-1"}', '23514'),
  ('c', 'desk_underwriters', '{"min_value": "-1"}', '23514'),
  ('c', 'desk_underwriters', '{"min_value": "10", "max_value": "10"}', '1'),
  ('c', 'desk_underwriters', '{"min_value": "10", "max_value": "9"}', '23514'),
  ('c', 'desk_underwriters', '{"email": "''not an address''"}', '23514'),
  ('c', 'desk_underwriters', '{"email": "''a@b?cc=x@y''"}', '23514'),
  ('c', 'desk_underwriters', '{"needs": "array_fill(''x''::text, array[20])"}', '1'),
  ('c', 'desk_underwriters', '{"needs": "array_fill(''x''::text, array[21])"}', '23514'),
  ('c', 'outreach_messages', '{"body": "''Hello {first_name}''"}', '23514'),
  ('c', 'outreach_messages', '{"subject": "''About {asset}''"}', '23514'),
  ('c', 'outreach_messages', '{"campaign": "''invented''"}', '42501'),
  ('a', 'outreach_decisions', '{"decision": "''agreed''"}', '42501'),
  ('a', 'enhancement_requests', '{"kind": "''gift''"}', '23514')
) v(who, tbl, vals, want);

-- A client's choice of messages, kind by kind; an account notice is not a choice.
create function pg_temp.sendable(who text, choices text) returns text language plpgsql as $$
declare c record; got text := '';
begin
  execute 'update public.profiles set ' || choices || ' where id = ''00000000-0000-0000-0000-00000000000a''';
  for c in select kind, min(id) as id from public.outreach_campaigns group by kind order by kind loop
    if pg_temp.outcome(who, pg_temp.ins('outreach_messages', jsonb_build_object('campaign', quote_literal(c.id)))) = '1' then got := got || ' ' || c.kind; end if;
  end loop;
  update public.profiles set outreach_offers = true, outreach_reviews = true, outreach_updates = true;
  return ltrim(got);
end $$;
select case when got = want then 'ok   ' else 'FAIL ' end || label || ': ' || got from (values
  ('c', 'every kind reaches a client who takes them all', 'outreach_offers = true', 'account offer review update'),
  ('c', 'offers off', 'outreach_offers = false', 'account review update'),
  ('c', 'reviews off', 'outreach_reviews = false', 'account offer update'),
  ('c', 'updates off', 'outreach_updates = false', 'account offer review'),
  ('c', 'all off leaves account notices', 'outreach_offers = false, outreach_reviews = false, outreach_updates = false', 'account'),
  ('a', 'a client sends none to themselves', 'outreach_offers = true', '')
) v(who, label, choices, want) cross join lateral pg_temp.sendable(who, choices) got;
select pg_temp.check_as('c', 'a message about another client''s asset is refused', pg_temp.ins('outreach_messages', '{"asset_id": "''40000000-0000-0000-0000-00000000000b''"}'), '42501');
select pg_temp.check_as('c', 'about the client''s own it goes', pg_temp.ins('outreach_messages', '{"asset_id": "''40000000-0000-0000-0000-00000000000a''"}'), '1');

-- How a gap is settled: the client keeps it as it is, the broker says why it is not needed.
select pg_temp.check_as(who, case who when 'a' then 'the client: ' else 'the broker: ' end || vals,
  pg_temp.ins('outreach_decisions', vals::jsonb || '{"owner": "''00000000-0000-0000-0000-00000000000a''"}'), want) from (values
  ('a', '{"decision": "''declined''"}', '1'), ('a', '{"decision": "''reopened''"}', '1'), ('a', '{"decision": "''dismissed''", "reason": "''R''"}', '42501'),
  ('c', '{"decision": "''dismissed''", "reason": "''R''"}', '1'), ('c', '{"decision": "''reopened''"}', '1'), ('c', '{"decision": "''declined''"}', '42501'),
  ('c', '{"decision": "''dismissed''"}', '23514'), ('c', '{"decision": "''dismissed''", "reason": "''  ''"}', '23514')
) v(who, vals, want);

-- What the database writes itself, whatever was sent.
begin;
update public.help_settings set updated_at = '2020-01-01', updated_by = null;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-00000000000c", "aal": "aal1"}', true) \g /dev/null
set local role authenticated;
update public.help_settings set model = 'claude-haiku-5-5';
reset role;
select case when count(*) filter (where model = 'claude-haiku-5-5' and updated_at = now() and updated_by = '00000000-0000-0000-0000-00000000000c') = 1 then 'ok   ' else 'FAIL ' end || 'a change of model says who and when' from public.help_settings;
rollback;
select pg_temp.check_as('c', 'a model not on the list is refused', $$update public.help_settings set model = 'claude-opus-3'$$, '23514');
select pg_temp.check_as('c', 'a company with people on the list cannot be removed', $$with u as (insert into public.desk_underwriters (company_id, name, writes) values ('50000000-0000-0000-0000-000000000001', 'U', '{home}') returning 1) delete from public.desk_companies$$, '23503');
begin;
update public.enhancement_requests set requested_notified_at = '2026-01-01', approved_notified_at = '2026-01-01';
create function pg_temp.stamp(col text, val text) returns text language plpgsql as $$
begin execute format('update public.enhancement_requests set %I = %s', col, val); return 'stored'; exception when others then return sqlstate; end $$;
select case when pg_temp.stamp(col, val) = want then 'ok   ' else 'FAIL ' end || col || ' set to ' || val || ' once stamped: ' || want
from unnest(array['requested_notified_at', 'approved_notified_at']) col
cross join (values ('now()', '42501'), ('null', '42501'), ('''2026-01-01''', 'stored')) v(val, want);
rollback;
