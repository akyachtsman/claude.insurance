# claude.insurance

<!-- Read at every start. Keep it under 8 KB; move a growing section into its own
     `.main/` file and route it from the index. -->

## Project Overview
- **Project name:** claude.insurance
- **Live URL:** https://akyachtsman.github.io/claude.insurance/
- **Stack:** Static SPA: plain HTML + vanilla ES modules (no framework), CSS design tokens.
  Supabase (Postgres + RLS + Auth + Edge Functions) for leads, broker-editable rule settings and
  the Keep portal. Hosted on GitHub Pages, branch-source. `js/supabase.js` runs the real
  `@supabase/supabase-js` client (vendored): public path anonymous, the Keep authenticated.
- **Supabase project:** `insurance`, ref `bdsegmjcgfmgzuxwiplj`, URL
  `https://bdsegmjcgfmgzuxwiplj.supabase.co` (us-west-1). Touch no other project
  ([RULINGS.md](RULINGS.md)).
- **Build:** none
- **Branch policy:** Develop on a `claude/<name>` feature branch; PRs target `main`; squash merge.
- **Release gate:** merge to `main` (Pages, and `functions-deploy.yml` when a function's source moves).
- **Visibility:** the repository is **public**, and branch-source Pages also serves every
  committed file (`.main/` included) at the live URL. Nothing private goes in a commit.

## Application Architecture (summary)
Hash-routed SPA (`js/main.js`): a public marketing site + qualification questionnaire
(anonymous), and **the Keep**, an invite-only client portal under `#/keep/…` behind Supabase Auth.
- `index.html` — shell; sets `data-theme="harbor"`; `SHEETS` and `MODULES` lists; loads `js/main.js`.
- `js/views/` — public views. `js/keep/views/` — Keep rendering. `js/keep/logic/` — pure, unit-tested, no DOM.
- `js/rules.js` — needs/gap engine `(profile, settings) → needs[]`; thresholds come from settings, never hard-coded.
- `js/supabase.js` — the only data client; the app always reads/writes real Supabase, no mocked data path ships.
- `supabase/` — `migrations/` (live), `proposed/` (written, not applied), Edge Functions `help-ask`, `notify-enhancement`, `notify-lead`, `notify-renewal` and `policy-read`.
- The Help desk (feature 003, `#/keep/help`) answers questions with the Claude API via `help-ask`.
Full map: [ARCHITECTURE.md](ARCHITECTURE.md).

## Required Commands
| Purpose | Command |
|---|---|
| Validate HTML | `npm_config_legacy_peer_deps=true npx html-validate index.html` |
| Validate workflow YAML | `python3 -c "import yaml, sys; yaml.safe_load(open('.github/workflows/qa.yml'))"` |
| Unit tests | `node --test $(find js supabase/functions -name '*.test.mjs')` |
| Database checks | `supabase/proposed/tests/local/run.sh` |
| Contrast guardrail | `node .github/scripts/check-contrast.js` |
| Asset manifest guard | `node .github/scripts/check-asset-manifest.js` |
| Undefined-call guard | `node .github/scripts/check-undefined-calls.js` |
| Keep back-route classification | `node .github/scripts/check-keep-back-routes.mjs` |

- The html-validate env var is load-bearing on a **cold** npm cache: npm 10 crashes in
  `#loadPeerSet` resolving html-validate's optional peers (vitest ≥ 5.0.5). A warm cache passes
  without it, so a green local run proves nothing; `qa.yml` sets it too.
- After installing or changing anything in `.github/scripts/`, run `node --check` on its `.js`
  files: `.github/scripts/package.json` declares `"type": "commonjs"`, so an ESM file there must be `.mjs`.

## Opus-Start List (owner ruling, 2026-11-16)
This project's own level-2 list (claude.directives `.main/TOKEN_OPTIMIZATION.md` section 3): work
that starts on level 2 here besides `investigate`, `design` and `negotiate`.
- `security`: security audits
- `database`: database access rules

Everything else (refresh PRs, UI moves, docs, config, PR upkeep) starts on level 1.

## Accepted security residuals
Details and revisit triggers in [SECURITY.md](SECURITY.md).
- Anonymous lead capture: `anon` holds INSERT-only on `leads` (shape checks, no SELECT) and
  SELECT-only on `rule_settings`; a honeypot field; revisit a CAPTCHA if abused.
- `policies.interests` (loan number) and `policies.number` are guarded by the row policy alone, no
  column grant (claude.directives `.main/SUPABASE_AUDIT.md`, *Secret Columns* check 3, not applied).
- `supabase_admin`'s own default privileges in `public` still grant both client roles everything
  on tables it creates; `postgres` cannot revoke them; it owns no table in `public`.
- One Supabase account reaches four projects through the session's Management API grant; split
  per project before production.
- `help-ask` CORS stays `Access-Control-Allow-Origin: *` (credentials ride in a header, no cookies).
- The vendored Supabase client does not self-update (`js/vendor/README.md`).
- `qa-live`'s S10 asks real, billable Help desk questions on every Pages deploy.
- The three demo logins are published in [TESTING.md](TESTING.md); rotating them is open
  ([OPEN.md](OPEN.md)).
