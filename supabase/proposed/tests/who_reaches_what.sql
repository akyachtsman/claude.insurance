-- Who reaches which records: every kind of person against every table, view and stored file.
-- Run on a LOCAL copy of the schema only: it writes rows. Every line must start with "ok".
--
-- A table or view this file does not name fails the run. Decide who should read it, then add it.
--
-- a, b  clients of "Ours"          c  their broker, d their underwriter
-- 7     a client of "Elsewhere"    e  that broker, 5 that underwriter
-- f     a person client A named    9  an account with no profile
-- 1     a client of "Ours" and 3, a broker there, who both use two-step sign-in
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@clients.test'), ('00000000-0000-0000-0000-00000000000b', 'b@clients.test'),
  ('00000000-0000-0000-0000-00000000000c', 'broker@ours.test'), ('00000000-0000-0000-0000-00000000000d', 'under@ours.test'),
  ('00000000-0000-0000-0000-00000000000e', 'broker@elsewhere.test'), ('00000000-0000-0000-0000-000000000007', 'g@clients.test'),
  ('00000000-0000-0000-0000-000000000005', 'under@elsewhere.test'),
  ('00000000-0000-0000-0000-00000000000f', 'spouse@home.test'), ('00000000-0000-0000-0000-000000000009', 'stranger@home.test'),
  ('00000000-0000-0000-0000-000000000001', 'm@clients.test'), ('00000000-0000-0000-0000-000000000003', 'broker2fa@ours.test');
update auth.users set email_confirmed_at = now();
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'Ana', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'Ben', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000007', 'Gia', 'client', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000005', 'H', 'underwriter', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000001', 'Mo', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000003', 'C2', 'broker', '20000000-0000-0000-0000-000000000001');
insert into auth.mfa_factors (user_id, status) values
  ('00000000-0000-0000-0000-000000000001', 'verified'), ('00000000-0000-0000-0000-000000000003', 'verified');
insert into public.entities (id, owner, kind, name) values
  ('30000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'personal', 'Me'),
  ('30000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'business', 'Cafe'),
  ('30000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000007', 'personal', 'Me'),
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'personal', 'Me');
insert into public.entity_relationships (owner, from_entity, to_entity, role) values
  ('00000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000a2', 'owner');
insert into public.assets (id, entity_id, type, name, attrs) values
  ('40000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-00000000000a', 'home', 'Home A', '{"state": "FL", "uw": {"claims": "two"}}'),
  ('40000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-00000000000b', 'home', 'Home B', '{}'),
  ('40000000-0000-0000-0000-000000000007', '30000000-0000-0000-0000-000000000007', 'home', 'Home G', '{}'),
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'home', 'Home M', '{}');
insert into public.policies (id, asset_id, line, number, status, renewal_date, interests) values
  ('50000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'Homeowners', 'HO-123456789', 'active', current_date + 30, '[["Mortgagee", "Bank loan 99887766"]]'),
  ('50000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-00000000000b', 'Homeowners', 'HO-222333444', 'active', current_date + 30, '[]'),
  ('50000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000007', 'Homeowners', 'HO-777888999', 'active', current_date + 30, '[["Mortgagee", "Bank loan 11223344"]]'),
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Homeowners', 'HO-111', 'active', current_date + 30, '[]');
insert into public.coverage_checklists (brokerage_id, state, choices) values
  ('20000000-0000-0000-0000-000000000001', 'FL', '{"home.flood": true}'), ('20000000-0000-0000-0000-000000000002', 'FL', '{"home.flood": false}');
insert into public.coverage_log (brokerage_id, staff_id, staff_name, state, key) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'C', 'FL', 'home.flood'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000e', 'E', 'FL', 'home.flood');
insert into public.desk_companies (id, brokerage_id, name) values
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Co Ours'),
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Co Elsewhere');
insert into public.desk_underwriters (id, brokerage_id, company_id, name, email, writes) values
  ('61000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', 'Uma Ours', 'uma@co.test', '{home}'),
  ('61000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000002', 'Uli Elsewhere', 'uli@co.test', '{home}');
-- Requests: A has one at each interesting stage and kind; B one new; G one in underwriting.
insert into public.enhancement_requests (id, owner, subject, message, status, kind, asset_id) values
  ('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'A new', 'M', 'requested', 'change', '40000000-0000-0000-0000-00000000000a'),
  ('70000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'A uw', 'M', 'underwriting', 'change', null),
  ('70000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-00000000000a', 'A claim', 'M', 'underwriting', 'claim', null),
  ('70000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'B new', 'M', 'requested', 'change', null),
  ('70000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000007', 'G uw', 'M', 'underwriting', 'change', null);
alter table public.request_messages disable trigger user;
insert into public.request_messages (request_id, author, author_role, body, file_path, file_name) values
  ('70000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'client', 'hello', '70000000-0000-0000-0000-0000000000a1/90000000-0000-0000-0000-0000000000ff/x.pdf', 'x.pdf'),
  ('70000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000c', 'broker', 'sent on', null, null),
  ('70000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-00000000000a', 'client', 'photos', '70000000-0000-0000-0000-0000000000a3/90000000-0000-0000-0000-0000000000ff/p.png', 'p.png'),
  ('70000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'client', 'b says', null, null),
  ('70000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000007', 'client', 'g says', '70000000-0000-0000-0000-000000000071/90000000-0000-0000-0000-0000000000ff/g.pdf', 'g.pdf');
alter table public.request_messages enable trigger user;
insert into storage.buckets (id, name) values ('request-files', 'request-files') on conflict do nothing;
insert into storage.objects (bucket_id, name) values
  ('request-files', '70000000-0000-0000-0000-0000000000a1/90000000-0000-0000-0000-0000000000ff/x.pdf'), ('request-files', '70000000-0000-0000-0000-0000000000a3/90000000-0000-0000-0000-0000000000ff/p.png'),
  ('request-files', '70000000-0000-0000-0000-000000000071/90000000-0000-0000-0000-0000000000ff/g.pdf');
insert into public.outreach_campaigns (id, kind) values ('t_review', 'review') on conflict do nothing;
insert into public.outreach_messages (owner, campaign, subject, body, sent_by) values
  ('00000000-0000-0000-0000-00000000000a', 't_review', 'To A', 'body', '00000000-0000-0000-0000-00000000000c'),
  ('00000000-0000-0000-0000-000000000007', 't_review', 'To G', 'body', '00000000-0000-0000-0000-00000000000e');
insert into public.outreach_decisions (owner, asset_id, asset_name, finding, title, decision, decided_by) values
  ('00000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-00000000000a', 'Home A', 'flood', 'No flood', 'declined', '00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000007', 'Home G', 'flood', 'No flood', 'declined', '00000000-0000-0000-0000-000000000007');
alter table public.access_grants disable trigger user;
insert into public.access_grants (owner, email, name) values
  ('00000000-0000-0000-0000-00000000000a', 'spouse@home.test', 'Spouse'),
  ('00000000-0000-0000-0000-000000000007', 'cpa@firm.test', 'CPA');
alter table public.access_grants enable trigger user;
insert into public.help_queries (owner) values ('00000000-0000-0000-0000-00000000000a');
insert into public.policy_reads (staff) values ('00000000-0000-0000-0000-00000000000c');
insert into public.renewal_reminders (policy_id, renewal_date, days_ahead) values ('50000000-0000-0000-0000-00000000000a', current_date + 30, 30);
insert into public.enhancement_notifications (request_id, event) values ('70000000-0000-0000-0000-0000000000a1', 'requested');
insert into public.leads (domain, contact_name, contact_email) values ('residential', 'Lead Person', 'lead@home.test');
insert into public.rule_settings (id, settings) values (1, '{}') on conflict do nothing;
insert into public.help_settings (id) values (true) on conflict do nothing;

-- Live, but their files reach migrations/ in later pull requests: checked wherever they are built.
select to_regclass('public.placements') is not null as has_placements,
       to_regclass('public.policy_documents') is not null as has_documents,
       to_regclass('public.inventory_items') is not null as has_inventory \gset
\if :has_placements
insert into public.placements (id, brokerage_id, asset_id, cover) values
  ('80000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-00000000000a', 'Flood'),
  ('80000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000007', 'Flood');
insert into public.placement_lines (brokerage_id, placement_id, underwriter_id) values
  ('20000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-00000000000a', '61000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000007', '61000000-0000-0000-0000-000000000002');
-- A's quote is shown to them, and chosen once. Sent, so its brokers can no longer delete it.
update public.placement_lines set stage = 'offered', sent_on = current_date, premium = 900 where placement_id = '80000000-0000-0000-0000-00000000000a';
insert into public.quote_choices (placement_id, brokerage_id, line_id, seen, asset_name, cover, company_name, market, premium, premium_period, limits, deductible, leaves_out)
  select placement_id, brokerage_id, id, 'x', 'Home A', 'Flood', company_name, market, premium, premium_period, limits, deductible, leaves_out from public.placement_lines where stage = 'offered';
\endif
\if :has_documents
alter table public.policy_documents disable trigger user;
insert into public.policy_documents (policy_id, owner, kind, name, file_type, file_path, added_by, filed_at, removed_at) values
  ('50000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'policy', 'Filed', 'application/pdf', '50000000-0000-0000-0000-00000000000a/1.pdf', '00000000-0000-0000-0000-00000000000c', now(), null),
  ('50000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'policy', 'Not uploaded yet', 'application/pdf', '50000000-0000-0000-0000-00000000000a/2.pdf', '00000000-0000-0000-0000-00000000000c', null, null),
  ('50000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'policy', 'Removed', 'application/pdf', '50000000-0000-0000-0000-00000000000a/3.pdf', '00000000-0000-0000-0000-00000000000c', now(), now()),
  ('50000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000007', 'policy', 'Draft G', 'application/pdf', '50000000-0000-0000-0000-000000000007/1.pdf', '00000000-0000-0000-0000-00000000000e', null, null);
insert into storage.objects (bucket_id, name) values
  ('policy-files', '50000000-0000-0000-0000-00000000000a/1.pdf'), ('policy-files', '50000000-0000-0000-0000-00000000000a/3.pdf'), ('policy-files', '50000000-0000-0000-0000-000000000007/1.pdf');
alter table public.policy_documents enable trigger user;
\endif
\if :has_inventory
alter table public.inventory_items disable trigger user;
alter table public.inventory_files disable trigger user;
insert into public.inventory_items (id, asset_id, owner, room, name) values
  ('90000000-0000-0000-0000-0000000000a9', '40000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'Kitchen', 'Table');
insert into public.inventory_files (item_id, owner, kind, file_type, file_path) values
  ('90000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-00000000000a', 'photo', 'image/jpeg', '00000000-0000-0000-0000-00000000000a/i/1.jpg');
insert into storage.objects (bucket_id, name) values ('inventory-files', '00000000-0000-0000-0000-00000000000a/i/1.jpg');
alter table public.inventory_items enable trigger user;
alter table public.inventory_files enable trigger user;
\endif

-- `others`: the seeded ids that belong to somebody else, matched in the text of any row a person reaches.
create temp table people (label text, who text, aal text, others text);
insert into people values
  ('visitor','0','aal1'), ('client A','a','aal1'), ('client B','b','aal1'), ('client G','7','aal1'),
  ('broker','c','aal1'), ('underwriter','d','aal1'), ('broker G','e','aal1'), ('underwriter G','5','aal1'),
  ('viewer','f','aal1'), ('stranger','9','aal1'),
  ('client M, code not entered','1','aal1'), ('client M','1','aal2'), ('broker 2, code not entered','3','aal1'), ('broker 2','3','aal2');
update people set others = case
  when who in ('7', 'e', '5') then '-0{10}(0[abcd13]|a[123]|b1)'
  else '-0{10}(0[27e5]|71)' || case when who in ('c', 'd', '3') then '' else
    case when who in ('a', 'f') then '' else '|-0{10}(0a|a[123])' end || case when who = 'b' then '' else '|-0{10}(0b|b1)' end
    || case when who = '1' then '' else '|[^2]0{7}-(0{4}-){3}0{11}1' end end end;
create temp table rels as
  select c.oid as id, c.relname::text as rel, c.oid::regclass::text as full_name from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f')
  union all select 'storage.objects'::regclass, 'storage.objects', 'storage.objects';

-- Runs `q` as one person and undoes it. Returns its one value, or an error code.
create function pg_temp.try_as(who text, aal text, q text) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform set_config('request.jwt.claims', case when who = '0' then '' else
      json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', aal)::text end, true);
    execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
    begin execute q into got; exception when others then got := 'E' || sqlstate; end;
    reset role;
    raise exception using errcode = 'P0999', message = coalesce(got, 'null');
  exception when sqlstate 'P0999' then got := sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return got;
end $$;
create function pg_temp.verdict(label text, got text, want text) returns text language sql as $$
  select case when got is not distinct from want then 'ok   ' || label
    else 'FAIL ' || label || E'\n       got  ' || coalesce(got, 'nothing') || E'\n       want ' || coalesce(want, 'NOT NAMED HERE') end $$;
\t on

-- ── Reading: rows each person sees, at most 5 counted. Anyone not listed sees none ──────
-- Never staff on `policies`: it holds the lender's loan number.
create temp table may_read (rel text, want text);
insert into may_read values
  ('access_grants', 'broker 1, broker 2 1, broker G 1, client A 1, client G 1'),
  ('assets', 'broker 3, broker 2 3, broker G 1, client A 1, client B 1, client G 1, client M 1'),
  ('brokerages', 'broker 1, broker 2 1, broker G 1, client A 1, client B 1, client G 1, client M 1, underwriter 1, underwriter G 1'),
  ('coverage_checklists', 'broker 1, broker 2 1, broker G 1, client A 1, client B 1, client G 1, client M 1, underwriter 1, underwriter G 1'),
  ('coverage_log', 'broker 1, broker 2 1, broker G 1'),
  ('desk_client_logins', 'broker 3, broker 2 3, broker G 1'),
  ('desk_clients', 'broker 3, broker 2 3, broker G 1, underwriter 1, underwriter G 1'),
  ('desk_companies', 'broker 1, broker 2 1, broker G 1'),
  ('desk_policies', 'broker 3, broker 2 3, broker G 1'),
  ('desk_underwriters', 'broker 1, broker 2 1, broker G 1'),
  ('enhancement_notifications', 'nobody'),
  ('enhancement_requests', 'broker 4, broker 2 4, broker G 1, client A 3, client B 1, client G 1, underwriter 2, underwriter G 1'),
  ('entities', 'broker 4, broker 2 4, broker G 1, client A 2, client B 1, client G 1, client M 1'),
  ('entity_relationships', 'client A 1'),
  ('help_queries', 'nobody'),
  ('help_settings', 'broker 1, broker 2 1, broker G 1'),
  ('leads', 'nobody'),
  ('outreach_campaigns', 'broker 5, broker 2 5, broker G 5, client A 5, client B 5, client G 5, client M 5, stranger 5, underwriter 5, underwriter G 5, viewer 5'),
  ('outreach_decisions', 'broker 1, broker 2 1, broker G 1, client A 1, client G 1'),
  ('outreach_messages', 'broker 1, broker 2 1, broker G 1, client A 1, client G 1'),
  ('policies', 'client A 1, client B 1, client G 1, client M 1'),
  ('policy_reads', 'nobody'),
  ('profiles', 'broker 1, broker 2 1, broker G 1, client A 1, client B 1, client G 1, client M 1, underwriter 1, underwriter G 1'),
  ('renewal_reminders', 'nobody'),
  ('request_messages', 'broker 4, broker 2 4, broker G 1, client A 3, client B 1, client G 1, underwriter 2, underwriter G 1'),
  ('rule_settings', 'broker 1, broker 2 1, broker 2, code not entered 1, broker G 1, client A 1, client B 1, client G 1, client M 1, client M, code not entered 1, stranger 1, underwriter 1, underwriter G 1, viewer 1, visitor 1'),
  ('shared_assets', 'viewer 1'),
  ('shared_checklists', 'viewer 1'),
  ('shared_entities', 'viewer 2'),
  ('shared_owners', 'viewer 1'),
  ('shared_policies', 'viewer 1'),
  ('shared_relationships', 'viewer 1'),
  ('storage.objects', 'broker 2, broker 2 2, broker G 1, client A 2, client G 1, underwriter 1, underwriter G 1');
\if :has_placements
insert into may_read values ('placements', 'broker 1, broker 2 1, broker G 1'), ('placement_lines', 'broker 1, broker 2 1, broker G 1'),
  ('quote_choices', 'broker 1, broker 2 1'), ('client_quotes', 'client A 1');
\endif
\if :has_documents
insert into may_read values ('policy_documents', 'broker 3, broker 2 3, broker G 1, client A 1');
update may_read set want = 'broker 4, broker 2 4, broker G 2, client A 3, client G 1, underwriter 1, underwriter G 1' where rel = 'storage.objects';
\endif
\if :has_inventory
-- The client's alone: a list of valuables with photos is not even their broker's.
insert into may_read values ('inventory_items', 'client A 1'), ('inventory_files', 'client A 1');
update may_read set want = case when want like '%client A 3%' then replace(want, 'client A 3', 'client A 4') else replace(want, 'client A 2', 'client A 3') end where rel = 'storage.objects';
\endif
select pg_temp.verdict('who reads ' || rel, g.seen, w.want) from (
select rel, coalesce(string_agg(label || ' ' || n || case whose when '0' then '' when 'E42501' then ', whose unread' else ', NOT THEIRS ' || whose end,
         ', ' order by label) filter (where n not in ('0', 'E42501')), 'nobody') as seen
from (select rel, label, pg_temp.try_as(who, aal, format('select count(*) from (select 1 from %s limit 5) x', full_name)) as n,
             pg_temp.try_as(who, aal, format('select count(*) from %s x where x::text ~ %L', full_name, others)) as whose
        from rels cross join people) s
group by rel) g full join may_read w using (rel) order by rel;

-- ── Changing: how many rows each person can update or delete, and the granted columns ─────
-- Counted by a trigger that then skips the row, so one refused row cannot hide the others. What a value or
-- a stage may become is checked later than this: `tries` below and the tables' own files cover it.
create function pg_temp.count_row() returns trigger language plpgsql as $$
begin
  perform set_config('reach.n', (current_setting('reach.n')::int + 1)::text, true);
  if old::text ~ current_setting('reach.others') then perform set_config('reach.whose', ', NOT THEIRS', true); end if;
  return null;
end $$;
do $$ declare t text; begin
  for t in select full_name from rels join pg_class c on c.oid = rels.id where c.relkind in ('r', 'p') loop
    execute format('create trigger "!reach" before update or delete on %s for each row execute function pg_temp.count_row()', t);
  end loop;
end $$;
create function pg_temp.reach(who text, aal text, others text, q text) returns text language plpgsql as $$
declare got text;
begin
  begin
    perform set_config('reach.n', '0', true), set_config('reach.whose', '', true), set_config('reach.others', others, true), set_config('request.jwt.claims', case when who = '0' then '' else
      json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', aal)::text end, true);
    execute 'set local role ' || case when who = '0' then 'anon' else 'authenticated' end;
    begin execute q; got := current_setting('reach.n') || current_setting('reach.whose'); exception when others then got := 'E' || sqlstate; end;
    reset role;
    raise exception using errcode = 'P0999', message = got;
  exception when sqlstate 'P0999' then got := sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return got;
end $$;
-- Which rows, not which steps: request_stages.sql tries every step. Enabled again once this is measured.
alter table public.enhancement_requests disable trigger keep_request_order;
create temp table may_change (rel text, want text);
insert into may_change values
  ('access_grants', 'ended_at: client A 1, client G 1'),
  ('assets', 'DELETE: client A 1, client B 1, client G 1, client M 1 / attrs created_at entity_id facts held id meta name type value: client A 1, client B 1, client G 1, client M 1'),
  ('desk_companies', 'DELETE: broker 1, broker 2 1, broker G 1 / by_state kind market name network partner since states strength: broker 1, broker 2 1, broker G 1'),
  ('desk_underwriters', 'DELETE: broker 1, broker 2 1, broker G 1 / about company_id days declines email max_value min_value name needs phone submit title welcomes writes: broker 1, broker 2 1, broker G 1'),
  ('enhancement_requests', 'approved_at status: broker 4, broker 2 4, broker G 1, underwriter 1, underwriter G 1'),
  ('entities', 'DELETE: client A 2, client B 1, client G 1, client M 1 / created_at id industry kind label meta name owner subtype: client A 2, client B 1, client G 1, client M 1'),
  ('entity_relationships', 'DELETE: client A 1 / created_at from_entity id owner role stake to_entity: client A 1'),
  ('brokerages', 'help_model: broker 1, broker 2 1, broker G 1'),
  ('help_settings', 'model: broker 1, broker 2 1, broker G 1'),
  ('outreach_messages', 'read_at: client A 1, client G 1'),
  ('profiles', 'outreach_offers outreach_reviews outreach_updates reminder_email reminder_schedule: broker 1, broker 2 1, broker G 1, client A 1, client B 1, client G 1, client M 1, underwriter 1, underwriter G 1');
\if :has_placements
insert into may_change values
  ('placements', 'DELETE: broker G 1 / closed_at cover note: broker 1, broker 2 1, broker G 1'),
  ('placement_lines', 'DELETE: broker G 1 / answered_on deductible leaves_out limits note premium premium_period reason sent_on stage valid_until: broker 1, broker 2 1, broker G 1');
\endif
\if :has_documents
insert into may_change values
  ('policy_documents', 'filed_at removed_at: broker 2, broker 2 2, broker G 1'),
  ('storage.objects', 'DELETE: broker 1, broker 2 1');
\endif
\if :has_inventory
insert into may_change values
  ('inventory_items', 'DELETE: client A 1 / bought_year insured_apart kind name notes quantity room value_each: client A 1'), ('inventory_files', 'DELETE: client A 1');
update may_change set want = want || ', client A 1' where rel = 'storage.objects';
insert into may_change select 'storage.objects', 'DELETE: client A 1' where not exists (select 1 from may_change where rel = 'storage.objects');
\endif
create temp table rights as
  select rel, label, who, aal, others, full_name,
         (select string_agg(a.attname, ' ' order by a.attname) from pg_attribute a where a.attrelid = id and a.attnum > 0
             and not a.attisdropped and a.attgenerated = '' and has_column_privilege(r.name, id, a.attnum, 'UPDATE')) as cols,
         has_table_privilege(r.name, id, 'DELETE') as deletes
    from rels cross join people cross join lateral (select case when who = '0' then 'anon' else 'authenticated' end as name) r;
select pg_temp.verdict('who changes ' || rel, coalesce(g.changed, 'nobody'), coalesce(w.want, 'nobody')) from rels left join (
select rel, string_agg(what || ': ' || names, ' / ' order by what) as changed from (
  select rel, what, string_agg(label || ' ' || n, ', ' order by label) as names from (
    select rel, label, cols as what, pg_temp.reach(who, aal, others, format('update %s set %I = null', full_name, split_part(cols, ' ', 1))) as n
      from rights where cols is not null
    union all
    select rel, label, 'DELETE', pg_temp.reach(who, aal, others, 'delete from ' || full_name) from rights where deletes) tried
   where n <> '0' group by rel, what) by_change
group by rel) g using (rel) left join may_change w using (rel) order by rel;
do $$ declare t text; begin
  for t in select full_name from rels join pg_class c on c.oid = rels.id where c.relkind in ('r', 'p') loop
    execute format('drop trigger "!reach" on %s', t);
  end loop;
end $$;
alter table public.enhancement_requests enable trigger keep_request_order;

-- ── Adding: the columns a browser may send, visitor and signed in ────────────────────────
-- Whose row it may be is not swept: every insert rule needs its own rows in `tries` below or in its table's own file.
create temp table may_add (rel text, want text);
insert into may_add values
  ('access_grants', 'authenticated: email name relation'),
  ('assets', 'authenticated: attrs created_at entity_id facts held id meta name type value'),
  ('desk_companies', 'authenticated: by_state kind market name network partner since states strength'),
  ('desk_underwriters', 'authenticated: about company_id days declines email id max_value min_value name needs phone submit title welcomes writes'),
  ('enhancement_requests', 'authenticated: asset_id context entity_id id kind message owner policy_id subject'),
  ('entities', 'authenticated: created_at id industry kind label meta name owner subtype'),
  ('entity_relationships', 'authenticated: created_at from_entity id owner role stake to_entity'),
  ('leads', 'anon: contact_email contact_name contact_phone domain needs profile source'),
  ('outreach_decisions', 'authenticated: asset_id asset_name decision finding id owner reason title'),
  ('outreach_messages', 'authenticated: asset_id asset_name body campaign id owner subject'),
  ('request_messages', 'authenticated: body file_name file_path id request_id');
\if :has_placements
insert into may_add values
  ('placements', 'authenticated: asset_id cover note request_id'),
  ('placement_lines', 'authenticated: placement_id underwriter_id');
\endif
\if :has_documents
insert into may_add values ('policy_documents', 'authenticated: file_type id kind name policy_id');
\endif
\if :has_inventory
insert into may_add values
  ('inventory_items', 'authenticated: asset_id bought_year id insured_apart kind name notes quantity room value_each'), ('inventory_files', 'authenticated: file_type item_id kind');
\endif
select pg_temp.verdict('what a browser adds to ' || rel, coalesce(g.adds, 'nothing'), coalesce(w.want, 'nothing')) from rels left join (
select rel, string_agg(who || ': ' || cols, ' / ' order by who) as adds from (
  select rel, who, string_agg(a.attname, ' ' order by a.attname) as cols
    from rels cross join unnest(array['anon', 'authenticated']) who join pg_attribute a on a.attrelid = id and a.attnum > 0 and not a.attisdropped
   where has_column_privilege(who, id, a.attnum, 'INSERT') group by rel, who) by_role
group by rel) g using (rel) left join may_add w using (rel) where rel <> 'storage.objects' order by rel;

-- ── Crossing over: one person reaching into another's records ────────────────────────────
-- Storage names what it is doing; the rules on a request's files read it.
select set_config('storage.operation', 'object.upload', false) is not null as set \gset
create function pg_temp.ins(t text, cols text, vals text) returns text language sql as $$
  select format('with x as (insert into %s (%s) values (%s) returning 1) select count(*) from x', t, cols, vals) $$;
create temp table tries (n serial, who text, label text, q text, want text);
insert into tries (who, label, q, want) values
  ('f', 'viewer files a request', pg_temp.ins('public.enhancement_requests','subject,message',$$'s','m'$$), 'E42501'),
  ('9', 'stranger files a request', pg_temp.ins('public.enhancement_requests','subject,message',$$'s','m'$$), 'E42501'),
  ('c', 'broker files a request', pg_temp.ins('public.enhancement_requests','subject,message',$$'s','m'$$), 'E42501'),
  ('d', 'underwriter files a request', pg_temp.ins('public.enhancement_requests','subject,message',$$'s','m'$$), 'E42501'),
  ('a', 'client A files a general request', pg_temp.ins('public.enhancement_requests','subject,message',$$'s','m'$$), '1'),
  ('a', 'client A request naming own asset, entity and policy', pg_temp.ins('public.enhancement_requests','subject,message,asset_id,entity_id,policy_id',$$'s','m','40000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','50000000-0000-0000-0000-00000000000a'$$), '1'),
  ('a', 'client A request naming B''s asset', pg_temp.ins('public.enhancement_requests','subject,message,asset_id',$$'s','m','40000000-0000-0000-0000-00000000000b'$$), 'E42501'),
  ('a', 'client A request naming B''s entity', pg_temp.ins('public.enhancement_requests','subject,message,entity_id',$$'s','m','30000000-0000-0000-0000-00000000000b'$$), 'E42501'),
  ('a', 'client A request naming B''s policy', pg_temp.ins('public.enhancement_requests','subject,message,policy_id',$$'s','m','50000000-0000-0000-0000-00000000000b'$$), 'E42501'),
  ('a', 'client A links two own entities', pg_temp.ins('public.entity_relationships','owner,from_entity,to_entity,role',$$'00000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-0000000000a2','30000000-0000-0000-0000-00000000000a','trustee'$$), '1'),
  ('a', 'client A links own entity to B''s', pg_temp.ins('public.entity_relationships','owner,from_entity,to_entity,role',$$'00000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000b','owner'$$), 'E42501'),
  ('a', 'client A links B''s entity to own', pg_temp.ins('public.entity_relationships','owner,from_entity,to_entity,role',$$'00000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-00000000000a','owner'$$), 'E42501'),
  ('a', 'client A moves a link to B''s entity', $$with x as (update public.entity_relationships set to_entity = '30000000-0000-0000-0000-00000000000b' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A request for owner B', pg_temp.ins('public.enhancement_requests','subject,message,owner',$$'s','m','00000000-0000-0000-0000-00000000000b'$$), 'E42501'),
  ('a', 'client A request already approved', pg_temp.ins('public.enhancement_requests','subject,message,status',$$'s','m','approved'$$), 'E42501'),
  ('a', 'client A asset under B''s entity', pg_temp.ins('public.assets','entity_id,type,name',$$'30000000-0000-0000-0000-00000000000b','home','x'$$), 'E42501'),
  ('a', 'client A moves own asset under B''s entity', $$with x as (update public.assets set entity_id = '30000000-0000-0000-0000-00000000000b' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A entity owned by B', pg_temp.ins('public.entities','owner,kind,name',$$'00000000-0000-0000-0000-00000000000b','business','x'$$), 'E42501'),
  ('a', 'client A gives own entity to B', $$with x as (update public.entities set owner = '00000000-0000-0000-0000-00000000000b' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A writes a policy', pg_temp.ins('public.policies','asset_id,line',$$'40000000-0000-0000-0000-00000000000a','x'$$), 'E42501'),
  ('a', 'client A message on B''s request', pg_temp.ins('public.request_messages','request_id,body',$$'70000000-0000-0000-0000-0000000000b1','x'$$), 'E42501'),
  ('a', 'client A message on own request pointing at G''s file', pg_temp.ins('public.request_messages','request_id,body,file_path,file_name',$$'70000000-0000-0000-0000-0000000000a1','x','70000000-0000-0000-0000-000000000071/90000000-0000-0000-0000-0000000000ff/g.pdf','g.pdf'$$), 'E23514'),
  ('a', 'client A message claiming to be the broker', pg_temp.ins('public.request_messages','request_id,body,author_role',$$'70000000-0000-0000-0000-0000000000a1','x','broker'$$), 'E42501'),
  ('d', 'underwriter message on A''s new request', pg_temp.ins('public.request_messages','request_id,body',$$'70000000-0000-0000-0000-0000000000a1','x'$$), 'E42501'),
  ('e', 'broker G message on A''s request', pg_temp.ins('public.request_messages','request_id,body',$$'70000000-0000-0000-0000-0000000000a1','x'$$), 'E42501'),
  ('a', 'client A upload under B''s request', pg_temp.ins('storage.objects','bucket_id,name',$$'request-files','70000000-0000-0000-0000-0000000000b1/evil.pdf'$$), 'E42501'),
  ('a', 'client A upload under own request', pg_temp.ins('storage.objects','bucket_id,name',$$'request-files','70000000-0000-0000-0000-0000000000a1/ok.pdf'$$), '1'),
  ('a', 'client A upload at bucket root', pg_temp.ins('storage.objects','bucket_id,name',$$'request-files','loose.pdf'$$), 'E42501'),
  ('f', 'viewer upload under A''s request', pg_temp.ins('storage.objects','bucket_id,name',$$'request-files','70000000-0000-0000-0000-0000000000a1/v.pdf'$$), 'E42501'),
  ('d', 'underwriter reads file of A''s NEW request', $$select count(*) from storage.objects where name like '70000000-0000-0000-0000-0000000000a1/%'$$, '0'),
  ('c', 'broker message to G', pg_temp.ins('public.outreach_messages','owner,campaign,subject,body',$$'00000000-0000-0000-0000-000000000007','t_review','s','b'$$), 'E42501'),
  ('c', 'broker message to own client A', pg_temp.ins('public.outreach_messages','owner,campaign,subject,body',$$'00000000-0000-0000-0000-00000000000a','t_review','s','b'$$), '1'),
  ('c', 'broker message to A about G''s asset', pg_temp.ins('public.outreach_messages','owner,campaign,subject,body,asset_id',$$'00000000-0000-0000-0000-00000000000a','t_review','s','b','40000000-0000-0000-0000-000000000007'$$), 'E42501'),
  ('a', 'client A message to B', pg_temp.ins('public.outreach_messages','owner,campaign,subject,body',$$'00000000-0000-0000-0000-00000000000b','t_review','s','b'$$), 'E42501'),
  ('d', 'underwriter message to A', pg_temp.ins('public.outreach_messages','owner,campaign,subject,body',$$'00000000-0000-0000-0000-00000000000a','t_review','s','b'$$), 'E42501'),
  ('c', 'broker dismisses a gap for G', pg_temp.ins('public.outreach_decisions','owner,asset_id,asset_name,finding,title,decision,reason',$$'00000000-0000-0000-0000-000000000007','40000000-0000-0000-0000-000000000007','x','f','t','dismissed','r'$$), 'E42501'),
  ('a', 'client A decides for B''s asset', pg_temp.ins('public.outreach_decisions','owner,asset_id,asset_name,finding,title,decision',$$'00000000-0000-0000-0000-00000000000b','40000000-0000-0000-0000-00000000000b','x','f','t','declined'$$), 'E42501'),
  ('c', 'broker adds a company to another brokerage', pg_temp.ins('public.desk_companies','name,brokerage_id',$$'x','20000000-0000-0000-0000-000000000002'$$), 'E42501'),
  ('c', 'broker adds an underwriter under another brokerage''s company', pg_temp.ins('public.desk_underwriters','name,company_id,writes',$$'x','60000000-0000-0000-0000-000000000002','{home}'$$), 'E23503'),
  ('d', 'underwriter adds a company', pg_temp.ins('public.desk_companies','name',$$'x'$$), 'E42501'),
  ('a', 'client adds a company', pg_temp.ins('public.desk_companies','name',$$'x'$$), 'E42501'),
  ('c', 'broker records cover on G''s policy', $$select public.save_policy_record('50000000-0000-0000-0000-000000000007', null, '{}', null, null, null, null)$$, 'E42501'),
  ('d', 'underwriter records cover on A''s policy', $$select public.save_policy_record('50000000-0000-0000-0000-00000000000a', null, '{}', null, null, null, null)$$, 'E42501'),
  ('a', 'client A records cover on own policy', $$select public.save_policy_terms('50000000-0000-0000-0000-00000000000a', null, '{}')$$, 'E42501'),
  ('3', 'broker with authenticator, code not entered', $$select public.save_policy_terms('50000000-0000-0000-0000-00000000000a', null, '{}')$$, 'E42501'),
  ('a', 'client changes the brokerage checklist', $$select public.save_coverage_checklist('FL', null, '{}')$$, 'E42501'),
  ('9', 'stranger makes themselves a broker profile', pg_temp.ins('public.profiles','id,role,brokerage_id',$$'00000000-0000-0000-0000-000000000009','broker','20000000-0000-0000-0000-000000000001'$$), 'E42501'),
  ('9', 'stranger makes a client profile', pg_temp.ins('public.profiles','id',$$'00000000-0000-0000-0000-000000000009'$$), 'E42501'),
  ('a', 'client A changes own role', $$with x as (update public.profiles set role = 'broker' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A moves to another brokerage', $$with x as (update public.profiles set brokerage_id = '20000000-0000-0000-0000-000000000002' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A renames self', $$with x as (update public.profiles set full_name = 'Ben' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client A approves own request', $$with x as (update public.enhancement_requests set status = 'approved' returning 1) select count(*) from x$$, '0'),
  ('c', 'broker approves a change outright', $$with x as (update public.enhancement_requests set status = 'approved' where kind = 'change' returning 1) select count(*) from x$$, 'E42501'),
  ('e', 'broker G moves A''s request', $$with x as (update public.enhancement_requests set status = 'broker_review' where owner = '00000000-0000-0000-0000-00000000000a' returning 1) select count(*) from x$$, '0'),
  ('0', 'visitor leaves a lead', pg_temp.ins('public.leads','domain,contact_name,contact_email',$$'residential','n','e@x.test'$$), '1'),
  ('0', 'visitor changes rule settings', $$with x as (update public.rule_settings set settings = '{}' returning 1) select count(*) from x$$, 'E42501'),
  ('a', 'client changes rule settings', $$with x as (update public.rule_settings set settings = '{}' returning 1) select count(*) from x$$, 'E42501'),
  ('9', 'stranger calls the shared-policy reader directly', $$select count(*) from private.shared_policy_rows()$$, '0'),
  ('9', 'stranger calls the desk-policy reader directly', $$select count(*) from private.desk_policy_rows()$$, '0'),
  ('a', 'client A calls the desk-policy reader directly', $$select count(*) from private.desk_policy_rows()$$, '0'),
  ('a', 'client A asks private.shares()', $$select count(*) from private.shares()$$, 'E42501'),
  ('0', 'visitor calls second_step_done', $$select public.second_step_done()$$, 'E42501'),
  ('a', 'client calls the reminder claim', $$select count(*) from public.claim_renewal_reminders('00000000-0000-0000-0000-00000000000b')$$, 'E42501'),
  ('a', 'client calls claim_notification', $$select public.claim_notification('70000000-0000-0000-0000-0000000000a1','requested')$$, 'E42501'),
  ('a', 'client lists who is due a reminder', $$select count(*) from public.renewal_reminder_clients()$$, 'E42501'),
  ('f', 'viewer sees loan number or full policy number', $$select count(*) from public.shared_policies p where to_jsonb(p)::text ~ '99887766|123456789'$$, '0'),
  ('c', 'broker sees loan number or full policy number', $$select count(*) from public.desk_policies p where to_jsonb(p)::text ~ '99887766|123456789|11223344'$$, '0'),
  ('f', 'viewer sees underwriting answers', $$select count(*) from public.shared_assets a where to_jsonb(a)::text ~ 'claims'$$, '0');
\if :has_placements
insert into tries (who, label, q, want) select who, label, format('select public.choose_quote(%L, %L) is not null', l.id, coalesce(seen, md5(jsonb_build_array(p.asset_name, p.cover, l.company_name, l.market, l.premium, l.premium_period, l.limits, l.deductible, l.leaves_out, l.valid_until)::text))), want
  from public.placement_lines l join public.placements p on p.id = l.placement_id,
       (values ('a', 'client A chooses the quote shown to them', null, 'true'), ('a', 'client A chooses terms they did not see', 'x', 'false'),
               ('b', 'client B chooses A''s quote', null, 'E42501'), ('7', 'client G chooses A''s quote', null, 'E42501'), ('c', 'broker chooses for A', null, 'E42501'),
               ('d', 'underwriter chooses for A', null, 'E42501'), ('f', 'viewer chooses for A', null, 'E42501'), ('0', 'visitor chooses for A', null, 'E42501')) v (who, label, seen, want)
 where l.stage = 'offered';
\endif
\if :has_documents
insert into tries (who, label, q, want) values
  ('c', 'broker uploads the policy file they started', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), '1'),
  ('c', 'broker uploads a policy file with no document', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/9.pdf'$$), 'E42501'),
  ('c', 'broker uploads over broker G''s draft', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-000000000007/1.pdf'$$), 'E42501'),
  ('e', 'broker G uploads A''s policy file', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), 'E42501'),
  ('d', 'underwriter uploads A''s policy file', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), 'E42501'),
  ('a', 'client A uploads own policy file', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), 'E42501'),
  ('f', 'viewer uploads A''s policy file', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), 'E42501'),
  ('0', 'visitor uploads a policy file', pg_temp.ins('storage.objects','bucket_id,name',$$'policy-files','50000000-0000-0000-0000-00000000000a/2.pdf'$$), 'E42501');
\endif
select pg_temp.verdict(label, pg_temp.try_as(who, 'aal1', q), want) from tries order by n;

-- ── From one brokerage to another: every function a signed-in person may call ───────────────
-- A function this list does not name fails the run. Say what stops it, then add it.
--   'caller'   it takes no id, or answers only about the person who calls
--   'inside'   the function of the same name in `public`, or a view, is what the app calls
--   'tried'    it takes the id of somebody's record: tried below
create temp table callable (fn text, how text);
insert into callable values
  ('public.may_add_clients', 'caller'), ('public.second_step_done', 'caller'), ('public.save_coverage_checklist', 'caller'), ('private.save_coverage_checklist', 'inside'),
  ('private.adding_brokerage', 'caller'), ('private.desk_brokerage', 'caller'), ('private.hears', 'caller'), ('private.reads_leads', 'caller'),
  ('private.may_send_file', 'inside'),  -- a limit on the caller's own files; who may add one is the bucket's policy
  ('private.desk_client_logins', 'inside'), ('private.desk_client_rows', 'inside'), ('private.desk_policy_rows', 'inside'), ('private.desk_policy_terms', 'inside'),
  ('private.client_quote_rows', 'inside'), ('private.policy_links', 'inside'), ('private.shared_asset_rows', 'inside'), ('private.shared_checklist_rows', 'inside'),
  ('private.shared_entity_rows', 'inside'), ('private.shared_owner_rows', 'inside'), ('private.shared_policy_rows', 'inside'), ('private.shared_relationship_rows', 'inside'),
  ('private.broker_for', 'tried'), ('private.underwriter_for', 'tried'), ('private.asset_of', 'tried'), ('private.outreach_allowed', 'tried'),
  ('public.note_shared_open', 'tried'), ('private.note_shared_open', 'inside'), ('public.lead_invited', 'tried'),
  ('public.add_client_record', 'tried'), ('private.add_client_record', 'inside'), ('public.change_policy', 'tried'), ('private.change_policy', 'inside'),
  ('public.rename_client', 'tried'), ('private.rename_client', 'inside'), ('public.renew_policy', 'tried'), ('private.renew_policy', 'inside'),
  ('public.save_policy_cover', 'tried'), ('private.save_policy_cover', 'inside'), ('public.save_policy_record', 'tried'), ('private.save_policy_record', 'inside'),
  ('public.save_policy_terms', 'tried'), ('private.save_policy_terms', 'inside'), ('public.choose_quote', 'tried'), ('private.choose_quote', 'inside');
select pg_temp.verdict('named: ' || coalesce(f.name, c.fn), case when f.name is null then 'gone' else 'here' end, case when c.fn is null then null else 'here' end)
  from (select distinct n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname in ('public', 'private') and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'EXECUTE')) f
  full join callable c on c.fn = f.name;

update public.brokerages set takes_leads = true where id = '20000000-0000-0000-0000-000000000001';
-- On client A's records: the broker of "Elsewhere" is refused, and A's own broker is not, so the refusal is not for some other reason.
create temp table crossing (fn text, args text, want text);
insert into crossing values
  ('private.broker_for', '$A', 'false'),
  ('private.asset_of', '$H, $A', 'false'),
  ('private.outreach_allowed', '$A, ''t_review''', 'false'),
  ('public.lead_invited', '(select id from public.leads where contact_name = ''Lead Person''), $A', 'false'),
  ('public.rename_client', '$A, ''X''', 'E42501'), ('public.rename_client', '$A, ''X'', ''No name of theirs''', 'E42501'),
  ('public.add_client_record', '$A, gen_random_uuid(), ''{"kind": "business", "name": "X"}'', ''{"type": "home", "name": "X"}'', null', 'E42501'),
  ('public.change_policy', '$P, ''{"carrier": {"was": null, "now": "X"}}''', 'E42501'),
  ('public.renew_policy', '$P, gen_random_uuid(), ''{}'', ''{}'', ''{}''', 'E42501'),
  ('public.save_policy_cover', '$P, null, ''{}'', ''{}''', 'E42501'),
  ('public.save_policy_record', '$P, null, ''{}'', null, null, null, null', 'E42501'),
  ('public.save_policy_terms', '$P, null, ''{}''', 'E42501');
create temp table crossed as
  select c.*, pg_temp.try_as('e', 'aal1', q) as theirs, pg_temp.try_as('c', 'aal1', q) as ours
    from crossing c cross join lateral (select 'select ' || fn || '(' || replace(replace(replace(args, '$A', '''00000000-0000-0000-0000-00000000000a'''),
      '$H', '''40000000-0000-0000-0000-00000000000a'''), '$P', '''50000000-0000-0000-0000-00000000000a''') || ')::text' as q) x;
select pg_temp.verdict('another brokerage''s broker: ' || fn, theirs, want) from crossed;
select pg_temp.verdict('while their own is let in: ' || fn, case when ours = want then ours else 'in' end, 'in') from crossed;
insert into crossing (fn) values ('private.underwriter_for'), ('public.note_shared_open'), ('public.choose_quote');  -- below, and above for the last
select pg_temp.verdict('tried: ' || c.fn, (select 'tried' from crossing x where x.fn = c.fn limit 1), 'tried') from callable c where c.how = 'tried';
select pg_temp.verdict('underwriter ' || w, pg_temp.try_as(w, 'aal1', 'select private.underwriter_for(''00000000-0000-0000-0000-00000000000a'')'), want) from (values ('5', 'false'), ('d', 'true')) v (w, want);
create function pg_temp.say_opened() returns trigger language plpgsql as $$ begin raise exception 'noted' using errcode = 'P0998'; end $$;
create trigger say_opened before update on public.access_grants for each row execute function pg_temp.say_opened();
select pg_temp.verdict('opening shared records is noted for ' || w, pg_temp.try_as(w, 'aal1', 'select public.note_shared_open(''00000000-0000-0000-0000-00000000000a'')'), want)
  from (values ('e', 'null'), ('5', 'null'), ('7', 'null'), ('f', 'EP0998')) v (w, want);
rollback;
