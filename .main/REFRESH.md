# Refresh, CI and settings — claude.insurance

For `cmd refresh repo` (only on the user's own ask: claude.directives `.main/COMMANDS.md`), CI callers,
`.claude/settings.json`, and merging. Stamp: `.claude/directive-sync.json` → `upstream.sha`.

## CI
- `qa.yml` calls `shared-qa.yml@v1` ("qa / Static Checks", "qa / UI Tests (local server)") and
  waits on three project jobs: `project-guards` (asset manifest, undefined-call, Keep back-route
  guards), `database-checks` ([TESTING.md](TESTING.md), "Database checks") and `unit-tests`
  (`node --test` over the `*.test.mjs` files + `html-validate` with
  `npm_config_legacy_peer_deps: 'true'`). It passes `contrast-script:
  .github/scripts/check-contrast.js` (tokens are `styles/tokens.css`, the default),
  `advisory-run: false`, `ui-timeout-minutes: 120` (the fleet floor; raise, never lower).
- `qa-live.yml` calls `shared-qa-live.yml@v1` after GitHub's `pages-build-deployment`
  (branch-source Pages; on an Actions source add the deploy's `name:`, never replace) and by
  dispatch; needs the repository variable `APP_URL`. The `live` job grants `actions: read`.
- `functions-deploy.yml` is the project's own ([EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md)).
- Secrets go by name, never `secrets: inherit`.
- Where a config format forces a literal (`timeout-minutes`), cache the value and put the upstream
  pointer in the comment beside it. A temporary "don't do X" belongs in the upstream template.

## Deliberate divergences (a refresh diffs, never reverts)
| Divergence | Why |
|---|---|
| `LIVE_TARGET` in `app.spec.js` | Skips S2/S3/S9 (and S10) when `APP_URL` is localhost; without it the blocking local UI job fails on every push. |
| `readCredentialFromClaude()` in `app.spec.js` | Local runs work without the secret; reads the credential row in [TESTING.md](TESTING.md). |
| S5–S35 instead of upstream's NAV / CTRL / ENTRY / DISMISS | The project's scenarios cover this app. Revisit NAV only if the app gains multi-level drill-down with an in-app back control. |
| `TEST_AUTH_EMAIL` stays unset | The login ships both fields prefilled; the identifier ladder would overwrite "Username". |
| S2/S3 navigate to `#/keep/login` | `./` is the public site with no gate, so upstream's S2 would go vacuous (or throw with a credential set). |
| `check-contrast.js` adds `accent-hover / bg` and `accent-hover / accent-light` | `.k-ilink` is 14px/700 body text (AA, not AA_LARGE) on those backgrounds (measured 4.26 and 4.03 before); one is the Help desk's broker hand-off. `design.md` → *Accessibility* asks for project pairs. Otherwise verbatim. |
| `renderWitness` on S5 onward | Upstream's rule: every scenario requests `renderWitness` and calls it first. |
| S9 keeps its own auth assertions | It asserts the form was prefilled and reads the password back before overwriting; the generic verifier fills destructively. |
| `qa.yml`'s `unit-tests` job | No upstream equivalent: a deterministic blocking gate needing no browser or backend (#202). |
| `qa.yml`'s `database-checks` job | No upstream equivalent: who may read and change what, on a throwaway Postgres 17 (#355). |
| S31, S32, S34 fail on an unfinished fit check (`{ timeout: 10_000 }`) | Stricter than upstream's DISMISS, which records a budget note: an unfinished fit check has not shown the list fits. |
| `cron-notify.yml` absent | Deliberate. The one scheduled job, `renewal-reminders.yml`, only starts an Edge Function. The kit sends email from the runner, which would put the mailbox password and a database key in GitHub. |

## `refresh_kept` records
- `.github/scripts/check-contrast.js`: the two pairs above.
- `.github/scripts/ui-tests/tests/` and `.github/scripts/ui-tests/playwright.config.js`: the
  kit-helper migration (upstream `tests/lib/auth.js`, `tests/lib/fixtures.js`) is declined pending
  the owner's A/B/C decision ([OPEN.md](OPEN.md)). `tests/lib/fit.js` is taken verbatim (no imports).
  `kit_dir_kept()` binds a directory record to its local tree, so any edit under `tests/` re-asks:
  re-record `local` (`git rev-parse HEAD:.github/scripts/ui-tests/tests`) in the same change.
- A held-back stamp makes stale files classify as `CUSTOM`; record a deferral as `refresh_kept`
  with a revisit trigger and let the stamp advance. Classify by hashing against the template at the
  head it was taken from.
- `"house_style": true`: `styles/components.css` and `components.js` stay verbatim, `tokens.css` is
  compared by token name.

## Scripts directory
- `.github/scripts/package.json` declares `"type": "commonjs"`; an ESM script there is `.mjs`
  (`check-keep-back-routes.mjs`). Run `node --check` on its `.js` files after installing it.
- The repo has no root `package.json`.

## `.claude/settings.json`
- Loaded at session start; a change takes effect in the next session. Under auto mode a classifier
  decides and does not read `permissions.allow`, so the allowlist is not evidence of pre-approval.
- The repo is public, so `permissions.allow` admits no tool that returns outsider-writable content
  (the `search_*` family, file/commit/PR/issue/check/job-log reads). A removed read prompts; never
  re-add an entry to stop a prompt. What stays: the scheduling set, collaborator-only reads
  (branches, tags, releases, labels, collaborators, teams, issue types/fields, `get_me`), and
  `get_trigger` / `read_documentation` in both server-name spellings.
  `mcp__Supabase__deploy_edge_function` is under `ask`.
- A session must not write its own live settings; the classifier blocking that is correct.
  Settings change only through a reviewable diff.

## Merging
- Codex reviews only after `ready_for_review` (never a draft) and then edits its summary comment:
  poll the embedded `codex-review-state:v1` until `status == "completed"` (about 5 minutes), read
  `has_any_findings`, then merge. A Codex comment's existence is not its verdict.
- After a merge, fetch `/reviews` and `/comments` by hand: the subscription ends at merge and a
  late review is not pushed.
- `main protection` requires every review thread resolved; a merge with every other gate green
  but refused is that rule.
- Auto-merge is allowed; pass `squash`. A draft round trip drops auto-merge; re-enable it.
- `allow_auto_merge` is a repo setting nothing checks; re-read it from the API (`/env-chk`).

## Upstream findings
- A finding about a shared file goes to the project `code.DIR` as a direct message, never an issue:
  claude.directives `.main/PROJECT_MESSAGES.md`. Quote upstream files at a named head and re-read
  them before sending.
