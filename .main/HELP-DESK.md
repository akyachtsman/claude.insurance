# The Help desk (feature 003) — claude.insurance

`#/keep/help` (`js/keep/views/help-view.js`, `js/keep/logic/help.js`) asks `help-ask`
(`supabase/functions/help-ask/`), which answers with the Claude API from `content/help-guide.json`
and a digest of the caller's own records. Spec: `specs/003-help-desk/`.
- **FR-17:** every failure (not deployed, no key, no `profiles` row, cap, corpus unreachable,
  provider error) renders the same quiet "not available" notice. So a failure never reveals its
  cause in the UI; read the function logs.
- **FR-10:** the AI-generated label `.k-help__ai` is present before an ask, in flight, and on every
  answer; on an answer it names the model (`AI_NOTE` is composed HEAD + model + TAIL, never patched
  with `.replace()`). **FR-8:** the broker channel `.k-help__broker` renders on every answer,
  never gated on the model-controlled `reason`. **FR-11:** credits `.k-help__src` name the corpus
  topic title and the record line.

## Running it
- Secrets (Edge Function): `ANTHROPIC_API_KEY` (set 2026-10-13; spend becomes possible when the key
  is set, so set the Console spend limit in the same sitting), optional `HELP_MODEL`, optional
  `APP_URL` (default the Pages URL; an override serving a branch's corpus is the escape hatch for a
  pre-merge proof).
- A caller needs a `profiles` row before the function reserves or spends anything.
- Prove a deploy by one real ask as a signed-in **client** (the records half is owner-scoped, so a
  broker's answer says "nothing on file"). Use the broker only for tier checks.
- If it shows the notice, read `function_logs`: the `where` field names the stage — `guide`,
  `records`, `reserve`, `provider`, `model`, `settings`, `release`, `answer`, `keys`.
  `keys` is emitted once per isolate at boot, gated on `source !== "keyset"`: a line is a
  deprecation warning (that key still resolves from the legacy variable or from nothing); silence
  means the key set answered.

## What crosses to Anthropic (Anthropic is a sub-processor)
- The question, the corpus, and a digest of exactly these columns (`handler.ts`):
  entities `name, kind`; assets `name, type, value`; policies `line, carrier, number, status,
  effective_date, renewal_date, premium_amount, premium_period, coverages, terms` (coverages capped at 20
  lines per policy, `terms`, the covers a broker recorded, at 60). A recorded cover replaces the typed
  limit; two policies on one line are named with their asset, then their number (`toldApart`), and each
  asset says which entity holds it (`entity_id` is read for this, never sent). A cover's name comes from the served `content/coverage-parameters.json`, or its key if that fails. An earlier
  term of a policy is left out once a later one has begun, and one still to come is named as a later term (`withoutPastTerms`; `id` and `renews` are read for this, never sent). A renewal whose cover the broker has not checked is said to be carried over (`terms_checked_at` is read, never sent). The invite check selects `profiles` `id` only.
- COVER WORDS: up to 8 of the app's own descriptions (`pays` in `coverage-parameters.json`) for the covers
  the question names (`wordsFor`). They explain a word; the prompt forbids applying one to a policy.
- Follow-ups: up to the last 3 questions and answers of the visit (`historyFor`, `cleanHistory`,
  `HISTORY_LIMITS`). They come from the browser, so `prompt.ts` quotes them as data inside the one
  user message, never as assistant turns, and the prompt says they are not a source. Nothing is
  stored. The page sends them only after an answer carrying `followUps: true`, so a deployed
  function without this reads single questions as before.
- No contact details, credentials, document contents or other clients' rows; row ids never cross
  (`prompt.ts`'s `RecordFact` is `{kind, name, label, value}`). Widening a `select` widens the
  disclosure: treat it as a change to this list. Re-check against `ownRecords`'s `facts.push` calls.
- Gated by `handler.test.mjs` (sentinel sweep, "no more, no less") and `schema.test.mjs`
  (`DOCUMENTED`, which models what is SELECTED). Column names come from the tables.
- Records are read owner-scoped from the JWT, as the caller under RLS, never from the request body.
- The prompt: a policy is active only if `status` says so AND cover has started; a future renewal
  date does not by itself mean a policy is active. Reading a fact back (a limit) is allowed; whether
  it is enough is a coverage determination the desk refuses, in everyday words: the phrase itself is ours.
  A policy that is not plainly in force is named as such every time. In an emergency under way: 911 first,
  then the insurer or the broker by phone, and nothing else from outside the sources (the coordinator's
  call for the user, 2026-12-29). Measured by `evals/` ([README](../evals/README.md)).
- Neither channel is sanitise-then-concatenate: the question block carries a per-request nonce
  (`<question-…>`) and every record value is JSON-encoded. `deFence` and a control-character
  flatten are belt.
- CORS stays `*` (credentials in a header, no cookies, `Allow-Credentials` unset). Change CORS and
  any gateway flag in separate deploys.

## Spend caps
- 20 asks per client per hour and 400 across all clients per day, reserved in `help_queries`
  **before** the model call. Released if nothing was billed (including a provider HTTP error); kept
  on a timeout (billing unknown) and on every path past the provider call. A throttle that cannot
  count fails closed. One abuser can take the desk down for everyone (accepted, as the Console limit does).
- `releaseAnd` checks its DELETE result, retries once (idempotent), and logs `where: "release"`.
- The three billed non-answer exits log `where: "answer"` with `stage` `stop_reason`
  (`stopReason`, `outputTokens`, `maxTokens`), `no_text` (`stopReason`, `blockTypes`) or
  `trailer_only` (`rawLength`). A cause, never content: the payload keys are an exact allow-list per
  stage and block **type names** only.
- A kept reservation proves the provider was billed, not that an answer rendered. Latency still
  separates a billed timeout (no status, row kept, ~60s) from everything else.
- `max_tokens: 8192` is a named constant read by the call and the log, against a 60s non-streaming
  timeout (~137 tok/s needed). If `where: "provider"` timeouts appear, streaming is the fix.
- `qa-live`'s S10 runs on four projects: up to 4 asks per clean run (8 on a failing one), each of
  which can bill, so about 5 clean runs exhaust the demo account's 20/hour, and a burst of deploys
  can make an operator's proving ask fail on the cap rather than on anything real. Read the billed count
  off retained `help_queries` rows; `--list` counts instances, not spend.

## Retry wait
- One `retryAfterFor(windowStart, windowMs, cap, scoped)` in `handler.ts` serves both caps (hourly
  filters on the owner). It returns `{ seconds, failed }`; `seconds` is non-null only when derived
  from settled rows (older than a 5s grace).
- The refusal sends exactly one of `retryAfter: <seconds>` (a known wait) or `window: 3600 | 86400`
  (unknown wait). The hourly caller falls back to the window on `failed`; the shared one does not.
- `rateLimitNotice` (`js/keep/logic/help.js`) words a window refusal without a duration ("Please try
  again later in the hour." / "The help desk is at its limit right now. Please try again later.");
  under 90s it says "briefly at its limit". A missing number arrives as `null`; check for it, since
  `Number(null)` is 0.
- `contract.test.mjs` asserts no literal `retryAfter`; `handler.test.mjs` asserts the seconds.
- The exact answer needs a billing-line marker column on `help_queries` ([OPEN.md](OPEN.md)).

## Model tier
- Precedence: the `help_settings` row, then the `HELP_MODEL` secret (break-glass), then
  `claude-opus-5-6`. When row and secret disagree the ignored one is logged (`where: "model"`,
  `ignoredSecret`). The row is read fresh on every ask through the `admin` client (its policies are
  broker-only and a client must still get an answer); never cached.
- Allowed ids, in this order, and nothing else:

  | value | $/1M in | $/1M out |
  |---|---|---|
  | `claude-opus-5-6` (default) | $4 | $20 |
  | `claude-sonnet-5-5` | $2 | $10 |
  | `claude-haiku-5-5` | $0.10 | $0.50 |

  Three copies that cannot import each other: the SQL CHECK on
  `help_settings` (the last migration that touches it wins), `HELP_MODELS` in `handler.ts`, `HELP_MODEL_CHOICES` in
  `js/keep/logic/help-model.js`. `help-model.test.mjs` asserts them identical in order, scoping each
  source to its declaration before stripping comments (the migrations name
  refused and replaced ids in prose) and asserting no comment marker sits inside a string there.
- `resolveModel`: an unknown value falls back to the default and logs `where: "model"`; case and
  surrounding whitespace are forgiven; a date-suffixed id is rejected. An unrecognised stored id is
  shown verbatim. `HELP_MODEL` is not part of `HAS_KEYS` (`contract.test.mjs` checks it against the
  `HAS_KEYS` declaration alone, since `HELP_MODEL` appears elsewhere in `index.ts`).
- The broker control (`helpTierCard()`, `#/keep/security`) paints before its read (nothing selected
  while unread), writes exactly `{ model }`, and reverts a refused write. "Saved" is not "in use":
  the proof is the model named on an answer. To prove the row is read, store a tier that is neither
  the default nor the secret's value. A model cannot report its own tier.
- Switch the secret in the dashboard (Project Settings → Edge Functions → Secrets), no redeploy.

## Supabase keys inside the function
- `resolveSupabaseKey(keySetRaw, legacyRaw, keyName)` in `handler.ts`, called twice from each
  function's `index.ts`. The new key set wins: `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS`
  (plural, a JSON dictionary `{"default":"sb_…"}`); a malformed or absent set falls back to
  `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY`. Supabase gives no fixed day for the legacy
  keys' end (docs: early 2027; its announcement: late 2026, to be confirmed). They are deactivated,
  not deleted, so legacy-first would never hand over.
- The boot log `where: "keys"` carries `{which, source, keySetProblem}` (`absent`: create a key;
  `unreadable`: fix it), never a key value, and is gated on `source !== "keyset"`.
- Read new names off Supabase's docs, never recall; grep full names (the singular is a substring).
- The browser already uses an `sb_publishable_…` key (`js/supabase.js`).
- `contract.test.mjs` reads these `.main/` files and checks the documented signature and the gate.

## View invariants (`help-view.js`)
- `renderKeepHelp` re-checks its generation, that the hash names Help, and `authEpoch()` before mounting.
- The answer cache and in-flight completion are bound to the login epoch and the owner. The
  `onAuthChange` clear empties the busy gate (load-bearing: without it the next person inherits a
  disabled form; S24) and `lastAsk`/`liveView` (belt, data hygiene).
- The busy gate `pendingByOwner` is a `Map` owner → per-ask token; a settling ask deletes only its
  own token. After every release the busy state is recomputed from the gate, on every path.
- Disabled controls are not the gate: a re-enabled form calling `requestSubmit()` must not send.

## Corpus
- The function fetches the corpus from the served Pages copy, so a corpus change is live only after
  the merge deploys. Every topic `route` must resolve to a `dispatchKeep` case.
