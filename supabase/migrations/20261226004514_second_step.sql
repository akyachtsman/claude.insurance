-- Two-step sign-in is enforced by the database. APPLIED 2026-12-26 (UTC) as version
-- 20261226004514, with the owner's approval. Applied with some comments left out,
-- every statement as here.
--
-- Someone who turned on two-step sign-in and has entered only their password holds
-- a session at level "aal1". The Keep asks them for the code, but a stolen password
-- could be used against the API directly. These policies close that: for a person
-- with a confirmed authenticator, a session below "aal2" reads and writes nothing.
-- Someone without one is not affected.
--
-- Every policy is RESTRICTIVE, so it narrows what the existing policies allow and
-- can never widen it.

-- `authenticated` cannot read auth.mfa_factors, so this reads it as the owner. It
-- answers only about the caller, and tells them nothing they do not know.
create function public.second_step_done() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;
revoke execute on function public.second_step_done() from public, anon;
grant execute on function public.second_step_done() to authenticated;

-- Every table a signed-in person can reach.
create policy "second_step" on public.profiles as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.entities as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.assets as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.policies as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.entity_relationships as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.enhancement_requests as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.request_messages as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.help_settings as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.brokerages as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.desk_companies as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.desk_underwriters as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.outreach_campaigns as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.outreach_messages as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "second_step" on public.outreach_decisions as restrictive for all to authenticated
  using ((select public.second_step_done())) with check ((select public.second_step_done()));
create policy "request_files_second_step" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'request-files' or (select public.second_step_done()))
  with check (bucket_id <> 'request-files' or (select public.second_step_done()));

-- A broker reads policies through public.desk_policies, which no row policy on
-- `policies` reaches. Every staff read asks this function, so the check goes here.
create or replace function private.staff_for(client uuid, wanted text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.second_step_done() and exists (
    select 1
    from public.profiles staff
    join public.profiles c on c.brokerage_id = staff.brokerage_id
    where staff.id = auth.uid() and staff.role = wanted
      and c.id = client and c.role = 'client'
  )
$$;

-- Any table added later that a signed-in person can
-- reach needs the same "second_step" policy: the last check in
-- tests/second_step.sql names one that was left out.
--
-- ── Checked ─────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/second_step.sql passed on a local copy of the schema before
-- this was applied. On the live database, after: all 15 policies, the function and its
-- grant read back as written, only `rule_settings` (public settings) is left out, and
-- the three demo logins read what they did before. Nobody had an authenticator, so the
-- refusal itself was checked on the local copy only. The security advisors add one
-- warning, that a signed-in person can call second_step_done(). It is intended: the
-- policies run as the caller, and it answers only about the caller.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   drop policy "second_step" on each table above;
--   drop policy "request_files_second_step" on storage.objects;
--   restore private.staff_for from 20261225184155_broker_desk_access.sql;
--   drop function public.second_step_done();
