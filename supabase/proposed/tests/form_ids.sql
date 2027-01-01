-- Checks for migrations/20270101095527_form_ids.sql. Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
-- a, b: clients of "Ours". c: their broker. e: a broker of "Elsewhere".
insert into auth.users (id, email, email_confirmed_at)
select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com', now() from unnest(array['a','b','c','e']) w;
insert into public.brokerages (id, name) values ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id)
select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w, r, ('20000000-0000-0000-0000-00000000000' || b)::uuid
from (values ('a','client',1), ('b','client',1), ('c','broker',1), ('e','broker',2)) v (w, r, b);
insert into public.entities (id, owner, kind, name)
select ('30000000-0000-0000-0000-00000000000' || w)::uuid, ('00000000-0000-0000-0000-00000000000' || w)::uuid, 'personal', 'Me' from unnest(array['a','b']) w;
insert into public.assets (id, entity_id, type, name)
select ('40000000-0000-0000-0000-00000000000' || w)::uuid, ('30000000-0000-0000-0000-00000000000' || w)::uuid, 'home', 'Home' from unnest(array['a','b']) w;
insert into public.policies (id, asset_id, line, number, status) values ('50000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'Homeowners', 'HO-1', 'active');
insert into public.desk_companies (id, brokerage_id, name) values
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Ours Mutual'), ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Elsewhere Mutual');
insert into public.enhancement_requests (id, owner, subject, message) values ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 's', 'm');

-- Runs `q` as one person and compares the outcome: a row count, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  set local role authenticated;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;

-- One way to add to each table: who may, and one who may not add that same row.
create temp table adds (n int, rel text, who text, other text, cols text, vals text);
insert into adds values
  (1, 'enhancement_requests', 'a', 'b', 'owner, subject, message', $$'00000000-0000-0000-0000-00000000000a', 's', 'm'$$),
  (2, 'request_messages', 'a', 'b', 'request_id, body', $$'10000000-0000-0000-0000-00000000000a', 'hello'$$),
  (3, 'inventory_items', 'a', 'b', 'asset_id, room, name', $$'40000000-0000-0000-0000-00000000000a', 'Kitchen', 'Table'$$),
  (4, 'outreach_decisions', 'a', 'b', 'owner, asset_id, asset_name, finding, title, decision', $$'00000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'Home', 'flood', 'Flood', 'declined'$$),
  (5, 'outreach_messages', 'c', 'e', 'owner, campaign, subject, body', format($$'00000000-0000-0000-0000-00000000000a', %L, 's', 'b'$$, (select id from public.outreach_campaigns order by id limit 1))),
  (6, 'policy_documents', 'c', 'e', 'policy_id, kind, name, file_type', $$'50000000-0000-0000-0000-00000000000a', 'id_cards', 'Card', 'application/pdf'$$),
  (7, 'desk_underwriters', 'c', 'e', 'company_id, name, writes', $$'60000000-0000-0000-0000-000000000001', 'Uma', '{home}'$$);
create function pg_temp.adding(a adds, own text) returns text language sql as $$
  select format('insert into public.%I (id, %s) values (%L, %s)', a.rel, a.cols, '9000000' || a.n || '-0000-0000-0000-00000000000' || own, a.vals) $$;

select pg_temp.check_as(a.who, a.rel || ': the form names the row it adds', pg_temp.adding(a, '1'), '1') from adds a order by n;
select pg_temp.check_as(a.who, a.rel || ': sent again, it is there already', pg_temp.adding(a, '1'), '23505') from adds a order by n;
select pg_temp.check_as(a.who, a.rel || ': with no id the database still picks one', format('insert into public.%I (%s) values (%s)', a.rel, a.cols, a.vals), '1') from adds a order by n;
-- An id opens nothing: who may add the row is asked as before.
select pg_temp.check_as(a.other, a.rel || ': somebody else still cannot add it', pg_temp.adding(a, '2'), case a.rel when 'inventory_items' then '42501' when 'policy_documents' then '42501' when 'desk_underwriters' then '23503' else '42501' end) from adds a order by n;
select pg_temp.check_as(a.who, a.rel || ': the id cannot be changed', format($$update public.%I set id = gen_random_uuid() where id = %L$$, a.rel, '9000000' || a.n || '-0000-0000-0000-000000000001'), '42501') from adds a order by n;
-- One id, two brokerages: the second is refused, and the first keeps its row.
select pg_temp.check_as('e', 'a broker elsewhere cannot take an id in use', $$insert into public.desk_underwriters (id, company_id, name, writes) values ('90000007-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', 'Theirs', '{home}')$$, '23505');
select case when count(*) = 1 then 'ok   ' else 'FAIL ' end || 'and the row in use is as it was' from public.desk_underwriters where id = '90000007-0000-0000-0000-000000000001' and name = 'Uma';
-- The place of a document's file is still the database's to say, from that id.
select case when file_path = policy_id || '/' || id || '.pdf' and added_by::text like '%c' and filed_at is null then 'ok   ' else 'FAIL ' end || 'a document''s path, author and state are the database''s'
from public.policy_documents where id = '90000006-0000-0000-0000-000000000001';
