# claude.insurance index

<!-- The project's `.main/GLOBAL_INDEX.md`. Read after the shared index. -->

This is a code project: the shared index's "Code work" table applies in full.

## Every start

1. [PROJECT.md](PROJECT.md).
2. [RULINGS.md](RULINGS.md).

## Read before the work

| Work | Read |
| --- | --- |
| Where a feature lives in the code; adding a file, route or view | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Screens, styles, the app bar, menus, icons, the house-style move | [DESIGN.md](DESIGN.md) |
| Writing or reviewing app code: back controls, auth/session state, the data cache, policy status | [CODING.md](CODING.md) |
| Any database access, migrations, RLS, grants, keys, Auth settings, invites, demo data | [SECURITY.md](SECURITY.md) |
| Edge Functions, `functions-deploy.yml`, `notify-enhancement`, `privilege.test.mjs`, reading logs | [EDGE-FUNCTIONS.md](EDGE-FUNCTIONS.md) |
| The Help desk: `help-ask`, the prompt and disclosure, caps, model tier, `help-view.js` | [HELP-DESK.md](HELP-DESK.md) |
| Tests, QA, the UI test kit, the S5–S35 scenarios, mutation testing | [TESTING.md](TESTING.md) |
| `cmd refresh repo`, CI callers, `.claude/directive-sync.json`, `.claude/settings.json`, merging a PR, upstream findings | [REFRESH.md](REFRESH.md) |
| What is unresolved and who decides it | [OPEN.md](OPEN.md) |

## Exceptions

Each departs from a shared rule. Details in [REFRESH.md](REFRESH.md).

- **Palette** (`design.md`, the house palette; owner ruling, 2026-10-29). The project keeps its own
  colours and fonts, Direction C ([RULINGS.md](RULINGS.md)).
- **30px buttons and fields, and 14px field text, with a mouse or trackpad** (`design.md`, targets of 44px,
  inputs of 48px and 16px; owner, 2026-12-27: "Buttons are way too big", and 2026-12-28: "the whole app is
  too loose, too big"). Every screen; a touch screen keeps the shared sizes ([DESIGN.md](DESIGN.md)).
- **Credential in the repo** (claude.directives `.main/GUARDRAILS.md` section 7;
  recorded as a deliberate divergence, with no dated user decision on record). The demo passwords
  are in [TESTING.md](TESTING.md) and `readCredentialFromClaude()` reads them for local runs.
  Rotating them is open ([OPEN.md](OPEN.md)).
- **Project scenarios replace NAV / CTRL / ENTRY / DISMISS** (claude.directives `.main/testing/UI_TESTS.md`; recorded as
  a deliberate divergence, with no dated user decision on record). S5–S35 cover this app.
- **Kit-helper migration deferred** (`/refresh-repo` takes every template; owner decision pending,
  [OPEN.md](OPEN.md)). `.github/scripts/ui-tests/tests/` and `playwright.config.js` are kept.
