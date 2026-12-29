-- after: 20261227201441
-- run.sh applies this once that migration is in, and any later one on top of it. When you read the
-- grants again from live, move the number to the newest applied migration.
-- Table, column and function grants as read from the live database on 2026-12-29.
revoke all on all tables in schema public from anon, authenticated, service_role;
grant DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE on public.help_queries to service_role;
grant DELETE, INSERT, SELECT on public.policy_reads to service_role;
grant DELETE, INSERT, SELECT, UPDATE on public.assets, public.entities, public.entity_relationships to authenticated;
grant DELETE, SELECT on public.desk_companies, public.desk_underwriters to authenticated;
grant INSERT (about, company_id, days, declines, email, max_value, min_value, name, needs, phone, submit, title, welcomes, writes) on public.desk_underwriters to authenticated;
grant INSERT (asset_id, asset_name, body, campaign, owner, subject) on public.outreach_messages to authenticated;
grant INSERT (asset_id, asset_name, decision, finding, owner, reason, title) on public.outreach_decisions to authenticated;
grant INSERT (asset_id, context, entity_id, kind, message, owner, policy_id, subject) on public.enhancement_requests to authenticated;
grant INSERT (body, file_name, file_path, request_id) on public.request_messages to authenticated;
grant INSERT (by_state, kind, market, name, network, partner, since, states, strength) on public.desk_companies to authenticated;
grant INSERT (contact_email, contact_name, contact_phone, domain, needs, profile, source) on public.leads to anon;
grant INSERT (email, name, relation) on public.access_grants to authenticated;
grant INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE on public.enhancement_notifications to service_role;
grant REFERENCES, SELECT, TRIGGER, TRUNCATE on public.request_messages to service_role;
grant REFERENCES, TRIGGER, TRUNCATE on public.assets, public.enhancement_requests, public.entities, public.entity_relationships, public.leads, public.policies, public.profiles, public.rule_settings to service_role;
grant SELECT on public.access_grants, public.brokerages, public.coverage_checklists, public.coverage_log, public.desk_clients, public.desk_policies, public.enhancement_requests, public.help_settings, public.outreach_campaigns, public.outreach_decisions, public.outreach_messages, public.policies, public.profiles, public.request_messages, public.rule_settings, public.shared_assets, public.shared_checklists, public.shared_entities, public.shared_owners, public.shared_policies, public.shared_relationships to authenticated;
grant SELECT on public.help_settings to service_role;
grant SELECT on public.rule_settings to anon;
grant UPDATE (about, company_id, days, declines, email, max_value, min_value, name, needs, phone, submit, title, welcomes, writes) on public.desk_underwriters to authenticated;
grant UPDATE (approved_at, status) on public.enhancement_requests to authenticated;
grant UPDATE (by_state, kind, market, name, network, partner, since, states, strength) on public.desk_companies to authenticated;
grant UPDATE (ended_at) on public.access_grants to authenticated;
grant UPDATE (model) on public.help_settings to authenticated;
grant UPDATE (outreach_offers, outreach_reviews, outreach_updates, reminder_email, reminder_schedule) on public.profiles to authenticated;
grant UPDATE (read_at) on public.outreach_messages to authenticated;
-- What a table or function made after this gets by default, as live has it: a table, nothing for a
-- browser. A function is still open to everyone (Postgres's own default) until its migration revokes that.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public grant truncate, references, trigger on tables to service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
-- Functions: nobody but the roles live names.
revoke all on all functions in schema public, private from public, anon, authenticated, service_role;
grant execute on function public.claim_notification(uuid,text), public.claim_renewal_reminders(uuid), public.renewal_reminder_clients() to service_role;
grant execute on function public.note_shared_open(uuid), public.save_coverage_checklist(text,timestamptz,jsonb), public.save_policy_record(uuid,timestamptz,jsonb,date,date,numeric,text), public.save_policy_terms(uuid,timestamptz,jsonb), public.second_step_done() to authenticated;
grant execute on function private.asset_of(uuid,uuid), private.broker_for(uuid), private.desk_brokerage(), private.desk_client_rows(), private.desk_policy_rows(), private.desk_policy_terms(), private.note_shared_open(uuid), private.outreach_allowed(uuid,text), private.save_coverage_checklist(text,timestamptz,jsonb), private.save_policy_record(uuid,timestamptz,jsonb,date,date,numeric,text), private.save_policy_terms(uuid,timestamptz,jsonb), private.shared_asset_rows(), private.shared_checklist_rows(), private.shared_entity_rows(), private.shared_owner_rows(), private.shared_policy_rows(), private.shared_relationship_rows(), private.underwriter_for(uuid) to authenticated;
grant execute on function public.stamp_help_settings() to public;
