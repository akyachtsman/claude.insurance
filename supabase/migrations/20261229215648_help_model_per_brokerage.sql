-- Each brokerage has its own Help desk model. APPLIED 2026-12-29 (UTC) as version
-- 20261229215648, with the owner's approval. Tried live and undone: a private broker changes
-- their own brokerage's model and no other column; a client and the demo broker change nothing.
--
-- Why: help_settings is one row, so one brokerage's broker changed the model that every
-- other brokerage's clients get.
--
-- The choice moves to the brokerage's own row, which its people already read ("brokerages
-- select own"). Only its brokers change it, and not the demo's, as before. Every brokerage
-- starts on today's choice. `help_settings` stays, unread.
-- No DROP or DELETE.

begin;
set local lock_timeout = '5s';

alter table public.brokerages add column help_model text not null default 'claude-opus-5-6'
  constraint brokerages_help_model_check
  check (help_model in ('claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'));
comment on column public.brokerages.help_model is 'The model its clients'' Help desk answers come from. Set by its brokers.';
update public.brokerages set help_model = (select s.model from public.help_settings s)
  where exists (select 1 from public.help_settings);

grant update (help_model) on public.brokerages to authenticated;
create policy "brokerages update own help model" on public.brokerages for update to authenticated
  using (id = (select private.adding_brokerage()))
  with check (id = (select private.adding_brokerage()));

commit;

-- Checks: supabase/proposed/tests/help_model_per_brokerage.sql, on a local copy of the schema.
-- Inverse: drop policy "brokerages update own help model"; revoke update (help_model); drop column help_model.
