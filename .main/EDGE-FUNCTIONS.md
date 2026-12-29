# Edge Functions and deploys — claude.insurance

Seven functions: `help-ask` (the Help desk, [HELP-DESK.md](HELP-DESK.md)), `notify-enhancement`
(enhancement-request emails), `notify-renewal` (renewal reminders), `notify-lead` (a new lead, to the broker), `policy-read`
(reads a policy PDF for a broker), `find-address` (looks up an address with the Census Bureau) and `client-invite` (a broker's new client).
All deploy with `verify_jwt` ON except `notify-renewal`, which deploys with it OFF
and checks its caller itself.

## Deploying
- Deploy only through `.github/workflows/functions-deploy.yml`, which runs
  `supabase functions deploy` from the runner's checkout, so the deployed files are the repo's.
  Do not deploy by retyping source into `mcp__Supabase__deploy_edge_function`: it works from a
  session, but it takes content inline and a hand copy diverges silently. Prefer the path that
  uploads the file; the tool stays behind `ask` in `.claude/settings.json`.
- It deploys a **named matrix** (one row per function), never a bare
  `supabase functions deploy`, which would push every directory under `supabase/functions/`.
- `help-ask` is three modules (`index.ts`, `handler.ts`, `prompt.ts`) and they deploy together.
- Path filter: `supabase/functions/**` for its rows, `supabase/config.toml`, and the workflow itself
  (so a comment-only edit of the workflow redeploys; accepted, it is the safe direction).
- Ordering: a push run skips when a newer run of this workflow (by file name) exists;
  `workflow_dispatch` is exempt; an API failure proceeds.
- Needs the `SUPABASE_ACCESS_TOKEN` repository secret: a PAT scoped to project `insurance`, Edge
  Functions read-write only, **not** Edge Function Secrets, expiry Never. Access cannot be widened
  after creation. The workflow's non-empty check does not prove the token is valid; a revoked token
  fails at the deploy step.
- `supabase/config.toml` pins `verify_jwt` for every function. An absent `[functions.*]`
  block preserves whatever is live, it does not apply the default. Only the CLI reads that file;
  the MCP deploy tool takes `verify_jwt` explicitly.
- Smoke probes (never billable): an `OPTIONS` must return the handler's literal body `ok` (the
  worker booted and resolved every module); an unauthenticated `POST` must return 401 whose body is
  **not** the handler's own `{"error":"unauthorized"}` (else `verify_jwt` is off). The probe body
  must pass the handler's validation, because those two handlers validate before reading
  `Authorization`: `help-ask` `{"question":"ping"}`; `notify-enhancement` an all-zeros `requestId`
  with a valid `event` (matches no row, so it cannot take a claim). Assert no response header.
  `notify-renewal` is the other way round (`refused_by: function`): its 401 must be its own.
- Verify a deploy by `get_edge_function`: version moved, `verify_jwt` as pinned, `entrypoint_path`
  under `/home/runner/work/…`, and each module's sha256 equal to the repo's. Not by the green tick.
- `verify_jwt` is not user authentication: the publishable key is a valid project JWT and passes
  the gateway. It stops keyless traffic and malformed bearers only; the user gate is in each handler.
- A session cannot delete an Edge Function (no MCP delete, no PAT, egress blocked); the owner does
  it in the Dashboard. `desk-ask` was such a retired stub, deleted 2026-10-14; it is cited in
  comments and is **not** an older name for `help-ask`. It was the only local gateway control, so
  gateway behaviour can no longer be re-probed from a session.

## find-address
- `{ address }` → `{ ok, matches: [{ address, state, lat, lng }] }`, at most five. It exists because the Census
  geocoder allows no browser to read it. It reads and stores nothing.
- What crosses to the Census Bureau: the typed address. Logs hold a cause, never an address.
- Any signed-in caller, 15 a minute for each person on one running copy: the demo logins are published. No key and
  no bill is behind it, so the cap only keeps the door from being a public relay.
- FEMA and the National Weather Service answer the browser, so `js/weather.js` asks them itself.

## policy-read
- The Record cover form (`#/desk/cover/:policyId`) sends `{ policyId, keys, pdf }`, the PDF as base64, and gets suggestions
  back: `{ kind, facts, rows }`. It stores neither the file nor the answer; the broker's own Save records it.
- What crosses to Anthropic: the whole file, so whatever is printed in it (names, address, policy number, VIN), and the
  served names of the coverage rows asked about. No database record. The security page and the help guide tell clients so.
  Opus 5.6 keeps inputs and outputs 30 days, then they are deleted; the screens say so, so check it when the model changes.
- Who may, for a policy on file: a caller to whom `desk_policies` shows it, which is a broker of that client's brokerage past the
  second step. The demo broker login is published, so anyone can use it up to the caps.
- Owner, 2026-12-27: made-up policies only for now. A real client's PDF needs a separate yes, and a private broker
  account first. The card says so; when that changes, have it ask to leave out pages with a loan number.
- Order: caller, file checks, policy, coverage names, reserve a `policy_reads` row, count, `countTokens` (free), one billed
  call, no retry. The row is deleted only when nothing was billed; a timeout keeps it. Caps: 10 an hour for one broker,
  40 a day for all, 80,000 tokens a file (about 25 pages).
- `service_role` touches `policy_reads` only. Logs hold a cause and counts, never a file name or its words.
- The answer is constrained by a JSON schema and checked again (`readingFrom`): only rows asked about, no run of seven
  digits in a quote, real dates only, four characters of the policy number (a new policy gets it whole). A PDF is untrusted: the prompt says so, and
  the most a hostile one can do is fill the form wrongly for a broker to check.
- `#/desk/policy/new` sends `{ keys, pdf }` with no `policyId`: a policy not on file yet. Who may: `may_add_clients()`, so not the
  published demo login. The answer adds the kind of policy and its whole number, which that form files; every other read gets the last
  four characters. The asset is chosen first, since its kind and state decide `keys`. The rows are handed to Record
  cover in memory, so one file is one read.

## notify-enhancement
- Every table access goes through the caller's client under RLS ([RULINGS.md](RULINGS.md)). The
  staff member's role comes from their own `profiles` row; on `requested` the client's email comes
  from their own JWT. The client's name comes from `profiles` (staff read it through `desk_clients`), and only a
  client's `requested` is sent. Callers: the Keep's request forms (`requested`, as the client);
  `advanceRequest()` (the new stage) and `sendMessage()` (`message`) in `js/supabase.js`, as staff.
  There is no service-role caller path.
- Who is emailed: `requested` and a change's `approved` go to the broker and the client; every other
  step and `message` go to the client only. The words and the event list are in `emails.ts`, and
  `emails.test.mjs` fails when a stage in `js/keep/logic/requests.js` has none. A `message` email never
  carries the message.
- Addresses at `example.com`, `.net` and `.org` (the demo logins) are never sent to (`demo_address`).
- A client's `requested` emails stop at 5 an hour and 20 a day (`REQUEST_EMAILS` in `emails.ts`); a request past that is
  filed as usual and waits on the desk (`too_many`). The demo client gets 3 and 5, the broker's email carries nothing the demo
  client typed, and a demo request's approval is not emailed.
- Its API keys resolve through `resolveSupabaseKey`, imported from `../help-ask/handler.ts`: new key
  set first, legacy as the fallback ([HELP-DESK.md](HELP-DESK.md)). A missing key fails at boot.
- One service-key use remains, not a table: `auth.admin.getUserById` when staff are the caller
  (`profiles` has no email). `privilege.test.mjs` pins it and fails on any `authAdmin.from(`.
- Dedup: `public.claim_notification(uuid, text)` (SECURITY DEFINER, `search_path` pinned, EXECUTE
  `service_role` only) runs `insert … select … where <status matches> on conflict do nothing
  returning` into `enhancement_notifications`, keyed `(request_id, event)`: one statement, no race. A stage can be claimed only while the
  request is at it. For `message` it stores `message:<id>` of the newest staff message, so each
  message is announced once at most.
- Email goes over SMTP on port 465 (Edge Functions cannot use 25 or 587) from the mailbox in
  `SMTP_USER` / `SMTP_PASS`, to the client and to the brokers of the client's own brokerage, one email each
  (`request_broker_emails`, asked before the claim; ten at most, confirmed addresses only). The demo's go to `BROKER_EMAIL`;
  a private brokerage's never do. With no broker to tell, nothing is claimed (`no_recipient`). Optional: `SMTP_HOST` (default Gmail)
  and `FROM_EMAIL`. A move to a verified domain is a change of these secrets, not of code.
- Order: return before claiming when the mailbox is unset; take the claim before any
  `sendEmail`. A configured-but-erroring provider leaves the claim taken with nothing delivered
  (logged `where: "requested_send"`, `"approved_send"` or `"step_send"`); there is no un-stamp, because one reopens unbounded resends.
- The `row.status` pre-check is for the error message only; the claim is the gate. The vestigial
  `requested_notified_at`/`approved_notified_at` are never selected.
- The `requested` email must not be sent once the request has moved on (`bad_stage` refusal).
- `approved` on a `change` is the underwriter's to announce (`forbidden` for a broker). A settled claim
  or finished proof of insurance also reads `approved`, and gets its own words. A step a kind does not
  have is refused (`bad_kind`).
- A session cannot read whether these secrets are set; with no mailbox the
  function answers 200 `{sent:false, reason:"no_provider_key"}`, so a 200 is not proof of mail.

- The mailbox is in `mail.ts` and the frame of an email in `frame.ts`; `notify-renewal` uses both. The frame is
  plain, with a text version: Gmail put the earlier coloured one in spam.

## notify-lead
- `submitLead` calls it with the publishable key after a lead is saved. The caller is anyone, so the body is never read
  and the answer is always `{ok:true}`; why nothing was sent is in the function's log (`where: "notify_lead"`).
- `new_leads_waiting()` is asked first, then who to tell (`lead_broker_emails()`: the brokers of the brokerage that takes
  leads), then the mailbox, then `claim_new_leads()` takes up to 20 leads for one email to
  each. A claim is never undone. At most 6 emails an hour and 30 a day; past that a lead waits for a later
  visitor's call, and is on the Leads page meanwhile. Samples are never sent.
- The email carries the name, email, phone and cover names, because the broker needs them to call back.

## notify-renewal
- Once a day, `.github/workflows/renewal-reminders.yml` calls it at 8:17 AM Pacific. GitHub can start
  late or drop a run, and turns the schedule off after 60 days with no activity in the repository;
  a failed run emails whoever last changed the schedule. Run it by hand from the Actions tab.
- **Who may call it:** only that workflow file, on `main`, in this repository (by id). GitHub signs a
  token for each run; `index.ts` checks the signature, issuer and audience, and `isOurJob` the rest.
  No secret is stored. Renaming the workflow file means changing `WORKFLOW` in `reminders.ts`.
- **Who is due:** `private.renewals_due()`: a client with reminders on, a policy in force by the same rule
  as `policyKind()`, and the nearest day they chose that has arrived, for three days after it (so a
  missed run is caught up). Days are counted in Pacific time.
- One email per client per run, for everything due. It names the kind of policy, the insurer and the date;
  no policy number, address or amount.
- **Never twice:** `public.claim_renewal_reminders(uuid)` writes one row per policy, renewal date and day
  into `renewal_reminders` before the send, and a claim is never undone. Nothing is claimed until the
  mailbox accepts the login and the address is known. Two refused sends in a row stop the run.
- The workflow's log is public, so the function answers it only `ok` or a reason. The counts are in the
  function's own log (`where: "renewal_run"`); a failure names the client by id, never by address.

## The deploy header and `privilege.test.mjs`
- `notify-enhancement/index.ts`'s deploy header carries the authoritative pre-deploy checks:
  `list_migrations` against the `CONFIRM APPLIED:` line, then catalog queries (a)–(c) (exact: who
  holds and who owns the claim table, RLS on with zero policies, the claim RPC's `prosecdef`,
  `proconfig`, `proacl`) and (d1)/(d2) (definer functions a client role may execute; every
  non-internal definer trigger in `public`). They make the escalation surface small and listed,
  not empty and proven; the header names what is not covered (views without `security_invoker`,
  `ALTER DEFAULT PRIVILEGES`, role membership, rules, dynamic SQL, CASCADE). Expect (d2) to return
  zero rows while no definer trigger function exists.
- The `CONFIRM APPLIED:` line is derived (set equality) from migrations revoking on tables named in
  `.from(...)` **plus** the claim table; a future RPC over a further table must be added by hand.
- `privilege.test.mjs` is a net, not a proof. It parses every statement of every migration and fails
  by name on anything it cannot classify: an unknown statement kind, an unclassifiable GRANT/REVOKE
  target or grantee (grantees are SQL identifiers, exact-matched), `REVOKE GRANT OPTION FOR`, any
  string literal naming `grant`/`revoke` outside a `COMMENT`, a dollar-quoted body containing them,
  `ALTER TABLE … RENAME`, and any function body (located from its `AS` clause) touching a protected
  table other than the claim RPC (identified from the statement header). Pins go through
  `sqlStatements` exactly as the sweep does.
- An RPC defined only in `supabase/proposed/` is allowed only while that file is listed in
  `proposed/README.md` as blocking the deploy. That gate proves source consistency, not that a
  migration is applied.
- The test also gates the header's claims: catalog-shaped relations after `from`/`join` must be
  real, the prosrc query carries its own not-exhaustive note, every known gap is named in the
  NOT-COVERED paragraph (the gap-list array in the test is canonical: a new gap goes there first),
  and the (d2) EXPECT says "zero rows" while no SECURITY DEFINER trigger function exists, or names
  the one that does.
- Reading (a)–(c): a null `proacl` means PUBLIC may execute; a table's owner is not subject to its
  own policies unless FORCE ROW LEVEL SECURITY is set.
- Scanner details: an unqualified table name is refused, not assumed `public`; a function whose
  body cannot be delimited is reported through `requireFunction()`; `WITH GRANT OPTION` and
  `GRANTED BY` are stripped as suffixes. An `insert` whose row value is a grant statement is
  reported on purpose; if a legitimate job-queue table appears, model it, never loosen the check.

## Reading the logs from a session
- `mcp__Supabase__query_logs` takes ClickHouse SQL over one table, `logs`, filtered by `source`;
  the window defaults to and is capped at the last 24 hours (`iso_timestamp_start`/`_end` to narrow).
  `select distinct source from logs` lists sources: `edge_logs`, `function_logs`,
  `function_edge_logs`, `postgres_logs`, `postgrest_logs`, `auth_logs`, `auth_audit_logs`,
  `pgbouncer_logs`, `storage_logs`, `realtime_logs`.
- `function_edge_logs` holds inbound function invocations; `edge_logs` holds PostgREST traffic,
  the browser's (Chrome user agent) and the functions' (`Deno/… SupabaseEdgeRuntime/…`) alike.
  When unsure of the source, drop the filter and select `source`.
- Inbound request rows can be missing (a smoke `POST | 401` absent 15 minutes after the fact). A
  missing row is not a missing request; counts are floors. A 404 is evidence about a response, not
  about whether a function is deployed.
- `function_logs` carries platform `booted`/`shutdown`; a handler's own `console.error` there has
  not yet been observed ([OPEN.md](OPEN.md)). First positive control:
  ```sql
  select cast(timestamp as datetime) as t, event_message
  from logs
  where source = 'function_logs' and event_message like '%"where":"answer"%'
  order by timestamp desc
  ```
  A billed non-answer visible in `edge_logs` (201, no DELETE, fast 200) with no matching line here
  means the channel is the defect.

## client-invite
- `{ name, email, invite }` adds a client: a login (Auth admin API), then `add_client` (their profile and "Me" entity), then the
  invitation when asked for. `{ clientId, email? }` sends the invitation again, to a corrected address when given, only until the
  client has signed in. An address whose emailed link was opened is not changed: shared access trusts a confirmed address.
  Moving a login cancels every link sent before (Supabase Auth since 2.196.0; live ran 2.201.0 on 2026-12-29).
- A login it makes carries `app_metadata.added_by`, the broker's id. Its owner cannot change that field.
  `add_client` makes a client only of a login that its own brokerage's broker added. Anyone else with a login and no profile, such as
  a person who views a relative's records, is made a client by hand ([SECURITY.md](SECURITY.md), *Invite runbook*).
- Who may: a caller to whom `may_add_clients()` says yes. The brokerage whose login is published is refused, or anyone could email
  any address through it. Whose client it is comes from `desk_client_logins`, read as the caller.
- `service_role` reaches the Auth admin API and `add_client` only, no table. Logs hold a cause, never a name or an address.
- A failed email leaves the client on file; their page offers it again. The words of the invitation are the dashboard's template
  (`supabase/templates/invite.html`), and its link needs the app's address in the Auth redirect list.
