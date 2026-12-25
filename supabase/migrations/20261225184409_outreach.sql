-- Client outreach: messages a broker sends into the Keep, the client's choice of
-- what they receive, and a record of cover they turned down.
--
-- APPLIED 2026-12-25 on the owner's approval, after broker_desk_access, which
-- creates the `private` schema and private.broker_for(client). Read back from the
-- catalog, then 23 of 23 access checks passed as the three demo logins.
--
-- Sends nothing outside the app: a "sent" message is a row its client can read.
-- Email is a later step and needs a sending domain.
--
-- `drop` hangs the Supabase MCP, so there is none here; run once.

begin;

-- 1. What each client agrees to receive. Account notices (a policy ended or
--    ending) are not a choice: they concern cover the client already bought.
alter table public.profiles
  add column if not exists outreach_reviews boolean not null default true,
  add column if not exists outreach_offers  boolean not null default true,
  add column if not exists outreach_updates boolean not null default true;
grant update (outreach_reviews, outreach_offers, outreach_updates) on public.profiles to authenticated;

-- The message library's ids and what kind each is, the same as
-- content/outreach-messages.json (outreach.test.mjs compares them). The kind comes
-- from here and not from the sender, so an offer cannot be sent to a client who
-- opted out by calling it an account notice. The wording is not checked.
create table public.outreach_campaigns (
  id   text primary key,
  kind text not null check (kind in ('account','review','offer','update'))
);
insert into public.outreach_campaigns (id, kind) values
  ('uninsured', 'review'),
  ('lapse', 'account'),
  ('ended', 'account'),
  ('not-started', 'account'),
  ('confirm-status', 'account'),
  ('flood', 'review'),
  ('below-value', 'review'),
  ('umbrella-hole', 'review'),
  ('low-limit', 'review'),
  ('missing-cover', 'review'),
  ('confirm-policy', 'review'),
  ('workers-comp', 'review'),
  ('appraisal', 'review'),
  ('new-asset', 'review'),
  ('annual', 'review'),
  ('umbrella', 'offer'),
  ('excess-flood', 'offer'),
  ('cyber', 'offer'),
  ('worth-adding', 'offer'),
  ('briefing', 'update'),
  ('special', 'update');
alter table public.outreach_campaigns enable row level security;
revoke all on public.outreach_campaigns from anon, authenticated, service_role;
grant select on public.outreach_campaigns to authenticated;
create policy oc_select on public.outreach_campaigns for select to authenticated using (true);

-- Definer, so it can read the client's choice whatever the broker may read. It
-- answers only for a broker of that client, so it cannot look up anyone else.
create or replace function private.outreach_allowed(client uuid, message_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.broker_for(client) and exists (
    select 1 from public.profiles p cross join public.outreach_campaigns c
    where p.id = client and c.id = message_id and case c.kind
      when 'account' then true
      when 'review'  then p.outreach_reviews
      when 'offer'   then p.outreach_offers
      when 'update'  then p.outreach_updates
      else false end)
$$;
revoke all on function private.outreach_allowed(uuid, text) from public, anon;
grant execute on function private.outreach_allowed(uuid, text) to authenticated;

-- Does this asset belong to this person? Definer for the same reason.
create or replace function private.asset_of(asset uuid, person uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (person = (select auth.uid()) or private.broker_for(person)) and exists (
    select 1 from public.assets a join public.entities e on e.id = a.entity_id
    where a.id = asset and e.owner = person)
$$;
revoke all on function private.asset_of(uuid, uuid) from public, anon;
grant execute on function private.asset_of(uuid, uuid) to authenticated;

-- 2. Messages. The text is stored as sent, so the record cannot change when the
--    library does. asset_name keeps the record readable after an asset is gone.
create table public.outreach_messages (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references auth.users(id) on delete cascade,
  asset_id    uuid references public.assets(id) on delete set null,
  asset_name  text check (char_length(asset_name) <= 200),
  campaign    text not null references public.outreach_campaigns(id),
  subject     text not null check (char_length(subject) between 1 and 200),
  body        text not null check (char_length(body) between 1 and 4000),
  -- An unfilled {blank} must never reach a client.
  constraint outreach_messages_filled check (subject !~ '\{[a-z_]+\}' and body !~ '\{[a-z_]+\}'),
  sent_by     uuid default auth.uid() references auth.users(id) on delete set null,
  sent_at     timestamptz not null default now(),
  read_at     timestamptz
);
create index outreach_messages_owner_idx on public.outreach_messages (owner, sent_at desc);
create index outreach_messages_asset_idx on public.outreach_messages (asset_id);
create index outreach_messages_campaign_idx on public.outreach_messages (campaign);
create index outreach_messages_sent_by_idx on public.outreach_messages (sent_by);
alter table public.outreach_messages enable row level security;
revoke all on public.outreach_messages from anon, authenticated, service_role;
grant select on public.outreach_messages to authenticated;
grant insert (owner, asset_id, asset_name, campaign, subject, body) on public.outreach_messages to authenticated;
grant update (read_at) on public.outreach_messages to authenticated;

create policy om_select on public.outreach_messages for select to authenticated
  using (owner = (select auth.uid()) or private.broker_for(owner));
create policy om_broker_insert on public.outreach_messages for insert to authenticated
  with check (private.outreach_allowed(owner, campaign)
    and (asset_id is null or private.asset_of(asset_id, owner)));
create policy om_client_read on public.outreach_messages for update to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

-- 3. How each gap ended. Append-only: a change of mind is a new row, and the
--    latest row for an asset and finding is the one that stands. The client may
--    keep things as they are; a broker may dismiss a finding, with a reason.
create table public.outreach_decisions (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  asset_id    uuid references public.assets(id) on delete set null,
  asset_name  text not null check (char_length(asset_name) between 1 and 200),
  finding     text not null check (char_length(finding) between 1 and 200),
  title       text not null check (char_length(title) between 1 and 200),
  decision    text not null check (decision in ('declined','dismissed','reopened')),
  reason      text check (char_length(reason) <= 1000),
  constraint outreach_decisions_reason check (decision <> 'dismissed' or char_length(btrim(coalesce(reason, ''))) > 0),
  decided_by  uuid default auth.uid() references auth.users(id) on delete set null,
  decided_at  timestamptz not null default now()
);
create index outreach_decisions_owner_idx on public.outreach_decisions (owner, decided_at desc);
create index outreach_decisions_asset_idx on public.outreach_decisions (asset_id);
create index outreach_decisions_decided_by_idx on public.outreach_decisions (decided_by);
alter table public.outreach_decisions enable row level security;
revoke all on public.outreach_decisions from anon, authenticated, service_role;
grant select on public.outreach_decisions to authenticated;
grant insert (owner, asset_id, asset_name, finding, title, decision, reason) on public.outreach_decisions to authenticated;

create policy od_select on public.outreach_decisions for select to authenticated
  using (owner = (select auth.uid()) or private.broker_for(owner));
create policy od_insert on public.outreach_decisions for insert to authenticated
  with check (private.asset_of(asset_id, owner) and (
    (owner = (select auth.uid()) and decision in ('declined','reopened'))
    or (private.broker_for(owner) and decision in ('dismissed','reopened'))));

commit;
