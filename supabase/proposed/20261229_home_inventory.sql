-- Home inventory: a client lists what is in a home, room by room, with photos, receipts
-- and what each thing would cost to replace.
--
-- Adds two tables and one private bucket. No existing table, policy, function, grant or
-- bucket changes, and no DROP anywhere (README.md).
--
-- Who can do what:
--   the client   everything with their own list and files, and nothing with anyone else's.
--   anyone else  nothing. That includes the client's own broker, an underwriter, and a person
--                the client named under shared access: a list of a home's valuables with
--                photos is what a burglar would want. The client prints it or attaches it to
--                a claim when they choose to.
--
-- How a file gets in and out:
--   1. The client inserts a row. The database picks where the file goes (`file_path`).
--   2. The file is uploaded to exactly that place, once: the bucket has no UPDATE policy. Only
--      a plain upload is let in. A signed upload link is checked when it is made and not when
--      it is used, so links made against rows since deleted would pass every count below.
--   3. The app deletes the file, then its row. A client may always delete a file in their own
--      folder, so one whose row went with a deleted home can still be removed.
--
-- Deleting a home, an entity or an account takes the rows with it and leaves in the bucket any
-- file the app does not then remove, where only that client could open it.

-- ── 1. The list ─────────────────────────────────────────────────────────────
create table public.inventory_items (
  id            uuid primary key default gen_random_uuid(),
  asset_id      uuid not null references public.assets(id) on delete cascade,
  owner         uuid not null references auth.users(id) on delete cascade,
  room          text not null check (char_length(room) <= 60 and btrim(room) <> ''),
  name          text not null check (char_length(name) <= 120 and btrim(name) <> ''),
  kind          text not null default 'other' check (kind in (
                  'furniture', 'electronics', 'appliances', 'clothing', 'kitchen', 'tools', 'other',
                  'jewelry', 'art', 'collectibles', 'firearms', 'silverware', 'cash')),
  quantity      int not null default 1 check (quantity between 1 and 1000),
  value_each    numeric(12,2) check (value_each between 0 and 100000000),
  bought_year   int check (bought_year between 1700 and 2200),
  notes         text not null default '' check (char_length(notes) <= 500),
  insured_apart boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table public.inventory_items is
  'What a client keeps in a home, for a contents claim. Only that client reads or writes it. value_each is what one would cost to buy new; insured_apart means it is listed by name on a policy of its own.';
create index inventory_items_asset_idx on public.inventory_items (asset_id);
create index inventory_items_owner_idx on public.inventory_items (owner);

create table public.inventory_files (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.inventory_items(id) on delete cascade,
  owner      uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('photo', 'receipt')),
  file_type  text not null check (file_type in ('image/jpeg', 'application/pdf')),
  file_path  text not null unique,
  created_at timestamptz not null default now()
);
comment on table public.inventory_files is
  'A photo or receipt of one inventory item, in the inventory-files bucket.';
create index inventory_files_item_idx on public.inventory_files (item_id);
create index inventory_files_owner_idx on public.inventory_files (owner);

alter table public.inventory_items enable row level security;
alter table public.inventory_files enable row level security;
revoke all on public.inventory_items, public.inventory_files from anon, authenticated, service_role;
grant select, delete on public.inventory_items, public.inventory_files to authenticated;
-- The owner, the path and the times are the database's to write, and nothing moves to
-- another home.
grant insert (asset_id, room, name, kind, quantity, value_each, bought_year, notes, insured_apart) on public.inventory_items to authenticated;
grant update (room, name, kind, quantity, value_each, bought_year, notes, insured_apart) on public.inventory_items to authenticated;
grant insert (item_id, kind, file_type) on public.inventory_files to authenticated;

-- Definer: the profile row is locked, so two tabs cannot both pass a count, and the caller
-- holds no UPDATE on it.
create function private.check_new_inventory_item() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
begin
  perform 1 from public.profiles p where p.id = me and p.role = 'client' for update;
  -- One answer for a home that is not there, one that is not theirs, and someone who is
  -- not a client.
  if not found or not exists (
    select 1 from public.assets a join public.entities e on e.id = a.entity_id
    where a.id = new.asset_id and a.type = 'home' and e.owner = me) then
    raise exception 'an inventory belongs to a client''s own home' using errcode = '42501';
  end if;
  if (select count(*) from public.inventory_items i where i.owner = me) >= 2000 then
    raise exception 'too many things listed' using errcode = '54000';
  end if;
  new.id := gen_random_uuid();
  new.owner := me;
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.check_new_inventory_item() from public, anon, authenticated;
create trigger inventory_items_check before insert on public.inventory_items
  for each row execute function private.check_new_inventory_item();

create function private.stamp_inventory_item() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;
revoke all on function private.stamp_inventory_item() from public, anon, authenticated;
create trigger inventory_items_stamp before update on public.inventory_items
  for each row execute function private.stamp_inventory_item();

-- Definer: counts every row, with or without its file yet, and every file whose row is gone.
create function private.check_new_inventory_file() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  room_for int;
begin
  perform 1 from public.profiles p where p.id = me for update;
  if not exists (select 1 from public.inventory_items i where i.id = new.item_id and i.owner = me) then
    raise exception 'a file belongs to something on the client''s own list' using errcode = '42501';
  end if;
  -- The demo client's login is public, so it holds few.
  select case when b.demo then 40 else 600 end into room_for
  from public.profiles p left join public.brokerages b on b.id = p.brokerage_id where p.id = me;
  if (select count(*) from public.inventory_files f where f.item_id = new.item_id) >= 10
     or (select count(*) from public.inventory_files f where f.owner = me)
      + (select count(*) from storage.objects o
         where o.bucket_id = 'inventory-files' and (storage.foldername(o.name))[1] = me::text
           and not exists (select 1 from public.inventory_files f where f.file_path = o.name)) >= room_for then
    raise exception 'too many files' using errcode = '54000';
  end if;
  new.id := gen_random_uuid();
  new.owner := me;
  new.file_path := me::text || '/' || new.item_id::text || '/' || new.id::text
    || case new.file_type when 'application/pdf' then '.pdf' else '.jpg' end;
  new.created_at := now();
  return new;
end $$;
revoke all on function private.check_new_inventory_file() from public, anon, authenticated;
create trigger inventory_files_check before insert on public.inventory_files
  for each row execute function private.check_new_inventory_file();

create policy "inventory items own" on public.inventory_items for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "second_step" on public.inventory_items as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "inventory files own" on public.inventory_files for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "second_step" on public.inventory_files as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 2. The files ────────────────────────────────────────────────────────────
-- The app sends every photo as a JPEG it has made smaller, which also leaves out where the
-- photo was taken.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inventory-files', 'inventory-files', false, 5242880, array['image/jpeg', 'application/pdf']);

create policy "inventory_files_select" on storage.objects for select to authenticated
  using (bucket_id = 'inventory-files' and (storage.foldername(objects.name))[1] = (select auth.uid())::text);
create policy "inventory_files_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'inventory-files' and storage.allow_only_operation('object.upload') and exists (
    select 1 from public.inventory_files f where f.file_path = objects.name and f.owner = (select auth.uid())));
create policy "inventory_files_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'inventory-files' and (storage.foldername(objects.name))[1] = (select auth.uid())::text);
create policy "inventory_files_second_step" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'inventory-files' or (select public.second_step_done()))
  with check (bucket_id <> 'inventory-files' or (select public.second_step_done()));

-- ── Checks ──────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/home_inventory.sql on a local copy of the schema: every line "ok".
-- After applying, on the live database:
--   select tablename, policyname from pg_policies where tablename like 'inventory\_%';  -- 4
--   select policyname from pg_policies where policyname like 'inventory\_files\_%';     -- 4
--   select public, file_size_limit from storage.buckets where id = 'inventory-files';   -- false, 5242880
--   the two Supabase Defaults queries in 20261029231313's footer;                       -- no rows
--   get_advisors (security): nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   Empty and delete the inventory-files bucket in the dashboard first: the files are not
--   kept anywhere else. Then:
--   drop policy "inventory_files_select" on storage.objects; drop policy "inventory_files_insert" on storage.objects;
--   drop policy "inventory_files_delete" on storage.objects; drop policy "inventory_files_second_step" on storage.objects;
--   drop table public.inventory_files, public.inventory_items;   -- the lists go with them
--   drop function private.check_new_inventory_item(), private.stamp_inventory_item(), private.check_new_inventory_file();
