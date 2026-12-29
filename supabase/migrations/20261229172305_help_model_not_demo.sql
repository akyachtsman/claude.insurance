-- The demo broker may look at the Help desk's model and not change it.
--
-- APPLIED 2026-12-29 with the owner's approval. Checks: supabase/proposed/tests/help_model_not_demo.sql on a local copy.
--
-- Why: the setting is one row for every brokerage, and the demo broker login is published, so any
-- visitor could change the model that real clients get. The same rule as for adding clients,
-- policies and documents: private.adding_brokerage() (20261229023915_desk_records.sql).
--
-- One restrictive policy. Changes no row, grant or existing policy.
create policy "help settings kept from the demo desk" on public.help_settings as restrictive for update to authenticated
  using ((select private.adding_brokerage()) is not null)
  with check ((select private.adding_brokerage()) is not null);
-- Read back after applying: select policyname from pg_policies where tablename = 'help_settings';  -- 4
-- Inverse: drop policy "help settings kept from the demo desk" on public.help_settings;
