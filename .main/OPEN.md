# Open items — claude.insurance

One line each: what is wrong, where, what decides it.

## Owner decisions
- **Published demo credentials:** the client, broker and underwriter passwords are in this public repo ([TESTING.md](TESTING.md)) and the demo staff read every record in the demo brokerage; the "no real data" precondition expired with the 2026-10-15 test invite (4 `auth.users` rows, 1 non-demo). Decides: owner rotates them or moves the demo accounts to a separate project, before the first real client.
- **Kit-helper migration** (`.github/scripts/ui-tests/tests/`, upstream `tests/lib/`): (A) take verbatim and lose `readCredentialFromClaude()`, (B) take and edit one line (CUSTOM from day one), (C) defer (standing). Deferring keeps this repo's `awaitAuthReady` resolving on `response`, not `requestfinished`. Decides: owner, or `TEST_AUTH_READY_REQUEST` being set, whichever first.
- **Route guard is a net** (`check-keep-back-routes.mjs` cannot see a route selected without mentioning `sub`): a table-driven Keep dispatch that both `js/main.js` and `BACK_ELIGIBLE` derive from would make it exact. Decides: owner ruling (rewrites core routing). The next failure of the scan is a redesign, not a patch.
- **Exact Help desk retry wait** (`help_queries`): a billing-line marker column set at the point of no return would let the wait count committed rows only. Decides: owner (migration).
- **Invite email deliverability** (`supabase/templates/invite.html`): a test invite landed in spam; the From is a personal `@gmail.com` and the accept link is on `<ref>.supabase.co`; SPF/DKIM/DMARC results were never read. Decides: owner sets a sending domain with SPF/DKIM/DMARC and a custom Auth domain.
- **Throwaway probe row** in `enhancement_requests`, committed before rollback-wrapped probes were used: needs one owner line (`supabase/migrations/20261013014854_enhancement_requests_insert_column_scope.sql` says which).
- **Redundant `drop policy`** in `supabase/proposed/20261006_profiles_no_client_insert.sql` is unrun (cannot be issued through the MCP; the policy is narrower and dormant). Decides: owner runs it in the SQL editor, or drops the file.
- **Shared Supabase account** reaches four projects ([SECURITY.md](SECURITY.md)). Decides: owner splits per project before production.

## Unverified
- **No live broker or underwriter scenario:** S9 signs in as the client; S41–S44, S49 and S54 drive the staff screens over faked sessions, so the live row policies and request lifecycle are exercised by nobody. Decides: a live scenario with a staff login.
- **Request emails:** the broker email arrived on 2026-12-25, in spam. No email to a client is proven to arrive, because the demo client has no real mailbox. Decides: one request from a client with a real address, and a sender on the owner's own domain.
- **`function_logs` channel:** no handler `console.error` has been observed there. Decides: the first billed non-answer (query in [EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md)); fallback is a column on `help_queries` (migration, owner).
- **Publishable-key path through the `help-ask` gateway** has never been exercised live (egress blocked; the smoke probe sends no `apikey`).
- **`max_tokens: 8192` vs the 60s timeout** is reasoned, not measured. Decides: `where: "provider"` timeouts in the logs; fix is streaming.

## Defects and follow-ups
- **Limits doubled until 2027-01-12:** `help-ask` allows 40 asks an hour for one person and 800 a day in all, `policy-read` 20 PDFs an hour for one broker and 80 a day (the user, 2026-12-29, for wide testing through the live app). Put back 20, 400, 10 and 40, the text in `js/desk/logic/policy-read.js` and the notes in [HELP-DESK.md](HELP-DESK.md) and [EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md) by then, or as soon as the testing ends.
- **A corrected named insured stays in `coverage_log`** (`private.change_policy`) after its policy is deleted, though the log is meant to hold no name (`20261226222340_coverage_values.sql`). Only that brokerage's brokers read it. Fix: log that the field changed, without its values. The same migration should skip a field whose value did not change: a premium's amount and period are sent together, so changing one logs both. Decides: owner (migration).
- **Help desk credit lines bypass the canonical-label modules:** `help-view.js` renders the wire's `name — label: value` (`Me — type: personal`, `type: auto`, `$900000`, `2027-03-12`, `$2400 / yr`) instead of `entity-display.js`/`ASSET_META`/`money`/`shortDay`/`formatPremium`; the entity subtype is never sent. Fix needs a separate client-facing projection beside the model-facing facts (prompt, wire, disclosure and tests change together).
- **Menu panel below the fold:** at chrome scale 56/54 the panel's top is below a 300px viewport, so `max-height` cannot help. Fix: anchor the panel to the viewport (S30 names it in its precondition).
- **WebKit `ResizeObserver loop completed with undelivered notifications.`** on the Relationships map, every load (allowed by S33, S60 and S86).
- **Sprite-reference guard not built:** 87 literal and 33 variable `icon()` call sites; a guard must resolve `ASSET_META`, `entityAvatarIcon()`, `KEEP_NAV` and `content/*.json` icons and fail by name on what it cannot read.
- **Home command box** keeps its own list; moving it onto `House.typeahead` is the follow-up.
- **`help-ask` CORS** could echo one origin; allowed now that a real answer is proven. Change it separately from any gateway flag.
