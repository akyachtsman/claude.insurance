-- Access checks for 20261229030209_home_inventory.sql. Run on a LOCAL copy of the schema only: it
-- writes rows. Every line of output must start with "ok".
-- a, b: clients. c: their broker. d: underwriter. e: a broker elsewhere. 7: someone "a" lets
-- read their records. f: a login with no profile. 9: a client with a confirmed authenticator.
-- 6: the demo client.
insert into auth.users (id, email, email_confirmed_at)
select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com', now() from unnest(array['a','b','c','d','e','f','6','7','9']) w;
insert into public.brokerages (id, name, demo) values
  ('20000000-0000-0000-0000-000000000001', 'Ours', false), ('20000000-0000-0000-0000-000000000002', 'Elsewhere', false), ('20000000-0000-0000-0000-000000000003', 'Demo', true);
insert into public.profiles (id, full_name, role, brokerage_id)
select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w, r, ('20000000-0000-0000-0000-00000000000' || b)::uuid
from (values ('a','client',1), ('b','client',1), ('c','broker',1), ('d','underwriter',1), ('e','broker',2), ('6','client',3), ('9','client',1)) v (w, r, b);
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000009', 'verified');
insert into public.entities (id, owner, kind, name)
select ('30000000-0000-0000-0000-00000000000' || w)::uuid, ('00000000-0000-0000-0000-00000000000' || w)::uuid, 'personal', 'Me' from unnest(array['a','b','c','f','6','9']) w;
insert into public.assets (id, entity_id, type, name)
select ('40000000-0000-0000-0000-00000000000' || w)::uuid, ('30000000-0000-0000-0000-00000000000' || w)::uuid, 'home', 'Home' from unnest(array['a','b','c','f','6','9']) w;
insert into public.assets (id, entity_id, type, name) values ('40000000-0000-0000-0000-0000000000a2', '30000000-0000-0000-0000-00000000000a', 'auto', 'Car');

-- Runs `q` as one person and compares the outcome: its one value, a row count, or an error code.
create function pg_temp.check_as(who text, label text, q text, want text, aal text default 'aal1') returns text language plpgsql as $$
declare got text; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', aal)::text, true);
  execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
  begin
    if q ~* '^select' then execute q into got;
    else execute q; get diagnostics n = row_count; got := n::text; end if;
  exception when others then got := sqlstate;
  end;
  reset role;
  return case when got is not distinct from want then 'ok   ' else 'FAIL ' end || label || ' [' || coalesce(got, 'null') || ']';
end $$;
create function pg_temp.add(home text, cols text default '', vals text default '') returns text language sql as $$
  select format('insert into public.inventory_items (asset_id, room, name%s) values (''40000000-0000-0000-0000-0000000000%s'', ''Kitchen'', ''Table''%s)', cols, lpad(home, 2, '0'), vals) $$;
create function pg_temp.item(who text) returns uuid language sql security definer as $$
  select id from public.inventory_items where owner::text like '%' || who order by created_at, id limit 1 $$;
create function pg_temp.add_file(who text, type text default 'image/jpeg', cols text default '', vals text default '') returns text language sql as $$
  select format('insert into public.inventory_files (item_id, kind, file_type%s) values (%L, ''photo'', %L%s)', cols, pg_temp.item(who), type, vals) $$;
create function pg_temp.path(who text) returns text language sql security definer as $$
  select file_path from public.inventory_files where owner::text like '%' || who order by created_at desc, id limit 1 $$;
create function pg_temp.up(path text, op text default 'storage.object.upload') returns text language sql as $$
  select set_config('storage.operation', op, true);
  select format('insert into storage.objects (bucket_id, name) values (''inventory-files'', %L)', path) $$;

\t on
begin;
-- Listing something.
select pg_temp.check_as(w, 'nobody else adds to a client''s home: ' || w, pg_temp.add('a'), '42501') from unnest(array['b','c','d','e','f','0','7','9']) w;
select pg_temp.check_as('c', 'a broker keeps no inventory, even of a home of their own', pg_temp.add('c'), '42501');
select pg_temp.check_as('f', 'nor does a login with no profile', pg_temp.add('f'), '42501');
select pg_temp.check_as('a', 'only a home has one', pg_temp.add('a2'), '42501');
select pg_temp.check_as('a', 'a home that is not there answers the same', pg_temp.add('8'), '42501');
select pg_temp.check_as('a', 'a client cannot choose ' || c, pg_temp.add('a', ', ' || c, ', ' || v), '42501')
from (values ('owner', '''00000000-0000-0000-0000-00000000000b'''), ('id', 'gen_random_uuid()'), ('created_at', 'now()'), ('updated_at', 'now()')) r (c, v);
select pg_temp.check_as('a', 'refused: ' || c || ' ' || left(v, 20), pg_temp.add('a', ', ' || c, ', ' || v), want)
from (values ('kind', '''drugs''', '23514'), ('quantity', '0', '23514'), ('value_each', '-1', '23514'), ('value_each', '100000001', '23514'), ('bought_year', '1500', '23514'), ('notes', 'repeat(''x'', 501)', '23514')) r (c, v, want);
select pg_temp.check_as('a', 'a blank name is refused', replace(pg_temp.add('a'), 'Table', '  '), '23514');
select pg_temp.check_as('a', 'spaces do not get a long ' || c || ' in', format($$insert into public.inventory_items (asset_id, room, name) values ('40000000-0000-0000-0000-00000000000a', %L, %L)$$, r, n), '23514')
from (values ('room', repeat(' ', 60) || 'x', 'Table'), ('name', 'Kitchen', repeat(' ', 120) || 'x')) v (c, r, n);
select pg_temp.check_as('a', 'the client lists something', pg_temp.add('a'), '1');
select pg_temp.check_as('b', 'and so does another', pg_temp.add('b'), '1');
select pg_temp.check_as('6', 'and the demo client', pg_temp.add('6'), '1');
select pg_temp.check_as('a', 'it is theirs', 'select owner = auth.uid() from public.inventory_items', 'true');

-- Reading and changing it.
select pg_temp.check_as('a', 'the client names someone to view their records', $$insert into public.access_grants (email, name) values ('7@example.com', 'S')$$, '1');
select pg_temp.check_as('7', 'who reads the home', 'select count(*) from public.shared_assets', '2');
select pg_temp.check_as(w, 'the list as read by ' || w, 'select count(*) from public.inventory_items', n)
from (values ('a','1'), ('b','1'), ('c','0'), ('d','0'), ('e','0'), ('f','0'), ('7','0'), ('9','0'), ('0','42501')) r (w, n);
select pg_temp.check_as(w, 'nobody else changes it: ' || w, format('update public.inventory_items set name = ''x'' where id = %L', pg_temp.item('a')), n)
from (values ('b','0'), ('c','0'), ('d','0'), ('e','0'), ('f','0'), ('7','0'), ('0','42501')) r (w, n);
select pg_temp.check_as(w, 'nor deletes it: ' || w, format('delete from public.inventory_items where id = %L', pg_temp.item('a')), n)
from (values ('b','0'), ('c','0'), ('d','0'), ('e','0'), ('f','0'), ('7','0'), ('0','42501')) r (w, n);
select pg_temp.check_as('a', 'the client changes it', $$update public.inventory_items set name = 'Oak table', value_each = 900, insured_apart = true$$, '1');
select pg_temp.check_as('a', 'but never its ' || c, format('update public.inventory_items set %s = %s', c, v), '42501')
from (values ('owner', '''00000000-0000-0000-0000-00000000000b'''), ('asset_id', '''40000000-0000-0000-0000-00000000000b'''), ('created_at', 'now()'), ('updated_at', 'now()')) r (c, v);

-- A photo.
select pg_temp.check_as(w, 'nobody else adds a photo to it: ' || w, pg_temp.add_file('a'), '42501') from unnest(array['b','c','d','e','f','7','0']) w;
select pg_temp.check_as('a', 'a photo''s ' || c || ' is not the client''s to choose', pg_temp.add_file('a', 'image/jpeg', ', ' || c, ', ' || v), '42501')
from (values ('file_path', '''x/y.jpg'''), ('owner', 'auth.uid()'), ('id', 'gen_random_uuid()')) r (c, v);
select pg_temp.check_as('a', 'a web page is not a photo', pg_temp.add_file('a', 'text/html'), '23514');
select pg_temp.check_as('a', 'no file goes up without a row', pg_temp.up('00000000-0000-0000-0000-00000000000a/x/y.jpg'), '42501');
select pg_temp.check_as('a', 'the client adds one', pg_temp.add_file('a'), '1');
select pg_temp.check_as('a', 'its place is in their own folder', $$select file_path = owner || '/' || item_id || '/' || id || '.jpg' from public.inventory_files$$, 'true');
select pg_temp.check_as('a', 'its row is never changed', $$update public.inventory_files set kind = 'receipt'$$, '42501');
select pg_temp.check_as(w, 'nobody else fills its place: ' || w, pg_temp.up(pg_temp.path('a')), '42501') from unnest(array['b','c','d','e','f','7','0']) w;
select pg_temp.check_as('a', 'nor the client by ' || op, pg_temp.up(pg_temp.path('a'), op), '42501')
from unnest(array['storage.object.sign_upload_url', 'storage.object.copy', 'storage.tus.upload.create', '']) op;
select pg_temp.check_as('a', 'the client does', pg_temp.up(pg_temp.path('a')), '1');
select pg_temp.check_as('a', 'to no other place', pg_temp.up(pg_temp.path('a') || 'x'), '42501');
select pg_temp.check_as(w, 'photo rows read by ' || w, 'select count(*) from public.inventory_files', n)
from (values ('a','1'), ('b','0'), ('c','0'), ('d','0'), ('e','0'), ('f','0'), ('7','0'), ('0','42501')) r (w, n);
select pg_temp.check_as(w, 'photos opened by ' || w, $$select count(*) from storage.objects where bucket_id = 'inventory-files'$$, n)
from (values ('a','1'), ('b','0'), ('c','0'), ('d','0'), ('e','0'), ('f','0'), ('7','0')) r (w, n);
select pg_temp.check_as(w, 'nobody else deletes the photo: ' || w, $$delete from storage.objects where bucket_id = 'inventory-files'$$, '0') from unnest(array['b','c','d','e','f','7']) w;
select pg_temp.check_as('a', 'a photo is never moved or replaced', $$update storage.objects set name = 'x' where bucket_id = 'inventory-files'$$, '0');
-- What is left after the item goes can still be cleared, by its owner alone.
select pg_temp.check_as('a', 'the client deletes the item', 'delete from public.inventory_items', '1');
select pg_temp.check_as('a', 'its photo rows go with it', 'select count(*) from public.inventory_files', '0');
select pg_temp.check_as('c', 'the file it left is nobody else''s', $$delete from storage.objects where bucket_id = 'inventory-files'$$, '0');
select pg_temp.check_as('a', 'and the client removes it', $$delete from storage.objects where bucket_id = 'inventory-files'$$, '1');

-- How many.
select pg_temp.check_as('b', 'ten files on one thing', format($$insert into public.inventory_files (item_id, kind, file_type) select %L, 'photo', 'image/jpeg' from generate_series(1, 10)$$, pg_temp.item('b')), '10');
select pg_temp.check_as('b', 'and no eleventh', pg_temp.add_file('b'), '54000');
select pg_temp.check_as('b', 'two thousand things', format($$insert into public.inventory_items (asset_id, room, name) select '40000000-0000-0000-0000-00000000000b', 'Attic', 'Box' from generate_series(1, 1999)$$), '1999');
select pg_temp.check_as('b', 'and no more', pg_temp.add('b'), '54000');
-- The demo client fills their folder, then deletes the rows: the files still count.
insert into storage.objects (bucket_id, name) select 'inventory-files', '00000000-0000-0000-0000-000000000006/gone/' || n || '.jpg' from generate_series(1, 39) n;
select pg_temp.check_as('6', 'the demo client adds their fortieth', pg_temp.add_file('6'), '1');
insert into storage.objects (bucket_id, name) values ('inventory-files', pg_temp.path('6'));
select pg_temp.check_as('6', 'and no more, though only one has a row', pg_temp.add_file('6'), '54000');
-- Twenty files without a row leave room for twenty rows, not forty.
delete from public.inventory_files where owner::text like '%6';
delete from storage.objects where name like '%6/%' and name !~ '/(1?[0-9]|20)\.jpg$';
select pg_temp.check_as('6', 'the demo client lists two more', $$insert into public.inventory_items (asset_id, room, name) select '40000000-0000-0000-0000-000000000006', 'Hall', 'Box ' || n from generate_series(1, 2) n$$, '2');
select pg_temp.check_as('6', 'and fills ' || name, format($$insert into public.inventory_files (item_id, kind, file_type) select %L, 'photo', 'image/jpeg' from generate_series(1, 10)$$, id), '10') from public.inventory_items where name like 'Box %' and owner::text like '%6';
select pg_temp.check_as('6', 'files and rows count together', pg_temp.add_file('6'), '54000');
insert into storage.objects (bucket_id, name) select 'inventory-files', '00000000-0000-0000-0000-00000000000b/gone/' || n || '.jpg' from generate_series(1, 40) n;
delete from public.inventory_files where owner::text like '%b';
select pg_temp.check_as('b', 'a real client has room for far more', pg_temp.add_file('b'), '1');

-- Two-step sign-in.
select pg_temp.check_as('9', 'a password alone lists nothing', pg_temp.add('9'), '42501');
select pg_temp.check_as('9', 'with the code it does', pg_temp.add('9'), '1', 'aal2');
select pg_temp.check_as('9', 'a photo needs the code', pg_temp.add_file('9'), '42501');
select pg_temp.check_as('9', 'and goes in with it', pg_temp.add_file('9'), '1', 'aal2');
select pg_temp.check_as('9', 'so does its file', pg_temp.up(pg_temp.path('9')), '42501');
select pg_temp.check_as('9', 'which then uploads', pg_temp.up(pg_temp.path('9')), '1', 'aal2');
select pg_temp.check_as('9', 'on a password alone they read no ' || t, 'select count(*) from ' || t, '0') from unnest(array['public.inventory_items', 'public.inventory_files', 'storage.objects']) t;

-- Functions, defaults and the bucket.
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no client may call the trigger functions'
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'private' and p.proname like '%inventory%' and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'));
select case when count(*) = 0 then 'ok   ' else 'FAIL ' end || 'no TRUNCATE, REFERENCES or TRIGGER for a client role'
from information_schema.role_table_grants where table_name like 'inventory\_%' and grantee in ('anon', 'authenticated', 'service_role') and privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
select case when not public and file_size_limit = 5242880 then 'ok   ' else 'FAIL ' end || 'the bucket is private and limited' from storage.buckets where id = 'inventory-files';
rollback;
