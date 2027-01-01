-- A form may name the row it adds.
--
-- APPLIED 2027-01-01 with the owner's approval. Checks: supabase/proposed/tests/form_ids.sql on a local copy.
--
-- When a save goes through and its answer is lost, the person presses again. On these seven tables
-- the second press adds a second row, since nothing says it is the same one. With an id the form
-- made and keeps between presses, the second is refused as already there (23505) and the app says
-- "done". Assets, entities and owners work this way already.
--
-- It lets a signed-in person choose the id of a row they may add anyway. Who may add what, and every
-- other column, stay as they are; an id in use is refused, and nobody can change one.
grant insert (id) on public.enhancement_requests, public.request_messages, public.inventory_items,
  public.outreach_messages, public.outreach_decisions, public.policy_documents, public.desk_underwriters to authenticated;

-- Two of them gave every new row an id of their own, over the one sent. The one sent now stays; the
-- rest of both is as it was (20261229015251_policy_documents.sql, 20261229030209_home_inventory.sql).
create or replace function private.check_new_document() returns trigger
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

  new.id := coalesce(new.id, gen_random_uuid());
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

create or replace function private.check_new_inventory_item() returns trigger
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
  new.id := coalesce(new.id, gen_random_uuid());
  new.owner := me;
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;

-- ── Read back after applying ────────────────────────────────────────────────
--   select table_name from information_schema.column_privileges where grantee = 'authenticated'
--     and privilege_type = 'INSERT' and column_name = 'id' and table_schema = 'public' order by 1;
--   → assets, desk_underwriters, enhancement_requests, entities, entity_relationships, inventory_items,
--     outreach_decisions, outreach_messages, policy_documents, request_messages
--   get_advisors (security): nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   revoke insert (id) on public.enhancement_requests, public.request_messages, public.inventory_items,
--     public.outreach_messages, public.outreach_decisions, public.policy_documents, public.desk_underwriters from authenticated;
--   and the two functions from the files named above, as `create or replace function`.
