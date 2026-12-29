-- The demo broker login is published, so anyone can open it: it may look at the documents
-- on file and download them, but not add, finish or remove one. The same rule as for its
-- clients and policies (20261229023915_desk_records.sql, private.adding_brokerage()).
--
-- Two restrictive policies on public.policy_documents, which narrow what is there. The
-- bucket needs none: a file can only be put where a new row of the caller's own points.
-- Nothing existing changes, and there is no DROP.

begin;

create policy "policy documents not from the demo desk" on public.policy_documents as restrictive for insert to authenticated
  with check ((select private.adding_brokerage()) is not null);
create policy "policy documents kept from the demo desk" on public.policy_documents as restrictive for update to authenticated
  using ((select private.adding_brokerage()) is not null)
  with check ((select private.adding_brokerage()) is not null);

commit;

-- Checks: supabase/proposed/tests/demo_documents.sql, policy_documents.sql and
-- who_reaches_what.sql on a local copy of the schema. After applying, on the live database:
--   select policyname from pg_policies where tablename = 'policy_documents';   -- 7
--   as the demo broker: an insert is refused (42501), an update of removed_at changes no
--   row, and the documents on file still list and download.
