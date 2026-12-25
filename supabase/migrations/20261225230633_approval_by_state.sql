-- A brokerage's approval with a company, answered for each state on its own.
--
-- APPLIED 2026-12-25 on the owner's explicit approval, as version 20261225230633.
-- Every statement as below; most of this header and the footer were left out of the
-- call. Probed live and rolled back: the broker adds, reads and changes answers, and
-- a wrong answer or state is refused; the client and underwriter logins cannot add
-- and see 0 rows; anon is refused. get_advisors unchanged. Builds on
-- 20261225184704_underwriter_list.
--
-- Why: an insurer appoints a broker state by state, and the owner asked for
-- "completely separate panels for California and Florida" (2026-12-25). Today
-- `network`, `since` and `partner` hold one answer for every state.
--
-- What it does: adds one column. `by_state` holds an answer for a state, such as
--   {"CA": {"network": "in", "since": "2024", "partner": ""}}
-- A state with no entry keeps the company's own `network` answer, so nothing
-- already saved changes meaning. Who may read or change a company is unchanged:
-- the row policy covers the new column, and the grants below name only it.
--
-- One column, not a table: the answers save together with the company under the
-- `updated_at` check, so a change can never be half saved.
--
-- No DROP: the Supabase connector hangs on it (supabase/proposed/README.md).

begin;

alter table public.desk_companies
  add column by_state jsonb not null default '{}'
  constraint desk_companies_by_state_check check (
    jsonb_typeof(by_state) = 'object'
    and char_length(by_state::text) <= 2000
    -- Keys are state codes, and every answer is one the app knows.
    and not jsonb_path_exists(by_state, '$.keyvalue() ? (!(@.key like_regex "^[A-Z]{2}$"))')
    and not jsonb_path_exists(by_state, '$.* ? (!(@.network == "in" || @.network == "partner" || @.network == "none"))')
  );

grant insert (by_state), update (by_state) on public.desk_companies to authenticated;

commit;

-- ── Checks ───────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/approval_by_state.sql, on a local copy of the schema.
