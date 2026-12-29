# Security — claude.insurance

Supabase project `insurance` (`bdsegmjcgfmgzuxwiplj`). Edge Functions and deploys:
[EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md); the Help desk boundary: [HELP-DESK.md](HELP-DESK.md).

## Before touching the database
Measure what this session's credential reaches, every session, before any database call:
```
mcp__Supabase__execute_sql(bdsegmjcgfmgzuxwiplj):
  select current_user, session_user,
         (select rolsuper     from pg_roles where rolname = session_user) as is_superuser,
         (select rolbypassrls from pg_roles where rolname = session_user) as bypasses_rls,
         (select application_name from pg_stat_activity where pid = pg_backend_pid()) as app_name;
mcp__Supabase__list_projects
```
Expected: `postgres` / `postgres`, superuser false, BYPASSRLS **true**, `app_name` `mgmt-api`, and
four projects (`trading dashboard`, `insurance`, `property dashboard`, `apfp`). Record anything
narrower; report anything wider (superuser, a fifth project, another `app_name`) before working.
Knowing the reach is not permission to use it ([RULINGS.md](RULINGS.md) → single-project scope).

## Model
- **Auth:** Supabase Auth, broker invite + password. RLS keys on `auth.uid()`. The password form opens
  only from an emailed link (`setupFlag` in `js/supabase.js`, for that person and 30 minutes), never for a session alone.
  `linkOpened` checks the link apart from the saved session, asks before it replaces another person's, and refuses a
  demo login's. Sign out removes the saved session first, so it works with no network. The reset form
  gives one reply whether or not the account exists (a repeat within Supabase's per-address wait can still answer differently).
- **Two-step sign-in** (optional, authenticator app): `dispatchKeep` asks for the code before it reads anything, and
  the database is the boundary: `second_step_done()` in a RESTRICTIVE `second_step` policy on every table and the
  `request-files` bucket refuses a session below `aal2` once a factor is confirmed. Staff reads through
  `desk_policies` are covered inside `private.staff_for`. A new table a signed-in person can
  reach needs the same policy (`supabase/proposed/tests/second_step.sql` fails without it). The app asks for a code
  before turning it off. A lost phone: the owner
  removes the factor in the dashboard (Authentication → Users) after checking who is asking. Demo logins are refused in the app only.
  The advisors warn that `second_step_done()` and `lead_invited()` are callable when signed in: intended, the first answers
  only about the caller and the second checks them.
- **Write model:** clients have full CRUD on their own entities and assets; `policies` are
  read-only to clients (broker-written, the system of record). Deleting an asset or entity cascades to
  its policies, so the app refuses while any is on file, and so does the database (`keep_asset_with_policy`).
- **Keys:** the publishable key ships in the browser (RLS is the guard). The `service_role` key is
  the `DB_SERVICE_KEY` GitHub secret, server-side only; `DB_URL` = the project URL. Never ship a
  service-role key. `ANTHROPIC_API_KEY` and the email provider key are Edge Function secrets only.
- **Roles:** `client`, `broker`, `underwriter` in `profiles.role`. Request lifecycle: requested →
  broker_review → underwriting → approved (+ declined); the broker reviews and sends to
  underwriting, the underwriter decides, and the broker may record that answer for them
  (`er_broker_update`; `keep_request_order` allows it only from underwriting).
- **Staff read path in the static app:** `er_broker_select/update` and
  `er_underwriter_select/update` let staff read and move the `enhancement_requests` of their own
  brokerage's clients; a broker also reads those clients' entities and assets
  (`20261225184155_broker_desk_access.sql`). Access goes by brokerage because the
  demo staff logins are published. Staff get no policy on `policies` (it would expose `interests`);
  they read `desk_policies`. Nor on `profiles` (it would expose reminder settings): they read
  `desk_clients`, id and name only.
  `desk_companies` and `desk_underwriters` hold the names and contact details of real people: only the
  brokers of that brokerage read or change them (`20261225184704_underwriter_list.sql`). Anyone can
  change the demo brokerage's list, so no real person goes in it.
  `placements` and `placement_lines` (`20261229014631_placements.sql`): only the brokers of
  the brokerage read or write them, with the second step where it is set up; no client or underwriter reads
  them. A client reads the quotes shown to them through `client_quotes`, which leaves out the underwriter, the note, the
  reason and every line neither shown to them nor bound (a chosen quote since taken back is only `withdrawn`, never why); their one write is `choose_quote`, kept in `quote_choices`, which nobody can change.
  The database stamps the brokerage, the owner and the names; a line that was sent cannot be deleted.
  A broker writes to a client's records only through functions. `save_policy_cover` (it calls `save_policy_record`): `policies.terms`,
  `terms_checked_at`, the start and renewal dates, the premium and its period. `add_client_record`: a new entity, asset or policy.
  `change_policy`: what a policy says about itself, never its loan number or documents. `rename_client`: the client's
  name, not logged. `renew_policy`: the next term of a policy, as a new row that carries the lender over; the term on
  file is not changed. The last four refuse a brokerage marked `demo`. Only `save_coverage_checklist` writes `coverage_checklists`. All check the brokerage, the role and the second step.
  A change to a policy or the checklist is refused over a version not read, and logged in `coverage_log`, which only that
  brokerage's brokers read. A new asset or entity with no policy is not logged. `save_policy_record` and `save_policy_terms`
  can still be called directly, and check only the version of the cover.
  `desk_client_logins` shows a broker the sign-in address of their own brokerage's clients, whether each was invited and
  has signed in; it is empty for a `demo` brokerage and for everyone else.
  `terms` refuses seven digits in a row, so no account or loan number goes in it.
- **Addresses:** the typed address goes to the Census Bureau from our server; its point goes to FEMA and the National
  Weather Service from the browser when it is saved (and to the Weather Service again once the zones are 180 days old).
  No name goes with it. The security page and the help guide say so.
- **Requests and ownership links** (`20261229015340_requests_by_clients_only.sql`): only a client files a request, and a
  request or a link names only that client's own asset, entity or policy.
- **Outreach:** a broker may insert an `outreach_messages` row only for a client of their own brokerage who
  has not opted out of that kind (`private.outreach_allowed`; the kind comes from `outreach_campaigns`, never
  from the page). The client may update only `read_at`. `outreach_decisions` is append-only for everyone.
  The demo broker login is published, so any visitor can write to the demo client: no real person belongs in
  the demo brokerage.
- **Shared access** (`supabase/migrations/20261227201441_shared_access.sql`): a client names people by sign-in
  address in `access_grants`: add and end only, ten open, the client's brokers read it. A named person reads through the
  `shared_*` views alone, never a table, and can change nothing but the opened stamp (`note_shared_open`).
  `private.shares()` decides whose records: the caller's own confirmed address, their second step, and the client's level
  where the client uses two-step sign-in. A column is shared only once its function names it. Never shared:
  `policies.interests`, all but the last four of `number`, `assets.attrs.uw`, requests, messages, profiles. The demo
  client may name only `example.com` addresses. Matching by address rests on public sign-up being off (below).
- **Policy documents** (`policy_documents`, the private `policy-files` bucket): the client reads a document of their own
  policy once it is filed and until it is removed; a broker of their brokerage adds, reads and removes; nobody else,
  people under *Shared access* included, because the pages print the whole policy number and often a loan number. A file goes
  only to the path the database gave that broker, once, and is deleted only after its row is removed. At most 20 files a
  policy. Deleting a policy, asset, entity or account leaves its files stored and unreadable: remove the documents first.
  The demo broker login is published: it reads and downloads, and may not add or remove (`20261229041837_demo_documents.sql`). Made-up documents only.
- **ID cards on a device** (`saved-cards.js`): off until the client turns it on; the copies then open without signing in, for
  anyone who can unlock the device. Sign-out, or another login's records loading, deletes them, and so does a session the server
  ends while the Keep is open. One that runs out while it is closed does not. A cancelled policy's card is never kept.
- **Home inventory** (`supabase/migrations/20261229030209_home_inventory.sql`): `inventory_items`, `inventory_files` and the
  private `inventory-files` bucket are the client's alone: no broker, underwriter or named person reads them, since a
  list of valuables with photos is what a burglar would want. The client prints it or attaches it to a claim. The
  database picks each file's path, an upload needs its row first, and signed upload links are refused: they are
  checked when made, not when used, and would pass the caps. JPEG and PDF, 5 MB, 10 files a thing, 600 a client (40 in
  a demo brokerage, whose login is published). The app removes a home's files once the home is gone. Any it could not
  reach then, and those of a client deleted in the dashboard, stay in the bucket, open to nobody but that client:
  empty that folder there. Until then they count toward that client's file cap.
- **Leads** (`supabase/migrations/20261229015306_leads_inbox.sql`): a real lead is read only by a broker of the one brokerage
  marked `takes_leads`; a check refuses the mark on a `demo` brokerage, so the published login can never read one. It
  reads `sample` leads, which are invented (`example.com`, no phone; no visitor can make one). With no brokerage
  marked, nobody signed in reads a real lead. A broker changes `status` alone; `lead_invited` makes one a client. What a
  lead holds was typed by a stranger: text only, and a link only through `mailLink`/`phoneLink`. To switch it on for a
  private brokerage, the owner runs `update public.brokerages set takes_leads = true where id = …`.
- **Public lead capture:** `anon` holds INSERT-only on `leads` (column, shape and size checks, no SELECT) and
  SELECT-only on `rule_settings`; honeypot field; revisit a CAPTCHA if abused.
- **Vendored client:** `js/vendor/supabase-js.js`, pinned 2.112.4, reproducible through
  `js/vendor/package-lock.json` and `npm ci`. Run the regenerate block in `js/vendor/README.md`
  from the repository root (it enters `js/vendor/` itself). Revisit on any client security advisory
  and at every `/refresh-repo`. No ES module import from a CDN: it cannot carry an integrity hash.

## Privileges and RLS
- **`service_role` holds no table privileges here** (only REFERENCES/TRIGGER/TRUNCATE); `BYPASSRLS` skips policies, not privileges. It works only where a
  migration grants it explicitly: `help_queries` (select, insert, delete), `help_settings`
  (select), `enhancement_notifications` (select, insert), and EXECUTE on `claim_notification`,
  `renewal_reminder_clients`, `claim_renewal_reminders`, `new_leads_waiting`, `claim_new_leads`, `request_broker_emails`,
  `lead_broker_emails` and `add_client`.
  Edge Functions read client tables as the caller (publishable key + their JWT). A new server-only
  table needs its own explicit grant **and** a line in `handler.ts`'s doc comment.
- **Permissive policies OR their `using` and their `with check` independently.** For an UPDATE one
  policy's `using` and another's `with check` can combine, so repeat the role predicate inside each
  `with check` (`20261009210000_er_stage_guard_role_in_with_check.sql`); the duplication is
  load-bearing. RESTRICTIVE policies are not the alternative (they AND, so no staff account could
  update). A probe asserts the **denial**, not that a clause exists.
- **A column a policy cannot express is a column grant.** `with check` sees only the new row.
  - `profiles`: `authenticated` may UPDATE only `reminder_email, reminder_schedule` and the three
    `outreach_*` choices, and holds no
    INSERT, so `role` is not self-assignable and no client can create a `profiles` row.
  - `enhancement_requests`: `authenticated` may UPDATE only `(status, approved_at)` and INSERT only
    `owner, subject, message, policy_id, asset_id, entity_id, context`; the `status` default
    `'requested'` satisfies `er_insert_own`. The write-once trigger on the old stamp columns is belt.
  - `er_broker_update` has no `with check` on `owner`/`subject`/`body`; the column grant is the
    boundary, and it matters again if the grant is ever widened.
- **When narrowing a column, check every statement type that can write it** (INSERT and UPDATE at
  least) and make its default the safe value.
- `help_queries`: `authenticated` holds nothing; no UPDATE at grant or policy level.
- `brokerages`: a person reads their own brokerage's row. `authenticated` may UPDATE only `help_model`, and the policy lets
  only its brokers, never the demo's. `help_settings`, one model for every brokerage, is unused since 2026-12-29.
- `enhancement_notifications`: `anon`/`authenticated` hold nothing, RLS on with zero policies.
- `renewal_reminders`: nobody holds anything, `service_role` included; only its definer function writes.
- `stamp_requested_notified` / `stamp_approved_notified` (SECURITY DEFINER) remain but EXECUTE is
  revoked from `authenticated`; their stamp columns are vestigial. If the 0029 advisor warning on
  `stamp_requested_notified` reappears, it is expected; do not "fix" it (the migration says why).
- The probe in `20261013005250_stamp_requested_notified.sql` ends by resetting the demo row's
  `requested_notified_at` to null, which is now refused: use the documented disable/enable pair,
  or leave the demo row stamped.
- A SECURITY DEFINER function that authorizes on `auth.uid()` cannot be called with a service-role
  client: `auth.uid()` is NULL there and every predicate matches nothing.
- Narrow a `select` when its last consumer disappears.
- After any new table, view or access rule, run `supabase/proposed/tests/who_reaches_what.sql` on a local copy: it tries
  every kind of person against every table, view and stored file, and fails on a table it does not name. A new insert rule also needs its own tries there: only its columns are swept.
- Never take a name or a role from `user_metadata`: any signed-in person can edit their own. `profiles` is the source.
  `notify-renewal` still greets a client by it, in an email only that client gets.
- After any new table, re-run both `.main/SUPABASE_AUDIT.md` (claude.directives) *Supabase Defaults* check queries (in the footer of
  `20261029231313_revoke_unused_table_privileges.sql`).

## Audits on record
- **Secret columns** (claude.directives `.main/SUPABASE_AUDIT.md`): `policies.interests` holds a mortgagee loan
  number (secret); `policies.number` is borderline, treated as secret. Only the owning client reads
  either (anon 42501; broker, underwriter and a profile-less user read 0 rows). Reviewed and not secret: `policies.details` (a VIN), `leads.contact_*` (PII; read as *Leads* above says), `auth.users.encrypted_password` (`anon`/`authenticated` get 42501). `public` holds two views,
  `desk_clients` and `desk_policies`, both `security_invoker`; the definer functions that read `policies` are `private.desk_policy_rows()`, without `interests` and with
  the last four characters of `number`, and `private.desk_policy_terms()` (`terms` and its stamp only), for the client's own broker, and `private.policy_links()` (`id` and `renews` only), for that broker and the people the client names; `help-ask` sends `number`, not `interests`.
  Check 3 (column grant / definer reader) is **not applied, accepted**: only the client reads the
  table, and a column revoke would break `loadTree`'s `select("*")`. A person the client names reads
  `private.shared_policy_rows()`, which leaves both out as staff's does. **Revisit trigger:** any
  SELECT policy on `policies` for someone other than the owning client, or a new credential column;
  either makes check 3 a merge blocker. No "readable by all, tighten later" deferral exists.
- **Supabase defaults:** `20261029231313` revoked TRUNCATE, REFERENCES, TRIGGER and MAINTAIN from
  `anon`/`authenticated` on every data table and in `postgres`'s default privileges.
  `privilege.test.mjs` treats a REVOKE-only `ALTER DEFAULT PRIVILEGES` as benign and fails
  closed on any that grants. Residual:
  `supabase_admin`'s own defaults (it owns no table in `public`; every migration runs as `postgres`).
  `pg_net`, `pg_cron`, `pg_graphql` are not installed; if `pg_net` is ever enabled, record
  `net.http_request_queue`'s PUBLIC grant here with the three rules: never expose `net`,
  `extensions`, `cron` or `vault` through the Data API; never enable `pg_graphql` without re-running
  this audit; never write a function in an exposed schema that reads `net.*`. The 2026-10-29
  revoke was applied through the Supabase connector on the owner's authorization for that
  migration, not the SQL Editor `data.md` → *MCP Configuration* names. The advisor's only
  remaining notes are INFO `rls_enabled_no_policy` on `enhancement_notifications`,
  `help_queries` and `renewal_reminders`, server-only by design.

## Project settings the repo cannot check
These are dashboard configuration, invisible to migrations, `pg_policies`, source scans and CI.
A session asks the owner for the reading and never claims the setting from this file.

| Setting | Required | Who checks, how |
|---|---|---|
| Public sign-up | off | Owner opens `https://bdsegmjcgfmgzuxwiplj.supabase.co/auth/v1/settings?apikey=<publishable key from js/supabase.js>` at each `/refresh-repo`, before any invite and before deploying `help-ask` (its daily cap assumes a bounded account count): `disable_signup: true` and `external.email: true` (also `external.anonymous_users: false`). The toggle is Authentication → Sign In / Up → User Signups → "Allow new users to sign up". Never the Email provider's "Enable email provider" switch: it disables login too. |
| Custom SMTP | on, sender not a personal mailbox | Owner: Authentication → Emails → SMTP Settings, before any real invite. Built-in SMTP refuses non-team addresses ("Email address not authorized"). `auth_logs` can corroborate a send (`/invite` 200), not the toggle. |
| Leaked-password protection | on | `get_advisors` (security) lists no `auth_leaked_password_protection`; only the owner can set it. |
| Auth URL configuration | Site URL and redirect list both hold `https://akyachtsman.github.io/claude.insurance/` | Owner: Authentication → URL Configuration. Invite links open the Site URL; a reset returns to the app only when its address is listed. |
| Auth email templates | the rewritten invite | Owner, dashboard; source `supabase/templates/invite.html`. |

- A row in `auth.users` outside the three `@example.com` demo accounts shows sign-up **was**
  possible; it detects a breach, not the setting. `auth` holds no config table.
  - `request_messages`: `authenticated` may INSERT only the request, body and file columns; a trigger stamps the author
    and role, and nobody may update or delete. Files live in the private `request-files` bucket under the request's id
    (PDF and images, 10 MB), opened through links that expire. The app opens only a path of the shape it writes (`storedPath`)
    and cleans the name it saves under (`savedName`).
    The database refuses any other path, and a file name with a control character, `/` or `\`.
- **Room** (`supabase/migrations/20261229172229_room_limits.sql`): `private.check_room` caps what one signed-in person or
  brokerage adds, lower in a demo brokerage (its logins are published): requests and messages a day, entities, assets,
  ownership links, desk companies and underwriters; the numbers are in that file. Request files: none from a demo login,
  otherwise 50 a request and 100 a day, plain uploads only. A new table that a browser may add rows to needs a cap there.
  Public `leads` have none: one visitor could use it up and block real ones.
- **Realtime** (`supabase_realtime`) carries `enhancement_requests` and `request_messages`; delivery applies the tables' SELECT policies.
- Even with sign-up open, a self-made account sees an empty Keep and never reaches a paid Help desk
  ask, because `help-ask` requires a `profiles` row and no client can create one.

## Invite runbook
A broker adds and invites their own clients on the desk: New client, through the `client-invite` function
([EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md)). By hand only for staff, for a person who already has a login with no profile, or when the desk cannot be used:
1. Create the auth user through the dashboard or the Admin API. Never a hand-written
   `insert into auth.users`: NULL `confirmation_token`, `recovery_token`, `email_change_token_new`
   or `email_change` make GoTrue answer HTTP 500 "Database error querying schema".
2. Create the `profiles` row with the right `role` and their `full_name` (emails use it) as `postgres` (dashboard SQL editor). For a client also their personal
   `entities` row, which `add_client` makes. Nothing else creates the profile; without it the Keep opens, but filing a request and every Help desk question are refused. Set
   `brokerage_id` too, for clients and staff: without it the person sees nothing of a brokerage and no staff member sees them. Never
   place a real client in the demo brokerage: its staff logins are published.
3. Before the first real client: rotate the broker and underwriter passwords out of the repo, or
   move the demo accounts to a separate project ([OPEN.md](OPEN.md)). The demo staff read every
   record in the demo brokerage.

## Shared Supabase account
- A session's Supabase connection is the Management API under the account's OAuth grant to Claude
  (not a personal access token): `postgres`, BYPASSRLS, not superuser, measured on `insurance`
  only. Revoke it in the Supabase ↔ Claude integration, not on the Access Tokens page.
- The grant is account-level: `list_projects` returns `trading dashboard` (`kwugzhyfjevzwgplhtsd`),
  `insurance`, `property dashboard` (`yucnxlimmrgzbqtdizle`), `apfp` (`qnjrwbgxywkdfbfuzwas`).
  Accepted for now (same owner). Before production, split into per-project accounts/orgs. A
  Supabase PAT can be scoped to one project and one capability; copy that shape.

## Working on the database from a session
- `supabase/migrations/` means live and matching `list_migrations`; `supabase/proposed/` holds
  the rest. Destructive commands, data resets, migrations and deploys need the owner's explicit approval.
- Through the Supabase MCP, `DROP POLICY`, `DROP TABLE`, `DELETE` and a top-level `UPDATE` with no
  `WHERE` hang 60s and apply nothing (not Postgres). Write `ALTER POLICY` instead of DROP+CREATE;
  give a probe UPDATE a `WHERE` or wrap it in a CTE. Never route a DROP through a `DO $$ … $$`
  block to get past the classifier.
- When `apply_migration` cannot run a file, apply it with `execute_sql` and write the
  `supabase_migrations.schema_migrations` row by hand (version, name, statements) so versions match
  the filenames.
- After applying SQL typed into a tool call, read the catalog back; do not trust the call.
- `set local role authenticated` + `set local "request.jwt.claims"` enforces RLS and column
  privileges. Check the probe uid's role first (`select id, role from profiles`):
  `22222222-2222-4222-8222-222222222222` is the seeded broker. Without `set local role` you are
  `postgres` and bypass RLS.
- Wrap a write probe in `begin; … rollback;` (honoured), never insert-then-delete.
- Whether a session reaches the project, `supabase.com` and the live site depends on its environment's network
  policy. Measure with one request before relying on a real PostgREST, `/auth/v1` or function call, or ruling one out.

## Demo data
- Demo logins: [TESTING.md](TESTING.md). `auth.users` held exactly three `@example.com` rows until a
  2026-10-15 test invite added one non-demo row.
- The seeded policies hold absolute dates and rot. The live demo keeps exactly one lapsed policy,
  Windstorm (`WS-7781`), to show the lapsed-cover warning (owner, 2026-12-29). When any other current
  term's date passes, move that term a year on, as `supabase/seed/demo_renewal_dates.sql` did, with the
  owner's yes. Never change `status`. `js/keep/fixtures/sample.mjs` is the offline fixture.
