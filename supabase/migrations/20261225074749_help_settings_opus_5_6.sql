-- help_settings: the Opus tier becomes claude-opus-5-6, and the desk moves to it.
--
-- Three things on the singleton row's table, no table, policy or grant touched:
--   1. the CHECK allows claude-opus-5-6 in place of claude-opus-5-5
--      (Sonnet and Haiku unchanged);
--   2. the stored tier becomes claude-opus-5-6. Measured 2026-12-25: the live row
--      holds claude-sonnet-5-5, set by a broker on 2026-10-14, so changing the
--      allowed list alone would leave every answer on Sonnet;
--   3. the column default follows the first tier.
--
-- The stamp trigger runs on (2): updated_at moves and updated_by becomes null,
-- because auth.uid() is null for `postgres`. A null there means "a migration".
--
-- ✅ APPLIED 2026-12-25 through the Supabase connector (`apply_migration`) on the
-- owner's approval of the switch, as version 20261225074749, and read back with
-- the check in the footer. Until the function and browser code naming the new id
-- deploy, the function treats it as its own default (an Opus).
--
-- INVERSE:
--   alter table public.help_settings drop constraint help_settings_model_check;
--   update public.help_settings set model = 'claude-sonnet-5-5' where id;
--   alter table public.help_settings add constraint help_settings_model_check
--     check (model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'));
--   alter table public.help_settings alter column model set default 'claude-opus-5-5';

alter table public.help_settings drop constraint help_settings_model_check;

update public.help_settings set model = 'claude-opus-5-6' where id;

alter table public.help_settings add constraint help_settings_model_check
  check (model in ('claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'));

alter table public.help_settings alter column model set default 'claude-opus-5-6';

-- CHECK (read-only), run after apply and as expected: claude-opus-5-6 | the three ids above | 'claude-opus-5-6'::text
--   select (select model from public.help_settings) as stored,
--          (select pg_get_constraintdef(oid) from pg_constraint
--            where conrelid = 'public.help_settings'::regclass
--              and conname = 'help_settings_model_check') as allowed,
--          (select column_default from information_schema.columns
--            where table_schema = 'public' and table_name = 'help_settings'
--              and column_name = 'model') as column_default;
