# supabase/proposed/ — written, NOT applied

`supabase/migrations/` mirrors the schema that is **actually provisioned** (its
versions match `list_migrations`). Anything in this directory is a migration that
has been **written but deliberately not applied**: destructive commands, data resets,
migrations and deploys need the owner's explicit approval (`.main/SECURITY.md`,
*Working on the database from a session*, which also says how to apply one).

Move a file to `migrations/` only in the same change that applies it: run the probe in
its footer **as a client session** (service-role bypasses RLS and would report a false
pass), and take its row out of the table below. A file the deployed functions depend on
says so in its row, and that it blocks the deploy.

No DROP in any of them: the Supabase connector hangs on it and applies nothing. Write
`ALTER POLICY` instead.

`tests/` holds the checks for migrations already applied as well as waiting ones, run on
a local copy of the schema.

| file | why it is waiting |
|---|---|
| `20261229_desk_records.sql` | Lets a broker add clients, assets and policies of their own brokerage and correct a policy; the demo brokerage is refused. The owner said yes on 2026-12-28. Applied before this version of the app is merged, because Record cover saves through it. Checks: `tests/desk_records.sql` |
| `20261229_policy_history.sql` | Keeps each renewal as a policy row of its own, and lets a broker file one. The owner said yes on 2026-12-28, for once the review has passed. Needs `20261229_desk_records.sql` first. Blocks the merge of the app and of `help-ask`, which read `policies.renews`. Then `supabase/seed/demo_policy_history.sql`, once the new app is live. Checks: `tests/policy_history.sql` |
| `20261229_placements.sql` | Waits for the owner's yes. Two tables for the Broker desk: which underwriters an asset was sent to, and each one's stage, quote or reason. Checks: `tests/placements.sql`. |
| `20261006_profiles_no_client_insert.sql` | **Its security effect is already LIVE** — the `revoke insert` was applied 2026-10-09 as step 2 of `migrations/20261005120100_profiles_role_not_self_assignable.sql`, and verified as a client session (42501). What is left is its `drop policy` line alone: redundant (the policy is now narrower *and* dormant) and unrunnable through the Supabase MCP, which hangs on any DROP. A one-statement tidy-up for the Dashboard SQL editor, not a gate. |
| `20261229_policy_documents.sql` | Waiting for the owner's approval. Real policy documents: one new table, one new private bucket, nothing existing changed. The checks are in `tests/policy_documents.sql` (95 lines, all "ok" on a local copy). The app works without it: the Documents page then lists no files. |
