-- The demo broker login is published, so anyone can open it: it may look at the documents
-- on file and download them, but not add, finish or remove one. The same rule as for its
-- clients and policies (20261229023915_desk_records.sql, private.adding_brokerage()).
--
-- APPLIED 2026-12-28 (PT) as version 20261229041837, with the owner's approval (begin and
-- commit left out: the connector adds them). Read back: 7 table and 6 file policies, the
-- four below as written; the security advisor shows nothing new. Through the live API the
-- demo broker lists the nine documents and downloads one; adding is refused (42501), a
-- change touches no row, and an upload is refused.
--
-- Four restrictive policies, which narrow what is there: two on the table, and two on the
-- bucket for rows that login started or removed before this. Nothing existing changes, and
-- there is no DROP.

begin;
set local lock_timeout = '5s';

create policy "policy documents not from the demo desk" on public.policy_documents as restrictive for insert to authenticated
  with check ((select private.adding_brokerage()) is not null);
create policy "policy documents kept from the demo desk" on public.policy_documents as restrictive for update to authenticated
  using ((select private.adding_brokerage()) is not null)
  with check ((select private.adding_brokerage()) is not null);
create policy "policy_files_put_not_from_demo" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'policy-files' or (select private.adding_brokerage()) is not null);
create policy "policy_files_delete_not_from_demo" on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'policy-files' or (select private.adding_brokerage()) is not null);

commit;

-- Checks: supabase/proposed/tests/demo_documents.sql, policy_documents.sql and
-- who_reaches_what.sql on a local copy of the schema.
