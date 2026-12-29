-- Only a client files a request, and a request or an ownership link names only that
-- client's own records. APPLIED 2026-12-29 (UTC) as version 20261229015340, with the
-- owner's approval.
--
-- The subqueries read as the caller, under the tables' own policies. Nothing the app
-- does today is refused: every form that files a request or saves an owner is a client's. An
-- account with no `profiles` row can no longer file one; live had none that owns a record.
alter policy er_insert_own on public.enhancement_requests
  with check (
    owner = (select auth.uid()) and status = 'requested'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'client')
    and (enhancement_requests.asset_id is null
      or exists (select 1 from public.assets a where a.id = enhancement_requests.asset_id))
    and (enhancement_requests.entity_id is null
      or exists (select 1 from public.entities e where e.id = enhancement_requests.entity_id))
    and (enhancement_requests.policy_id is null
      or exists (select 1 from public.policies p where p.id = enhancement_requests.policy_id)));

alter policy "entity_relationships insert own" on public.entity_relationships
  with check (
    owner = (select auth.uid())
    and exists (select 1 from public.entities e where e.id = from_entity and e.owner = (select auth.uid()))
    and exists (select 1 from public.entities e where e.id = to_entity and e.owner = (select auth.uid())));

alter policy "entity_relationships update own" on public.entity_relationships
  with check (
    owner = (select auth.uid())
    and exists (select 1 from public.entities e where e.id = from_entity and e.owner = (select auth.uid()))
    and exists (select 1 from public.entities e where e.id = to_entity and e.owner = (select auth.uid())));

-- supabase/proposed/tests/who_reaches_what.sql passed on a local copy before this was applied.
-- On the live database the three policies read back as written, and the demo broker, the demo
-- underwriter and a client naming an asset that is not theirs were each refused (42501).
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   alter policy er_insert_own on public.enhancement_requests
--     with check (owner = auth.uid() and status = 'requested');
--   alter policy "entity_relationships insert own" on public.entity_relationships with check (owner = auth.uid());
--   alter policy "entity_relationships update own" on public.entity_relationships with check (owner = auth.uid());
