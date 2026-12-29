# evals — testing the two places the app calls Claude

Not part of the site. These scripts measure the Help desk (`supabase/functions/help-ask`) and
"Read from a PDF" (`supabase/functions/policy-read`) against made-up clients and made-up
documents. Nothing here uses a real client's records or a real policy.

| Path | What it does |
|---|---|
| `help/personas.mjs`, `help/cases.mjs` | Made-up clients and about 200 questions, each with what a good answer does |
| `help/run.mjs` | Runs the function's own `handle()` with those records and a real Claude client |
| `help/grade.mjs` | Checks each answer by rule, then has a second model judge it against the case's note |
| `help/cases-live.mjs`, `help/live.mjs` | The same idea through the deployed app, as the published demo logins |
| `pdf/make.py` | Writes about 50 made-up insurance documents and the answers each should give |
| `pdf/run.mjs`, `pdf/grade.mjs` | Reads each document through the function's own `handle()` and compares |
| `lib/claude.mjs` | The one Claude client: prices, a ledger of every billed call, and a spend ceiling |
| `ci.mjs`, `request.json` | What `.github/workflows/evals.yml` runs, and the steps it is asked to run |

## Running

The key is read from `INS_EVAL_ANTHROPIC_KEY`. Without one, `--stub` proves the plumbing at no cost:

    cd evals && npm ci
    node help/run.mjs --out /tmp/help --stub && node help/grade.mjs --out /tmp/help --stub
    python3 pdf/make.py /tmp/pdfs && node pdf/run.mjs --dir /tmp/pdfs --out /tmp/pdf --stub

On GitHub the key is the repository secret `RULES_TEST_API_KEY`. Changing `request.json` on a
branch named `claude/evals-…` starts a run. The repository is public, so the run prints no
answers, results or costs: it seals them with `ci-public.pem`, and only the holder of the other
half can open them.

Every run stops at the ceiling its request names, give or take the last call. A run with a real key on another machine needs
`INS_EVAL_LEDGER`, a file it can write what it spends to, and stops at `INS_EVAL_CEILING` dollars.
