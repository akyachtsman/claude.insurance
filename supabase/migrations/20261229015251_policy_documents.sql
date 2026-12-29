-- Real policy documents: a broker files the declarations page, the policy or an ID
-- card under a client's policy, and the client downloads that file.
--
-- APPLIED 2026-12-28 (PT) as version 20261229015251, with the owner's approval, the
-- statements verbatim and some comments left out. Read back afterwards: both functions'
-- text, the five table and four file policies, the grants and the bucket's limits are
-- this file's; both Supabase Defaults queries return no rows; the security advisor shows
-- nothing new. Through the live API: the demo client reads and downloads what the demo
-- broker filed and is refused every write; a visitor is refused both the row and the file.
--
-- Adds one table and one private bucket. No existing table, policy, function, grant or
-- bucket changes, and no DROP anywhere (supabase/proposed/README.md).
--
-- Who can do what:
--   client       reads the documents of their own policies, once filed and not removed.
--   broker       of that client's brokerage: adds, reads and removes them.
--   anyone else  nothing. That includes an underwriter, another brokerage, and a person
--                the client named under shared access: the pages print the whole policy
--                number and often a loan number, which shared access leaves out
--                (20261227201441_shared_access.sql).
--
-- How a file gets in and out:
--   1. The broker inserts a row. The database picks where the file goes (`file_path`).
--   2. The file is uploaded to exactly that place, by that broker, once. Nothing can
--      overwrite or move it: there is no UPDATE policy on the bucket.
--   3. The broker sets `filed_at`, refused while the file is not there. Until then the
--      client sees nothing, so an upload that failed is never a dead link.
--   4. Removing sets `removed_at`: the client loses it at once, the row stays as the
--      record of who removed it and when, and only then can the file be deleted.
--
-- Deleting a policy, an asset, an entity or a client's account takes the rows with it and
-- leaves their files in the bucket: nobody can open them, but they are still stored, loan
-- numbers and all. Remove the documents on the desk first, or the files in the dashboard.

-- ── 1. The documents ────────────────────────────────────────────────────────
create table public.policy_documents (
  id         uuid primary key default gen_random_uuid(),
  policy_id  uuid not null references public.policies(id) on delete cascade,
  owner      uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('declarations', 'policy', 'id_cards', 'endorsement', 'certificate', 'appraisal', 'other')),
  name       text not null check (char_length(btrim(name)) between 1 and 120),
  file_type  text not null check (file_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  file_path  text not null unique,
  added_by   uuid references auth.users(id) on delete set null,
  added_at   timestamptz not null default now(),
  filed_at   timestamptz,
  removed_at timestamptz,
  removed_by uuid references auth.users(id) on delete set null
);
comment on table public.policy_documents is
  'Files a broker keeps under a client''s policy, in the policy-files bucket. The client sees one once filed_at is set and until removed_at is. A row is never deleted.';
create index policy_documents_policy_idx on public.policy_documents (policy_id);
create index policy_documents_owner_idx on public.policy_documents (owner);

alter table public.policy_documents enable row level security;
revoke all on public.policy_documents from anon, authenticated, service_role;
grant select on public.policy_documents to authenticated;
-- The owner, the path, the people and the times are the database's to write.
grant insert (policy_id, kind, name, file_type) on public.policy_documents to authenticated;
grant update (filed_at, removed_at) on public.policy_documents to authenticated;

-- Definer: a broker cannot read public.policies, and nobody signed in may count what
-- others left in the bucket.
create function private.check_new_document() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  kept int;
  ever int;
begin
  select e.owner into new.owner
  from public.policies p join public.assets a on a.id = p.asset_id join public.entities e on e.id = a.entity_id
  where p.id = new.policy_id;
  -- One answer for a policy that is not there and one that is not theirs.
  if new.owner is null or not private.broker_for(new.owner) then
    raise exception 'only the client''s own broker files a document' using errcode = '42501';
  end if;
  -- One at a time for a policy, so two uploads cannot both pass the count.
  perform 1 from public.policies p where p.id = new.policy_id for update;
  -- What takes up room: every document not removed, and every removed one whose file
  -- is still there.
  select count(*) filter (where d.removed_at is null or exists (
           select 1 from storage.objects o where o.bucket_id = 'policy-files' and o.name = d.file_path)),
         count(*)
    into kept, ever
  from public.policy_documents d where d.policy_id = new.policy_id;
  if kept >= 20 or ever >= 300 then
    raise exception 'too many documents on this policy' using errcode = '54000';
  end if;

  new.id := gen_random_uuid();
  new.name := btrim(new.name);
  new.file_path := new.policy_id::text || '/' || new.id::text || case new.file_type
    when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg' when 'image/png' then '.png' else '.webp' end;
  new.added_by := auth.uid();
  new.added_at := now();
  new.filed_at := null;
  new.removed_at := null;
  new.removed_by := null;
  return new;
end $$;
revoke all on function private.check_new_document() from public, anon, authenticated;
create trigger policy_documents_check before insert on public.policy_documents
  for each row execute function private.check_new_document();

-- Two changes only, each once and stamped here: filed, by whoever added it and with the
-- file in place; and removed.
create function private.stamp_document() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.removed_at is not null then
    new.removed_at := now();
    new.removed_by := auth.uid();
    new.filed_at := old.filed_at;
  elsif new.filed_at is not null and old.filed_at is null then
    if old.added_by is distinct from auth.uid()
       or not exists (select 1 from storage.objects o where o.bucket_id = 'policy-files' and o.name = old.file_path) then
      raise exception 'the file has not been uploaded' using errcode = '23514';
    end if;
    new.filed_at := now();
  else
    new.filed_at := old.filed_at;
  end if;
  return new;
end $$;
revoke all on function private.stamp_document() from public, anon, authenticated;
create trigger policy_documents_stamp before update of filed_at, removed_at on public.policy_documents
  for each row execute function private.stamp_document();

create policy "policy documents select own" on public.policy_documents for select to authenticated
  using (owner = (select auth.uid()) and filed_at is not null and removed_at is null);
create policy "policy documents select broker" on public.policy_documents for select to authenticated
  using (private.broker_for(owner));
create policy "policy documents insert broker" on public.policy_documents for insert to authenticated
  with check (private.broker_for(owner));
-- A removed document matches no `using`: removing is one way.
create policy "policy documents update broker" on public.policy_documents for update to authenticated
  using (removed_at is null and private.broker_for(owner))
  with check (private.broker_for(owner));
create policy "second_step" on public.policy_documents as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));

-- ── 2. The files ────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('policy-files', 'policy-files', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

-- Reading asks for a row the caller can see, so the table's own policies decide. Writing
-- names the broker as well, so widening who reads a row never widens who writes a file.
-- `objects.name` is written out: the table has a `name` of its own.
create policy "policy_files_select" on storage.objects for select to authenticated
  using (bucket_id = 'policy-files' and exists (
    select 1 from public.policy_documents d where d.file_path = objects.name));
create policy "policy_files_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'policy-files' and exists (
    select 1 from public.policy_documents d
    where d.file_path = objects.name and d.added_by = (select auth.uid()) and d.filed_at is null and d.removed_at is null
      and private.broker_for(d.owner)));
create policy "policy_files_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'policy-files' and exists (
    select 1 from public.policy_documents d where d.file_path = objects.name and d.removed_at is not null and private.broker_for(d.owner)));
create policy "policy_files_second_step" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'policy-files' or (select public.second_step_done()))
  with check (bucket_id <> 'policy-files' or (select public.second_step_done()));

-- ── Checks ──────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/policy_documents.sql on a local copy of the schema: every line
-- "ok". After applying, on the live database:
--   select policyname from pg_policies where tablename = 'policy_documents';          -- 5
--   select policyname from pg_policies where policyname like 'policy\_files%';        -- 4
--   select public, file_size_limit from storage.buckets where id = 'policy-files';    -- false, 10485760
--   the two Supabase Defaults queries in 20261029231313's footer;                     -- no rows
--   get_advisors (security): nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   Empty and delete the policy-files bucket in the dashboard first: the files are not
--   kept anywhere else. Then:
--   drop policy "policy_files_select" on storage.objects; drop policy "policy_files_insert" on storage.objects;
--   drop policy "policy_files_delete" on storage.objects; drop policy "policy_files_second_step" on storage.objects;
--   drop table public.policy_documents;   -- the record of who filed what goes with it
--   drop function private.check_new_document(), private.stamp_document();
