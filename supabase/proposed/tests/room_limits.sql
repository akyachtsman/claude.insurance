-- Checks for room_limits: how much one person can store, and where a request's file may point.
-- Run on a LOCAL copy of the schema only: it writes rows. Every line of output must start with "ok".
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'b', 'c', 'd', 'e']) w;
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Demo', true), ('20000000-0000-0000-0000-000000000002', 'Private', false);
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'B', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'client', '20000000-0000-0000-0000-000000000002');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000c', 'personal', 'Me');
insert into public.enhancement_requests (id, owner, subject, message, created_at) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 's', 'm', now() - interval '2 days'),
  ('10000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000c', 's', 'm', now() - interval '2 days');

-- Runs `q` as one person, undoes it unless `keep`, and compares: a row count, or an error code.
create function pg_temp.check_as(who text, label text, want text, q text, keep boolean default false) returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
  set local role authenticated;
  begin
    execute q; get diagnostics n = row_count; got := n::text;
    if not keep then raise exception using errcode = 'ZZ000'; end if;
  exception when sqlstate 'ZZ000' then null; when others then got := sqlstate;
  end;
  reset role;
  return case when got = want then 'ok   ' else 'FAIL ' end || label || ' [' || got || ', wanted ' || want || ']';
end $$;

\t on
begin;
-- Each list, at its last place and one past it, in one statement and one after another.
select pg_temp.check_as(who, format('%s %s: %s fit', kind, tbl, n), n::text, format(q, n)) from (values
  ('a', 'demo', 'requests', 20, 'insert into public.enhancement_requests (owner, subject, message) select auth.uid(), ''s'', ''m'' from generate_series(1, %s)'),
  ('c', 'client', 'requests', 50, 'insert into public.enhancement_requests (owner, subject, message) select auth.uid(), ''s'', ''m'' from generate_series(1, %s)'),
  ('a', 'demo', 'messages', 60, 'insert into public.request_messages (request_id, body) select ''10000000-0000-0000-0000-00000000000a'', ''m'' from generate_series(1, %s)'),
  ('c', 'client', 'messages', 300, 'insert into public.request_messages (request_id, body) select ''10000000-0000-0000-0000-00000000000c'', ''m'' from generate_series(1, %s)'),
  ('a', 'demo', 'entities', 199, 'insert into public.entities (owner, kind, name) select auth.uid(), ''business'', ''n'' from generate_series(1, %s)'),
  ('c', 'client', 'entities', 999, 'insert into public.entities (owner, kind, name) select auth.uid(), ''business'', ''n'' from generate_series(1, %s)'),
  ('a', 'demo', 'assets', 300, 'insert into public.assets (entity_id, type, name) select ''30000000-0000-0000-0000-00000000000a'', ''home'', ''n'' from generate_series(1, %s)'),
  ('c', 'client', 'assets', 3000, 'insert into public.assets (entity_id, type, name) select ''30000000-0000-0000-0000-00000000000c'', ''home'', ''n'' from generate_series(1, %s)'),
  ('b', 'demo', 'companies', 300, 'insert into public.desk_companies (name) select ''c'' || g from generate_series(1, %s) g'),
  ('d', 'broker', 'companies', 1000, 'insert into public.desk_companies (name) select ''c'' || g from generate_series(1, %s) g')
) t(who, kind, tbl, n, q);
select pg_temp.check_as(who, format('%s %s: one more does not', kind, tbl), '54000', format(q, n + 1)) from (values
  ('a', 'demo', 'requests', 20, 'insert into public.enhancement_requests (owner, subject, message) select auth.uid(), ''s'', ''m'' from generate_series(1, %s)'),
  ('c', 'client', 'requests', 50, 'insert into public.enhancement_requests (owner, subject, message) select auth.uid(), ''s'', ''m'' from generate_series(1, %s)'),
  ('a', 'demo', 'messages', 60, 'insert into public.request_messages (request_id, body) select ''10000000-0000-0000-0000-00000000000a'', ''m'' from generate_series(1, %s)'),
  ('c', 'client', 'messages', 300, 'insert into public.request_messages (request_id, body) select ''10000000-0000-0000-0000-00000000000c'', ''m'' from generate_series(1, %s)'),
  ('a', 'demo', 'entities', 199, 'insert into public.entities (owner, kind, name) select auth.uid(), ''business'', ''n'' from generate_series(1, %s)'),
  ('c', 'client', 'entities', 999, 'insert into public.entities (owner, kind, name) select auth.uid(), ''business'', ''n'' from generate_series(1, %s)'),
  ('a', 'demo', 'assets', 300, 'insert into public.assets (entity_id, type, name) select ''30000000-0000-0000-0000-00000000000a'', ''home'', ''n'' from generate_series(1, %s)'),
  ('c', 'client', 'assets', 3000, 'insert into public.assets (entity_id, type, name) select ''30000000-0000-0000-0000-00000000000c'', ''home'', ''n'' from generate_series(1, %s)'),
  ('b', 'demo', 'companies', 300, 'insert into public.desk_companies (name) select ''c'' || g from generate_series(1, %s) g')
) t(who, kind, tbl, n, q);

-- Ownership links, for a client whose two entities already exist.
insert into public.entities (id, owner, kind, name) values ('30000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000000a', 'business', 'Co');
select pg_temp.check_as('a', format('demo links: %s', n), want, format($$insert into public.entity_relationships (owner, from_entity, to_entity, role)
  select auth.uid(), '30000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000aa', 'owner' from generate_series(1, %s)$$, n))
  from (values (500, '500'), (501, '54000')) t(n, want);
delete from public.entities where id = '30000000-0000-0000-0000-0000000000aa';

-- A day later there is room again, and one person's list is not another's.
select pg_temp.check_as('a', 'a full day of requests', '20', $$insert into public.enhancement_requests (owner, subject, message) select auth.uid(), 's', 'm' from generate_series(1, 20)$$, true);
select pg_temp.check_as('a', 'the next is refused', '54000', $$insert into public.enhancement_requests (owner, subject, message) values (auth.uid(), 's', 'm')$$);
select pg_temp.check_as('c', 'another client still files', '1', $$insert into public.enhancement_requests (owner, subject, message) values (auth.uid(), 's', 'm')$$);
update public.enhancement_requests set created_at = now() - interval '25 hours' where owner = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check_as('a', 'and the day after', '1', $$insert into public.enhancement_requests (owner, subject, message) values (auth.uid(), 's', 'm')$$);

-- The size of a row, new or changed.
select pg_temp.check_as('c', 'a long asset is refused', '22001', $$insert into public.assets (entity_id, type, name) values ('30000000-0000-0000-0000-00000000000c', 'home', repeat('n', 20001))$$);
select pg_temp.check_as('c', 'nor made long later', '22001', $$update public.entities set name = repeat('n', 20001) where owner = auth.uid()$$);
select pg_temp.check_as('c', 'an ordinary change goes through', '1', $$update public.entities set name = 'Mine' where owner = auth.uid()$$);
select pg_temp.check_as('c', 'the longest request goes in', '1', $$insert into public.enhancement_requests (owner, subject, message) values (auth.uid(), repeat('s', 200), repeat('m', 4000))$$);

-- Where a message's file may point, and what it may be called.
select pg_temp.check_as('c', label, want, format($$insert into public.request_messages (request_id, file_path, file_name) values ('10000000-0000-0000-0000-00000000000c', %L, %L)$$, '10000000-0000-0000-0000-00000000000c/' || path, name)) from (values
  ('the path the app writes', '1', '40000000-0000-4000-8000-000000000001/Claim..photo_1.jpg', 'Claim photo, 1.jpg'),
  ('one that climbs out', '23514', '../../../../../auth/v1/logout', 'x.jpg'),
  ('one that climbs from its folder', '23514', '40000000-0000-4000-8000-000000000001/..', 'x.jpg'),
  ('one with a question mark', '23514', '40000000-0000-4000-8000-000000000001/x.jpg?scope=global', 'x.jpg'),
  ('one with an encoded dot', '23514', '40000000-0000-4000-8000-000000000001/%2e%2e', 'x.jpg'),
  ('one with a further folder', '23514', '40000000-0000-4000-8000-000000000001/a/x.jpg', 'x.jpg'),
  ('a name with a line break', '23514', '40000000-0000-4000-8000-000000000001/x.jpg', E'x\n.jpg'),
  ('a name with a slash', '23514', '40000000-0000-4000-8000-000000000001/x.jpg', '../x.jpg')
) t(label, want, path, name);

-- Files.
select set_config('storage.operation', 'object.upload', true) is not null as set \gset
select pg_temp.check_as('a', 'a demo login sends no file', '42501', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000a/x/y.jpg', auth.uid()::text)$$);
select pg_temp.check_as('c', 'a client does', '1', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000c/x/y.jpg', auth.uid()::text)$$);
select pg_temp.check_as('c', 'not on somebody else''s request', '42501', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000a/x/y.jpg', auth.uid()::text)$$);
insert into storage.objects (bucket_id, name, owner_id) select 'request-files', '10000000-0000-0000-0000-00000000000c/x/' || g || '.jpg', '00000000-0000-0000-0000-00000000000e' from generate_series(1, 49) g;
select pg_temp.check_as('c', 'the fiftieth on a request', '1', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000c/x/y.jpg', auth.uid()::text)$$, true);
select pg_temp.check_as('c', 'the one after it', '42501', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000c/x/z.jpg', auth.uid()::text)$$);
delete from storage.objects;
insert into storage.objects (bucket_id, name, owner_id) select 'request-files', 'elsewhere/x/' || g || '.jpg', '00000000-0000-0000-0000-00000000000c' from generate_series(1, 100) g;
select pg_temp.check_as('c', 'a hundred in a day is enough', '42501', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000c/x/y.jpg', auth.uid()::text)$$);
delete from storage.objects;
select set_config('storage.operation', 'object.upload_signed', true) is not null as set \gset
select pg_temp.check_as('c', 'an upload link is refused', '42501', $$insert into storage.objects (bucket_id, name, owner_id) values ('request-files', '10000000-0000-0000-0000-00000000000c/x/y.jpg', auth.uid()::text)$$);
rollback;
