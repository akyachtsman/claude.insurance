-- An open page is told at once that something it may show has changed (js/live.js), and a
-- client's name is saved only over the one the broker saw. APPLIED 2027-01-01 (UTC) as version
-- 20270101082441, with the owner's approval. Read back afterwards: 21 triggers, the grants and the
-- policy are this file's; in a transaction rolled back, a change to a demo asset was told to that
-- client and the demo brokerage alone, and neither demo login hears a channel that is not its own.
--
-- The signal names the table that changed and nothing else: no value, and nobody. Each client and
-- each brokerage has a private channel of its own, and the policy at the end decides who listens.
-- What a page then reads is decided by the row policies, as before.
begin;

-- Who hears of a change to this row. A client's own things are told to that client, whoever may
-- view their records (the channel is the client's), and their brokerage; the home inventory is
-- the client's alone, so the brokerage is not told that it moved.
create function private.announce() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r constant jsonb := to_jsonb(coalesce(new, old));
  client uuid;
  channel text;
  told text;
begin
  client := case tg_table_name
    when 'profiles' then r ->> 'id'
    when 'assets' then (select e.owner::text from public.entities e where e.id = (r ->> 'entity_id')::uuid)
    when 'policies' then (select e.owner::text from public.assets a join public.entities e on e.id = a.entity_id where a.id = (r ->> 'asset_id')::uuid)
    when 'request_messages' then (select q.owner::text from public.enhancement_requests q where q.id = (r ->> 'request_id')::uuid)
    when 'placement_lines' then (select p.owner::text from public.placements p where p.id = (r ->> 'placement_id')::uuid)
    when 'quote_choices' then (select p.owner::text from public.placements p where p.id = (r ->> 'placement_id')::uuid)
    else r ->> 'owner'
  end;
  for channel in
    select 'client:' || client where client is not null
    union
    select 'desk:' || b.id from public.brokerages b
    where case when tg_table_name = 'leads' then case when (r ->> 'sample')::boolean then b.demo else b.takes_leads and not b.demo end
      when tg_table_name like 'inventory%' then false
      else b.id = coalesce((r ->> 'brokerage_id')::uuid, (select p.brokerage_id from public.profiles p where p.id = client)) end
    union
    -- What a client is shown of the brokerage's own choices.
    select 'client:' || p.id from public.profiles p
    where tg_table_name = 'coverage_checklists' and p.brokerage_id = (r ->> 'brokerage_id')::uuid and p.role = 'client'
  loop
    -- Once for each table and channel in a transaction, however many rows it writes.
    told := coalesce(current_setting('announce.told', true), '');
    continue when position(' ' || tg_table_name || '@' || channel in told) > 0;
    perform set_config('announce.told', told || ' ' || tg_table_name || '@' || channel, true);
    perform realtime.send(jsonb_build_object('table', tg_table_name), 'changed', channel, true);
  end loop;
  return null;
end
$$;
revoke all on function private.announce() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['access_grants', 'assets', 'coverage_checklists', 'coverage_log', 'desk_companies', 'desk_underwriters',
    'enhancement_requests', 'entities', 'entity_relationships', 'inventory_files', 'inventory_items', 'leads', 'outreach_decisions',
    'outreach_messages', 'placement_lines', 'placements', 'policies', 'policy_documents', 'profiles', 'quote_choices', 'request_messages'] loop
    execute format('create trigger announce after insert or update or delete on public.%I for each row execute function private.announce()', t);
  end loop;
end $$;

-- A client hears their own channel and those of the people who share records with them; staff
-- hear their own brokerage's. Nobody may send on one.
create function private.hears(channel text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.second_step_done() and (
    channel = 'client:' || auth.uid()
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('broker', 'underwriter') and channel = 'desk:' || p.brokerage_id)
    or exists (select 1 from private.viewable() v (owner) where channel = 'client:' || v.owner))
$$;
revoke all on function private.hears(text) from public, anon;
grant execute on function private.hears(text) to authenticated;

create policy "hears own signals" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select private.hears((select realtime.topic()))));

-- → false when the client's name is no longer the one the broker saw. Who may do it is still
-- decided by the function of two, and the name is only compared for them.
create function private.rename_client(p_client uuid, p_name text, p_seen text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if private.broker_for(p_client) then
    perform 1 from public.profiles p where p.id = p_client and coalesce(p.full_name, '') = p_seen for update;
    if not found then return false; end if;
  end if;
  perform private.rename_client(p_client, p_name);
  return true;
end
$$;
create function public.rename_client(p_client uuid, p_name text, p_seen text) returns boolean
language sql security invoker set search_path = ''
as $$ select private.rename_client(p_client, p_name, p_seen) $$;
revoke all on function private.rename_client(uuid, text, text), public.rename_client(uuid, text, text) from public, anon;
grant execute on function private.rename_client(uuid, text, text), public.rename_client(uuid, text, text) to authenticated;

commit;

-- Checks: supabase/proposed/tests/live_signals.sql, on a local copy of the schema.
-- Inverse: drop policy "hears own signals" on realtime.messages; drop function private.announce() cascade;
--   drop function private.hears(text), public.rename_client(uuid, text, text), private.rename_client(uuid, text, text);
