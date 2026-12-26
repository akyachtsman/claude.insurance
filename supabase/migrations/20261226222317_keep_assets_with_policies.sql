-- A client cannot delete an asset that has a policy. APPLIED 2026-12-26
-- as version 20261226222317, with the owner's approval.
--
-- `policies.asset_id` cascades, so deleting an asset deletes the broker's policy
-- with it. The Keep asks "are there policies?" first and refuses, but a policy added
-- between that answer and the delete would still go. Here the delete itself refuses.
--
-- No policy can slip in: PostgreSQL locks the asset before this trigger runs, and
-- adding a policy needs a lock on the same asset. Whichever is first wins, and the
-- other one waits and then fails.
--
-- Deleting an entity reaches its assets through the cascade, so it is covered too.
-- The function runs as the caller, and a client can read every policy on their own
-- assets, so it sees what it must.
--
-- `auth.uid()` is null in the dashboard and for the service role: removing a person
-- there still removes everything they had.

create function public.keep_asset_with_policy() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if auth.uid() is not null and exists (select 1 from public.policies p where p.asset_id = old.id) then
    raise exception 'this asset has a policy on file' using errcode = 'foreign_key_violation';
  end if;
  return old;
end $$;
revoke execute on function public.keep_asset_with_policy() from public, anon, authenticated;

create trigger keep_asset_with_policy before delete on public.assets
  for each row execute function public.keep_asset_with_policy();

-- Inverse:
--   drop trigger keep_asset_with_policy on public.assets;
--   drop function public.keep_asset_with_policy();
