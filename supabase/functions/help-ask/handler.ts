// handler.ts — the Help desk request handler, with its collaborators INJECTED.
//
// WHY THIS FILE EXISTS, and it is the sharpest review finding this feature got.
// All of this logic lived in index.ts, which imports `jsr:` and `npm:`
// specifiers Node cannot resolve — so nothing executed it, and the tests that
// claimed to cover it only regex-scraped its source. An independent review
// mutation-tested that suite: SEVEN of eight behaviour-breaking edits left all
// 262 tests green, including
//   · inverting the hourly cap comparison,
//   · raising HOURLY_CAP to 2000,
//   · dropping `.eq("owner", owner)` from the hourly count,
//   · dropping `.eq("owner", owner)` from the ENTITY read — a cross-client read,
//     which is the IDOR this feature's headline security claim is about,
//   · taking `owner` from the request body instead of the JWT.
// A guard nothing can execute is a guard nobody has checked.
//
// So the logic lives here, importing only ./prompt.ts and types, and index.ts
// supplies the real Supabase clients, the real Anthropic client and the real
// guide loader. handler.test.mjs drives this with in-memory fakes — the same
// trick prompt.node.test.mjs already proved for the prompt builder.
//
// `test.md`: "Stub the collaborators, never the subject."
import { buildPrompt, cleanHistory, splitTrailer, recordIndex, clipField, FACT_LIMITS, type CoverWord, type HelpTopic, type RecordFact } from "./prompt.ts";

/** The slice of PostgREST this handler uses. Structural, not the SDK's type, so
 *  a fake satisfies it without pulling in `jsr:`. */
// deno-lint-ignore no-explicit-any
export type Db = any;

export interface Deps {
  /** Service-role client. ⚠️ USE IT FOR `help_queries` AND `help_settings` ONLY.
   *
   *  BOTH are reachable for the same reason and no other: their own migrations
   *  grant `service_role` explicitly. That grant is load-bearing, not tidiness.
   *  ⚠️ This doc said "AND NOTHING ELSE" while naming one table, and the second
   *  arrived in the change that made this sentence false — which is the
   *  comment-overclaims-code defect CLAUDE.md records half a dozen times. Any
   *  third table needs a grant of its own AND a line here.
   *
   *  Measured on this project 2026-10-06:
   *    has_table_privilege('service_role','public.profiles','SELECT') -> FALSE
   *  and the same for entities, assets, policies and enhancement_requests.
   *  `service_role` holds only REFERENCES/TRIGGER/TRUNCATE there, is a member of
   *  no other role, and BYPASSRLS skips POLICIES, not PRIVILEGES. So a
   *  service-role read of a client record returns 42501 — every time, for every
   *  caller. `help_queries` works only because this feature's own migration
   *  grants it explicitly.
   *
   *  An earlier version of this file read every client record through `admin`,
   *  and would have failed on its first query the moment it was deployed, for
   *  everyone, permanently — rendered by FR-17 as the same quiet notice as "not
   *  deployed yet". The comment in that migration asserting Supabase grants
   *  service_role the public schema "by default" was simply false here. */
  admin: Db;
  /** A PostgREST client bound to THIS caller's bearer token, used for every
   *  client-record read. `authenticated` does hold SELECT on those tables, and
   *  RLS scopes each row to `owner = auth.uid()` — so the database enforces the
   *  boundary rather than a hand-written filter, which is strictly stronger than
   *  what it replaces: the IDOR mutation that survived the old suite was a
   *  DELETED `.eq("owner", owner)`, and RLS cannot be deleted from here at all.
   *  The explicit filters stay as defence in depth. */
  userDb: (authz: string) => Db;
  /** Resolves the caller from their Authorization header, and nothing else. */
  userClient: (authz: string) => Promise<{ data: { user?: { id?: string } | null } | null }>;
  /** Anthropic client, or any object with the same `messages.create`. */
  // deno-lint-ignore no-explicit-any
  anthropic: { messages: { create: (args: any) => Promise<any> } };
  /** The help corpus, or null when it cannot be read. */
  loadGuide: () => Promise<HelpTopic[] | null>;
  /** The covers a broker can record, with the app's description of each, or null when
   *  unreadable. Read once an ask. */
  loadCoverNames?: () => Promise<CoverName[] | null>;
  appUrl: string;
  /** The raw `HELP_MODEL` secret, unvalidated. `resolveModel` is what decides
   *  which id reaches the provider — kept raw here so the handler, not the
   *  wiring, owns the fallback and the log that explains it. */
  helpModel?: string | null;
  /** False when any required secret is missing — checked before anything else. */
  hasKeys: boolean;
}

// help-ask — the Help desk endpoint (feature 003).
// A NEW function slug, deliberately not the retired `desk-ask` stub this feature
// was first drafted over. Deploying on top of that stub would have shipped 003
// and removed the dead endpoint in one owner action, which is tempting — but it
// also silently changes what a deployed name means, and this repo has been bitten
// repeatedly by a record that still reads as current. `desk-ask` stayed
// unambiguously retired and its deletion stayed a separate, closable item —
// ✅ CLOSED: the owner deleted `desk-ask` on 2026-10-14, verified from a session.
// "help-ask" also matches what the feature is now called everywhere else.
// DEPLOY WITH `verify_jwt` ON — PINNED in supabase/config.toml, not defaulted.
// ⚠️ This read "WITH THE DEFAULT"; an absent [functions.*] block preserves the
// live value rather than applying the default (measured 2026-10-14, caught by
// the deploy smoke probe). An earlier version of this header
// argued at length for `--no-verify-jwt`, on two claims that were both false and
// both testable from here the whole time. The retired `desk-ask` stub WAS
// deployed with verify_jwt = true, which made it a live control. ⚠️ It was
// DELETED 2026-10-14, so this measurement stands but cannot be re-run against
// it — do not write as though a local control is still available.
// Probed 2026-10-07:
//
//   OPTIONS with browser preflight headers and no Authorization returns the
//   STUB'S OWN body, with x-deno-execution-id set — the preflight REACHES the
//   function, so the flag does not block CORS;
//   POST with no Authorization, and POST with a malformed bearer, are both
//   refused by the gateway with no execution id — the function never runs.
//
// So the flag adds exactly what the old header said it did not: unauthenticated
// traffic stops before it is a billable invocation, rather than being parsed here
// and (with any bearer present) costing an Auth round trip. The handler's own 401
// stays — it is what resolves the caller — but it is no longer the only thing
// between an open endpoint and provider spend.
//
// THE RULE THIS FILE EXISTS TO HOLD: records are read SERVER-SIDE, scoped to the
// caller's own owner id resolved from their JWT. The browser already holds those
// rows under RLS, so accepting them in the request body would be simpler — and
// is the one shape that cannot be made safe, because the body is client
// controlled. Feature 002's review found exactly that as an IDOR; this applies
// the lesson before the bug rather than after.
// Pinned, not floating: the esm.sh incident recorded in CLAUDE.md is about the
// browser, but a server-side dependency that self-updates is the same class of
// surprise. Version VERIFIED against the npm registry on 2026-10-06 (latest
// 0.131.0) rather than recalled — an earlier draft of this line pinned 0.69.0
// from memory, which would have been found at deploy time, not here.
// Per-client hourly cap. The repo is public and CLAUDE.md publishes the demo
// credential, so the JWT gate AUTHENTICATES and does nothing about spend. An
// Anthropic Console workspace limit is the backstop if this has a bug.
export const HOURLY_CAP = 20;
// AGGREGATE cap, and it is not redundant with the per-client one. HOURLY_CAP is
// keyed on `owner`, so it bounds spend per ACCOUNT — and this project publishes
// three demo credentials sharing one password (60 paid calls/hour from published
// secrets alone), while Supabase Auth self-signup, if enabled, makes the number
// of accounts unbounded and the per-client cap with it. A new account holds no
// records, which is a valid state here (FR-12), so the call still proceeds.
// The trade-off, stated rather than hidden: one abuser can exhaust this and take
// the help desk down for every real client. That is the same trade the Anthropic
// Console spend limit makes as the backstop — this one just makes it earlier,
// cheaper, and visible as "unavailable" rather than as a bill.
export const DAILY_TOTAL_CAP = 400;
// Per-policy coverage lines sent to the model. Bounded because `coverages` is
// broker-written jsonb with no length limit and it is re-sent on every question.
const COVERAGES_PER_POLICY = 20;
// Covers the broker recorded (`terms`), per policy: room for every parameter of one asset
// type in content/coverage-parameters.json, which handler.test.mjs checks.
const RECORDED_PER_POLICY = 60;
const QUESTION_MAX = 500;
// ⚠️ ONE SOURCE, because it is read in TWO places now: the provider call and the
// `where: "answer"` log that reports a `max_tokens` cut against it. Two copies of
// a number is how one of them goes stale — and a log claiming a ceiling the call
// does not use would send a reader looking for a cliff that is not there.
//
// 8192, not 2048. Thinking cannot be disabled on this model and counts against
// this budget; a cut is billed, spends one of the caller's 20 hourly slots, and
// shows them the quiet notice. A help-desk answer is a few short paragraphs, so
// the ceiling costs nothing when it is not needed and buys thinking room when it
// is. Filling it inside the 60s non-streaming timeout needs ~137 tok/s sustained
// — see the `max_tokens` note in CLAUDE.md, which the log above now measures.
const MAX_TOKENS = 8192;

// ─── THE MODEL, AND WHY THE SECRET IS AN ALLOW-LIST RATHER THAN A PASS-THROUGH ─
// `HELP_MODEL` lets the owner move between tiers from the Supabase dashboard
// without a redeploy or a PR. Unset means the default below.
//
// It is NOT passed through to the provider verbatim, and that is the whole point
// of this function. An unrecognised id reaches the API as an unknown model, comes
// back 400, and FR-17 renders EVERY failure as the same quiet "not available"
// notice — so a typo in a secret would be indistinguishable from an outage, a
// missing key, or an undeployed function. That is this repo's recurring defect,
// not a hypothetical: the owner gate says in terms that the single notice is why
// one real answer is the only proof the deploy worked.
//
// So an unknown value FALLS BACK to the default and names itself in the log.
// Falling back rather than refusing is deliberate: a mistyped secret should cost
// a log line, not a dead help desk. Case and surrounding space are forgiven
// because they cannot be ambiguous — `rejected` still fires for a real typo.
//
// ⚠️ The model is never read from the request body, for the same reason `owner`
// is not: a client-chosen model is a client deciding how much of the owner's
// money an ask costs, and both caps count ASKS, not dollars.
export const HELP_MODELS = ["claude-opus-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export const DEFAULT_HELP_MODEL: string = HELP_MODELS[0];

/** Resolve the configured model. `rejected` is non-null only when a value was
 *  supplied and is not on the allow-list — i.e. exactly when a human should be
 *  told they typed something that is not taking effect. */
export function resolveModel(raw: string | null | undefined): { model: string; rejected: string | null } {
  const want = (raw ?? "").trim();
  if (!want) return { model: DEFAULT_HELP_MODEL, rejected: null };
  const norm = want.toLowerCase();
  return (HELP_MODELS as readonly string[]).includes(norm)
    ? { model: norm, rejected: null }
    : { model: DEFAULT_HELP_MODEL, rejected: want };
}

// ── THE API KEYS, AND THE DATE THE LEGACY ONES STOP BEING ACCEPTED ──────────
//
// Supabase is replacing the legacy JWT API keys, and the two generations arrive
// as DIFFERENT SHAPES of environment variable:
//
//   new     SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS a JSON dictionary
//           keyed by key name, e.g. {"default":"sb_secret_..."}
//   legacy  SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY   a plain string
//
// Both read off Supabase's own docs on 2026-10-19 — Edge Functions ->
// Environment Variables ("Default secrets") and the migrating-to-new-api-keys
// guide — rather than recalled, because CLAUDE.md said to and because recall
// would have got it wrong twice over: the new names are PLURAL and their values
// are not strings. (A grep for the singular name "confirms" the plural one as a
// substring, so even the check needs care.) That guide also gives the deadline:
// "The legacy `anon` and `service_role` keys keep working until the end of 2026."
//
// ⚠️ WHY THIS IS WORSE THAN AN ORDINARY DEPRECATION. index.ts folds both keys
// into HAS_KEYS, so if the legacy keys stop answering `hasKeys` goes false and
// FR-17 renders that as the SAME quiet "not available" notice as an outage, a
// missing Anthropic key, or an undeployed function. The desk would die on a
// date, with nothing anywhere going red.
//
// ⚠️ THE NEW KEY SET IS PREFERRED AND LEGACY IS THE FALLBACK. The first version
// of this had it the other way round, on the assumption that the legacy
// variables would VANISH at the cutover so legacy-first would hand over
// automatically. Codex (#286, P1) pointed out that this is unverified and
// probably false, and the docs agree: legacy keys are DEACTIVATED, not deleted —
// "You can re-activate them should you need to" (Auth → JWT Signing Keys FAQ) —
// and the API Gateway validates the `apikey` header against the project's key
// list, so a deactivated key is one that is still present and no longer
// accepted. On that reading legacy-first never falls through at all, and the
// whole change would have been inert: exactly the silent death it was written
// to prevent.
//
// What settles the order is that it does not depend on resolving that question:
//   - keyset-first is correct whether the legacy variable vanishes OR persists
//     carrying a rejected value;
//   - legacy-first is correct only in the first case.
// A design that is right under both readings beats one that needs the right
// guess, so the ambiguity is routed around rather than argued.
//
// ⚠️ AND ONE OF THE ORIGINAL ARGUMENTS FOR LEGACY-FIRST WAS SIMPLY MISREAD. It
// cited the migration guide's warning that a key sent on `Authorization: Bearer`
// is parsed as a JWT and rejected, which tells you to set `verify_jwt = false` —
// a flag supabase/config.toml pins to TRUE here. That passage is about INVOKING
// an Edge Function with a new-style key, i.e. the platform's inbound gateway
// check. It says nothing about the outbound PostgREST clients built below, and
// the browser already calls this very function with `apikey: sb_publishable_...`
// and a real user JWT in `Authorization` under `verify_jwt: true`, which works.
//
// ⚠️ THE PUBLISHABLE HALF IS ALREADY PROVEN AGAINST THIS PROJECT, which is why
// preferring it is not a leap: js/supabase.js ships `sb_publishable_...` in the
// browser bundle today and the Keep signs in and reads under RLS with it. The
// SECRET half is NOT proven — no session can invoke the deployed function
// (HTTPS egress to the project is blocked) — so the fallback below is what keeps
// a missing or malformed SUPABASE_SECRET_KEYS from taking the desk down, and the
// boot log in index.ts is how the state is read back after a deploy.

/** The name Supabase gives the first key of each kind in the new key sets. */
export const DEFAULT_API_KEY_NAME = "default";

/** Resolve one Supabase API key, preferring the new key set and falling back to
 *  the legacy variable.
 *
 *  `source` is where the key actually came from. `keySetProblem` says why the
 *  key set was not used — `absent` (unset) or `unreadable` (present but
 *  yielding nothing usable: malformed JSON, not an object, or no usable entry
 *  under `keyName`) — and is null only when the key set answered. The two are
 *  reported separately because index.ts logs on anything other than a clean
 *  `keyset`, and "no secret key has been created yet" needs a different action
 *  from "the dictionary is malformed"; FR-17 would flatten both into one notice.
 *
 *  ⚠️ A BAD KEY SET NEVER TAKES DOWN A WORKING DEPLOYMENT: it falls through to
 *  the legacy value if there is one. An empty `key` is the honest last resort,
 *  not a crash — it makes HAS_KEYS false, which is the guard that stops
 *  createClient throwing at module scope. */
export function resolveSupabaseKey(
  keySetRaw: string | null | undefined,
  legacyRaw: string | null | undefined,
  keyName: string = DEFAULT_API_KEY_NAME,
): {
  key: string;
  source: "keyset" | "legacy" | "none";
  keySetProblem: "absent" | "unreadable" | null;
} {
  const raw = (keySetRaw ?? "").trim();
  const legacy = (legacyRaw ?? "").trim();
  const fallback = (problem: "absent" | "unreadable") =>
    legacy
      ? { key: legacy, source: "legacy" as const, keySetProblem: problem }
      : { key: "", source: "none" as const, keySetProblem: problem };

  if (!raw) return fallback("absent");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback("unreadable");
  }
  // ⚠️ THE Array CHECK IS BELT, AND IT IS LABELLED AS A SURVIVOR BECAUSE IT IS
  // ONE. Measured: deleting it fails nothing. Arrays are objects in JS, but JSON
  // cannot give one a `default` property, so `parsed[keyName]` is undefined and
  // the typeof check below returns the same answer anyway — that check is what
  // holds the line. Kept because it states the intent at the point a future
  // refactor of the value check would need it. The first version of this comment
  // called it load-bearing while describing, in the same sentence, why it is not:
  // the comment-overclaims-code defect this repo records more often than any
  // other, written into the fix for a different one.
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fallback("unreadable");
  }
  const value = (parsed as Record<string, unknown>)[keyName];
  // `typeof`, not truthiness: a non-string (a nested object, a number) would
  // otherwise reach createClient and throw at module scope — the bare-500
  // defect, with no CORS headers and no log line, that HAS_KEYS exists to stop.
  if (typeof value !== "string" || !value.trim()) return fallback("unreadable");
  return { key: value.trim(), source: "keyset", keySetProblem: null };
}

// ── THE STORED TIER, AND WHY IT IS READ ON EVERY ASK ─────────────────────────
//
// `help_settings` is the broker-facing half of the allow-list above: one row,
// `model` constrained by a CHECK to the same three ids, broker-writable from the
// Security page. Read through `admin` because the policies on it are broker-only
// — a client's own session can see nothing there, and a client must still get an
// answer.
//
// ⚠️ NOT CACHED IN THE ISOLATE, deliberately, and this is the one place the
// corpus's `guideCache` is the wrong model to copy. A cached tier would take
// effect whenever the isolate happened to recycle, so a broker who moved the
// switch and then asked a question would get the old tier with nothing saying
// so — a control that appears to work and does not, which is precisely what this
// feature is littered with. One indexed single-row select per ask is the price
// of the switch being honest.
//
// ⚠️ A FAILED READ IS NOT FATAL. It returns `failed` and the caller falls back
// to the `HELP_MODEL` secret and then to the default, because a missing tier has
// a correct answer without it — the same reasoning that keeps `HELP_MODEL` out
// of `HAS_KEYS`. It IS logged, because a silently-not-applied setting is the
// thing a log line should be shouting about.
export async function storedModel(admin: Db): Promise<{ raw: string | null; failed: boolean }> {
  try {
    const { data, error } = await admin.from("help_settings").select("model").maybeSingle();
    if (error) {
      // 42501 here means the explicit grant in the migration was lost or never
      // applied; anything else is a transient. Both are config, not spend.
      console.error(JSON.stringify({ where: "settings", code: error.code ?? null, message: error.message ?? "unknown" }));
      return { raw: null, failed: true };
    }
    // No row is not a failure: the table can legitimately be empty before the
    // migration's seed, and the fallback chain covers it.
    return { raw: typeof data?.model === "string" ? data.model : null, failed: false };
  } catch (e) {
    console.error(JSON.stringify({ where: "settings", message: (e as Error)?.message ?? "unknown" }));
    return { raw: null, failed: true };
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Every failure returns this one shape (FR-17). The page shows a quiet notice
// and the rest of the Keep is unaffected; it never renders a null as an answer.
// THE WIRE CONTRACT, and it is a contract: js/keep/logic/help.js consumes these
// exact keys and these exact reason strings, and contract.test.mjs pins both
// halves together. Each side was separately correct and separately tested in an
// earlier draft while disagreeing about `retryAfter` (seconds vs minutes),
// `usedRecords` (list vs count) and every reason name — which is how nav.js and
// its stamper stayed broken through three correct-looking fixes on PR #251.
//
// Reasons the consumer knows: unavailable · rate_limited · incomplete ·
// records_error · invalid · malformed. Anything else falls through to its
// generic notice, so a new failure gets a NAME here and a line there, together.
const unavailable = (reason: string, extra: Record<string, unknown> = {}) =>
  json({ answer: null, reason, ...extra });

// The help guide has ONE home: content/help-guide.json, which also seeds the
// client's suggestion chips. Bundling a copy here would be faster and would
// drift the first time a screen was renamed, with nothing reporting it — so the
// function fetches the served copy and caches it for the life of the isolate.
// Cost of that choice, stated rather than hidden: if the guide is unreachable
// the feature is unavailable. It does NOT fall back to answering from records
// alone, because "where do I add an entity" would then be answered with no
// knowledge of the screens at all.

/** The client's own rows, read with THE CALLER'S OWN CLIENT — not the service key,
 *  which has no SELECT on any of these tables in this project (measured; see
 *  Deps.admin). This line said "the service key" for the whole life of that bug
 *  and outlived the fix. Filtered by the owner id
 *  resolved from their JWT — never by anything in the request body. Flattened to
 *  label/value pairs so the model receives VALUES, not a coverage summary it is
 *  invited to interpret (plan, Key decision 3, layer 2). */
// ⚠️ COLUMN NAMES COME FROM THE TABLES, NOT FROM THE VIEWS' NESTED SHAPE.
// This shipped selecting `assets.kind` and `policies.policy_number`; neither
// exists (they are `type` and `number` — js/supabase.js renames them on the way
// through, which is where the wrong names came from). PostgREST answers a
// missing column with `{ data: null, error }`, the error was dropped on the
// floor by `?? []`, and the function returned early before it ever read
// policies — so EVERY client's records read as "nothing on file yet", on a
// feature whose premise is answering from their records. schema.test.mjs is now
// a gate on exactly this, and reproduced it before the fix.
//
// Errors are propagated rather than coerced to an empty list. A throw here lands
// in the caller's try/catch and becomes `records_error`, which the client has its
// own notice for — because "your SELECT failed" and "you hold no policies" are
// different answers, and saying the second when the first is true is the invented
// answer FR-12 forbids. The old code stated that rule in a comment one screen
// down while doing the opposite here.
// Reads through the CALLER'S client, not the service-role one — see Deps.admin
// for the measurement that forced this. The `.eq`/`.in` filters are kept as
// defence in depth; RLS is what actually fences the rows.
// ⚠️ EXPLICIT ROW TYPES, and they are not decoration. `read<T>`/`inChunks<T>`
// cannot infer T from the PostgREST builder, so every call defaulted to
// `unknown` and `deno check help-ask/index.ts` reported 31 errors — 26 TS18046
// ("'e' is of type 'unknown'"), 3 TS2345, 2 TS7006 — in THIS file alone, while
// the deployed notify-enhancement checks clean. CI never runs Deno, so nothing
// here caught it and the PR claimed the Deno twin was "in step". If Supabase's
// deploy bundler type-checks, that is owner-gate step 6 failing.
//
// The names are the TABLE's, not the nested shape the views consume — the same
// trap that shipped `assets.kind`/`policies.policy_number` and made every
// client's records read as empty. Verified against supabase/migrations/.
interface EntityRow { id: string; name: string; kind: string }
interface AssetRow { id: string; name: string; type: string; value: number | null; entity_id: string }
export interface CoverName { key: string; name: string; pays?: string;value?: string; labels?: string[]; sharedLabels?: string[]; policy?: string; policyLabels?: string[]; ownOnlyDenies?: boolean; detail?: boolean; items?: boolean }
interface PolicyRow {
  id: string;
  renews: string | null;
  line: string;
  carrier: string | null;
  number: string | null;
  status: string | null;
  effective_date: string | null;
  renewal_date: string | null;
  premium_amount: number | null;
  premium_period: string | null;
  coverages: unknown;
  terms: Record<string, { has?: boolean; value?: string }> | null;
  terms_checked_at: string | null;
  asset_id: string;
}

// "Personal liability (Coverage E), per occurrence" → "personal liability". The same as
// `normal` in js/keep/logic/coverage-details.js, which a deployed function cannot import;
// handler.test.mjs holds the two together.
export function coverWords(text: unknown): string {
  let s = ` ${String(text ?? "").slice(0, 200).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")} `
    .replace(/ coverage [a-f] /g, " ").trim();
  for (let was = ""; was !== s;) {
    was = s;
    s = s.replace(/ (?:(?:per|each) (?:person|accident|occurrence|claim)|coverage|cover|endorsement|insurance|limit)$/, "");
  }
  return s;
}
// Which separate policy this is, or "" for the home's or the car's own: the same answer
// as `separateKinds` in the browser, held to it by handler.test.mjs too.
const BUSINESS_KINDS: [RegExp, string][] = [
  [/earthquake/i, "earthquake"], [/flood/i, "flood"], [/wind|\bhail\b/i, "windstorm"], [/worker|comp\b/i, "workers"],
  [/umbrella|excess liab/i, "umbrella"], [/cyber|data breach/i, "cyber"], [/employment prac|\bepli?\b/i, "employment"],
  [/director|\bd&o\b|management liab/i, "directors"], [/errors|omission|\be&o\b|professional|malpractice/i, "professional"],
  [/liquor/i, "liquor"], [/crime|fidelity|dishonesty/i, "crime"], [/pollution|environmental/i, "pollution"],
  [/builder'?s'? risk|course of construction|installation/i, "construction"], [/\bauto\b|vehicle|truck/i, "auto"],
  [/inland marine|\btools\b|^(?!.*equipment breakdown).*equipment/i, "equipment"],
];
export function separateKind(line: string, carrier: string | null, list = "home"): string {
  if (list === "business") return BUSINESS_KINDS.find(([words]) => words.test(line ?? ""))?.[1] ?? "";
  if (list === "fleet" && /\bcargo\b/i.test(line) && !/\bauto\b/i.test(line)) return "cargo";
  if (/difference in conditions|wrap-?\s?around/i.test(line)) return "";
  if (/earthquake/i.test(line)) return "earthquake";
  if (/\bfair plan\b/i.test(`${carrier ?? ""} ${line}`)) return "";
  if (/flood/i.test(line)) return "flood";
  if (/wind|hail/i.test(line)) return "windstorm";
  if (/errors|omission|\be&o\b|professional liab|worker|comp\b/i.test(line)) return "";
  return /umbrella/i.test(line) ? "umbrella" : "";
}
const labelsOf = (n: CoverName) => [...(n.labels ?? []), ...(n.sharedLabels ?? [])].map(coverWords);

// What the broker recorded on one policy, and for a typed label it replaces, the covers
// that label still speaks for: a combined limit goes on for the half with no answer. On
// a separate flood policy "Building" is its flood limit, and "Contents" is another.
const CONTENTS = ["contents", "personal property", "business personal property"];
// The day in the last of the clients' time zones to reach it, as in private.renewals_due():
// in UTC the next day, and with it the next term, would begin in the afternoon.
export const todayInUS = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles" }).format(now);

// Each renewal is a row of its own that names the term before it. Which one is the policy's
// own today is the app's rule, step for step (js/keep/logic/terms.js, `foldTerms` and
// `currentOf`). The ones that began before it go, since their dates and limits would pass for
// today's; one still to come, or called off, is named as a later term.
const RAN_OUT = ["expired", "lapsed", "non-renewed", "nonrenewed", "non renewed"];
const STOPPED = ["cancelled", "canceled", "void", "voided", "terminated", "rescinded"];
export function withoutPastTerms<T extends Pick<PolicyRow, "id" | "renews" | "line" | "status" | "effective_date" | "renewal_date">>(rows: T[], today: string): (T & { name: string; policy: string })[] {
  const byId = new Map(rows.map((r) => [r.id, r] as const)), followed = new Set(rows.map((r) => r.renews));
  const before = (r: T) => (r.renews ? byId.get(r.renews) : undefined);
  const firstOf = (r: T) => lineOf(r).at(-1)!.id;
  const from = (r: T) => r.effective_date ?? "";
  const status = (r: T) => (r.status ?? "").trim().toLowerCase();
  const stopped = (r: T) => STOPPED.includes(status(r)), ended = (r: T) => stopped(r) || RAN_OUT.includes(status(r));
  const runs = (r: T) => status(r) === "active" && (r.renewal_date == null || r.renewal_date > today);
  // The last term of each policy, picked as foldTerms in js/keep/logic/terms.js does.
  const lineOf = (r: T) => { const line = [r]; for (let b = before(r); b; b = before(b)) line.push(b); return line; };
  const newest = (line: T[], is: (r: T) => boolean) => line.filter(is).map(from).sort().at(-1) ?? "";
  const ranOut = (r: T) => ended(r) && !stopped(r) && from(r) <= today;
  const rank = (r: T) => [ended(r) ? "0" : "1", newest(lineOf(r), (t) => !ended(t)), newest(lineOf(r), ranOut), from(r), stopped(r) ? "0" : "1", r.id];
  const above = (a: T, b: T) => { const x = rank(a), y = rank(b), i = x.findIndex((v, n) => v !== y[n]); return i >= 0 && x[i] > y[i]; };
  const last = new Map<string, T>(), own = new Map<string, T>();
  for (const r of rows.filter((r) => !followed.has(r.id))) {
    const had = last.get(firstOf(r));
    if (!had || above(r, had)) last.set(firstOf(r), r);
  }
  for (const [id, end] of last) {
    const begun = lineOf(end).filter((r) => from(r) <= today);
    // Not renewed, with nothing after it and days left on the term before: never taken up.
    const declined = (r: T, b?: T) => /^non[- ]?renewed$/.test(status(r)) && r === end && !!b?.renewal_date && runs(b);
    const standing = begun.find((r, i) => status(r) === "active" || (RAN_OUT.includes(status(r)) && !declined(r, begun[i + 1])));
    const now = standing && runs(standing) ? standing : begun[0];
    if (now) own.set(id, now);
  }
  return rows.flatMap((r) => {
    const now = own.get(firstOf(r));
    if (now && now !== r && from(r) <= from(now)) return [];
    return [{ ...r, policy: firstOf(r), name: r === now || !before(r) ? r.line : `${r.line}, later term from ${r.effective_date ?? "a date not on file"}` }];
  });
}

// ── Names ────────────────────────────────────────────────────────────────────
// A fact carries only the name of the record it is about, so a limit or a holder under a
// name two records share belongs to neither. Every record therefore goes out under a name of
// its own. `build` makes a name with a tag in it, cut so that the tag is never what the
// prompt's own limit cuts off. Names that come out alike get the first of `tags` that parts
// them, or are counted, in the order of their ids so that a follow-up counts the same way.
const NAME_MAX = FACT_LIMITS.field;
// As they are sent: cut and cleaned by clipField.
const alike = (name: string) => clipField(name).replace(/\s+/g, " ").trim().toLowerCase();
const short = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
export function ownNames<T extends { id?: string }>(rows: T[], build: (row: T, tag: string) => string, tags: ((row: T) => string)[] = []): string[] {
  const names = rows.map((r) => build(r, ""));
  const shared = () => {
    const groups = new Map<string, number[]>();
    names.forEach((n, i) => { const at = groups.get(alike(n)); if (at) at.push(i); else groups.set(alike(n), [i]); });
    return [...groups.values()].filter((at) => at.length > 1);
  };
  for (const at of shared()) {
    const best = tags.map((tag) => at.map((i) => build(rows[i], tag(rows[i])))).find((all) => new Set(all.map(alike)).size === at.length);
    if (best) at.forEach((i, n) => { names[i] = best[n]; });
  }
  // Each counted name is checked against every name already settled, so none is given twice.
  const left = shared(), counting = new Set(left.flat());
  const taken = new Set(names.filter((_, i) => !counting.has(i)).map(alike));
  for (const at of left) {
    at.sort((i, j) => String(rows[i].id ?? "").localeCompare(String(rows[j].id ?? "")) || i - j);
    at.forEach((i, n) => {
      const count = `, ${n + 1} of ${at.length} with this name`;
      names[i] = build(rows[i], count);
      for (let more = 2; taken.has(alike(names[i])); more++) names[i] = build(rows[i], `${count} (${more})`);
      taken.add(alike(names[i]));
    });
  }
  return names;
}
const cut = (name: string, tag: string) => tag ? `${short(name, NAME_MAX - tag.length)}${tag}` : name;

// Two policies on the same line ("Personal auto" on each of two cars) are named with what they
// are on, then with their number. `assetName` holds names of their own. "later term from …"
// always comes last, and whole.
export function toldApart<T extends Pick<PolicyRow, "line" | "number" | "asset_id"> & { id?: string; name: string; policy: string }>(policies: T[], assetName: Map<string, string>): T[] {
  const later = (p: T) => p.name.slice(p.line.length), same = (p: T) => JSON.stringify([p.policy, alike(p.line)]);
  const assetsOf = new Map<string, Set<string>>();
  for (const p of policies) assetsOf.set(alike(p.line), (assetsOf.get(alike(p.line)) ?? new Set<string>()).add(p.asset_id));
  const room = NAME_MAX - Math.max(0, ...policies.map((p) => later(p).length));
  // One policy and its later term share a name up to "later term", whatever number the new
  // term was given: today's term names both.
  const each = [...new Map([...policies].sort((p, q) => later(q).length - later(p).length).map((p) => [same(p), p] as const)).values()];
  const bases = ownNames(each, (p, tag) => {
    if (assetsOf.get(alike(p.line))!.size < 2) return `${short(p.line, room - tag.length)}${tag}`;
    const line = short(p.line, Math.max(40, room - tag.length - 16));
    return `${line} on ${short(assetName.get(p.asset_id) ?? "an asset", room - tag.length - line.length - 4)}${tag}`;
  }, [(p) => ` (${(p.number ?? "no number").slice(0, 30)})`]);
  const baseOf = new Map(each.map((p, i) => [same(p), bases[i]] as const));
  const names = ownNames(policies, (p, tag) => cut(baseOf.get(same(p))!, `${tag}${later(p)}`));
  return policies.map((p, i) => ({ ...p, name: names[i] }));
}

// The app's own description of each cover the question names, best match first, then those
// the question before it named ("and what does that mean?"). Picked from the served list by
// the words typed, so nothing a client writes becomes part of one. A question names a cover
// when it has every word of one of its names ("UM", "no fault", "deductible"), or two telling
// words that are at least half of one ("employee theft" for "Theft by employees"). So "my home
// policy" is not "Home business". A question can still bring one it did not mean, which costs a
// line: the prompt has the desk use a description only to explain a word it was asked about.
const WORDS_MAX = 8;
const COMMON = ["and", "the", "for", "your", "you", "own", "with", "not", "other", "cover", "coverage", "insurance", "policy", "limit",
  "what", "when", "where", "which", "who", "why", "how", "does", "did", "are", "was", "has", "have", "can", "will", "any"];
// Labels that name a line of a schedule and are everyday words in a question.
const EVERYDAY = ["total", "property", "item", "money", "income", "sign", ...COMMON];
const telling = (w: string) => w.length > 2 && !COMMON.includes(w);
// Told in the singular. "Workman's comp" and "work comp" are the workers' kind; "comp" with no
// worker near it is the car's.
const wordsIn = (v: string) => {
  const workers = /\bwork(?:er|m[ae]n)|\bwork\W+comp/i.test(v);
  return [...new Set(v.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) =>
    w === "comp" ? (workers ? "compensation" : "comprehensive")
      : workers && /^work(?:ers?|m[ae]ns?)?$/.test(w) ? "worker"
      : w.length < 4 || COMMON.includes(w) ? w : w.replace(/ies$/, "y").replace(/([^s])s$/, "$1")))];
};
// "Slow leaks are usually left out" is a word on what is covered, which is the broker's to
// give, so only the sentences that say what the word means are sent.
const RULE = /\b(?:usual|usually|often|typically|normally|generally|most policies|sometimes|rarely)\b/i;
const meaning = (pays: string) => pays.split(/(?<=[.!?])\s+/).filter((s) => !RULE.test(s)).join(" ");
export function wordsFor(question: string, names: CoverName[], before = ""): CoverWord[] {
  const seen = new Set<string>();
  const named = (text: string) => {
    const asked = new Set(wordsIn(text));
    const share = (label: string) => {
      const all = wordsIn(coverWords(label)), main = all.filter(telling), hits = main.filter((w) => asked.has(w)).length;
      return all.some((w) => !EVERYDAY.includes(w)) && all.every((w) => asked.has(w)) ? 1 : hits > 1 ? hits / main.length : 0;
    };
    // "My auto deductible" brings the car's row before the home's.
    const about = (n: CoverName) => Number([n.key.split(".")[0], ...(n.key.startsWith("auto.") ? ["car"] : n.key.startsWith("home.") ? ["house", "condo"] : [])].some((w) => asked.has(w)));
    return names.filter((n) => n.pays && meaning(n.pays))
      .map((n) => ({ n, match: Math.max(...[n.name, ...(n.labels ?? [])].map(share)) }))
      .filter(({ match }) => match >= 0.5)
      .sort((a, b) => b.match - a.match || about(b.n) - about(a.n));
  };
  return [...named(question), ...named(before)]
    .filter(({ n }) => {
      const said = `${n.name}|${n.pays}`;
      return seen.has(said) ? false : Boolean(seen.add(said));
    })
    .slice(0, WORDS_MAX)
    .map(({ n }) => ({ name: n.name, of: n.key.split(".")[0], pays: meaning(n.pays!) }));
}

const dollars = (n: number) =>
  `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;

export function recordedOn({ line, carrier, terms, coverages }: PolicyRow, names: CoverName[]) {
  const saved = Object.keys(terms ?? {}).filter((k) => terms![k] && typeof terms![k].has === "boolean");
  const known = names.filter((n) => saved.includes(n.key));
  // Only an answer that is sent may take a typed limit's place.
  const all: CoverName[] = [...known, ...saved.filter((k) => !known.some((n) => n.key === k))
    .map((key) => ({ key, name: key.split(".").pop()!.replace(/_/g, " ") }))].slice(0, RECORDED_PER_POLICY);
  const keys = all.map((n) => n.key);
  const type = (keys[0] ?? "").split(".")[0];
  // Without an amount, or with only a deductible, the typed limit still holds.
  const replaces = (n: CoverName) => keys.includes(n.key) && (!terms![n.key].has || Boolean(terms![n.key].value && n.value !== "deductible"));
  const kind = separateKind(line, carrier, type);
  const speaksFor = new Map<string, { gone: boolean; rest: string[] }>();
  const add = (label: string, n: CoverName) => {
    const at = speaksFor.get(label) ?? { gone: false, rest: [] };
    speaksFor.set(label, replaces(n) ? { ...at, gone: true } : { ...at, rest: [...at.rest, n.name] });
  };
  const typedLabels = (Array.isArray(coverages) ? coverages : []).map((c) => coverWords(c?.label));
  for (const n of names.filter((n) => n.key.startsWith(`${type}.`))) {
    if (!kind) {
      // "Windstorm on a separate policy" says nothing of the wind cover in the home's own.
      if (!n.ownOnlyDenies) new Set(labelsOf(n)).forEach((l) => add(l, n));
    } else if (n.policy === kind) {
      const labels = (n.policyLabels ?? []).map(coverWords), first = labels.find((l) => typedLabels.includes(l)) ?? "";
      labels.filter((l) => n.detail || !terms![n.key]?.has || CONTENTS.includes(l) === CONTENTS.includes(first)).forEach((l) => add(l, n));
    }
  }
  // "No items are listed" takes away the ones typed by name ("Diamond ring: $22,000").
  const ofType = names.filter((n) => n.key.startsWith(`${type}.`));
  if (!kind && ofType.some((n) => n.items && terms![n.key]?.has === false)) {
    const labelled = new Set(ofType.flatMap(labelsOf));
    const items = (Array.isArray(coverages) ? coverages : []).filter((c) => !labelled.has(coverWords(c?.label)));
    const priced = (c: { limit?: unknown }) => /\$|\d,\d|\d\s?[km]\b/i.test(String(c?.limit ?? "")) && !/%/.test(String(c?.limit));
    if (items.some(priced)) items.forEach((c) => speaksFor.set(coverWords(c?.label), { gone: true, rest: [] }));
  }
  // The names a typed limit is sent under: its own, or what is left of it.
  const typed = (label: unknown) => {
    const at = speaksFor.get(coverWords(label));
    return at?.gone ? at.rest : [String(label)];
  };
  const facts = all.map((n) => {
    const { has, value } = terms![n.key];
    const amount = value && n.value === "deductible" && !/deductible/i.test(value) ? `${value} deductible` : value;
    return { label: `${n.name}, recorded by the broker`, value: !has ? "not on this policy" : amount || "included" };
  });
  return { facts, typed };
}

async function ownRecords(db: Db, owner: string, loadCoverNames: Deps["loadCoverNames"]): Promise<RecordFact[]> {
  const facts: RecordFact[] = [], covers: RecordFact[] = [], holders: RecordFact[] = [];
  const read = <T>(res: { data: T[] | null; error: { message: string } | null }, what: string): T[] => {
    if (res.error) throw new Error(`${what}: ${res.error.message}`);
    return res.data ?? [];
  };

  // ⚠️ CHUNKED, because PostgREST puts an `.in()` list in the query STRING — a
  // uuid costs ~37 chars there, so a long list eventually exceeds what the edge
  // will accept and the read fails PERMANENTLY for that client: self-inflicted by
  // owning enough assets, unreachable by any retry, and reachable deliberately by
  // anyone holding an account, the shared demo among them.
  //
  // ⚠️ THE THRESHOLD HERE WAS WRONG AND IS NOW MEASURED. It said "crossed 16KB at
  // roughly 410 ids and Cloudflare answered 520" — that was Supabase's documented
  // Cloudflare limit quoted as though it had been observed. Measured against this
  // project's live REST endpoint on 2026-10-07 (anon key, so 401 = the URL was
  // ACCEPTED and auth rejected it, 400 = the URL itself was refused):
  //     n=200  7,480 B -> 401      n=600  22,280 B -> 401
  //     n=410 15,250 B -> 401      n=640  23,760 B -> 401
  //     n=520 19,320 B -> 401      n=700  25,980 B -> 400  <- first refusal
  // So the real cliff is between 640 and 700 ids (~24-26KB) with a 400, not 410
  // ids at 16KB with a 520. Review round 5 measured the same thing authenticated.
  // The defect is real; only the numbers were borrowed. 200 ids is ~7.5KB, which
  // leaves roughly 3x margin.
  //
  // The filter is NOT dropped, though RLS makes it redundant today (`assets` has
  // no `owner` column; its policy is `exists (select 1 from entities e where
  // e.id = assets.entity_id and e.owner = auth.uid())`, exactly the set `ids`
  // describes). Two reasons to keep it: the header above commits to these filters
  // as defence in depth, so an `assets` table that later gains its own `owner`
  // column or loses a policy still has a fence here; and handler.test.mjs proves
  // cross-client isolation against a fake with no RLS, so removing the filter
  // would mean weakening the test that guards the property. Chunking fixes the
  // defect without touching either.
  //
  // 200 ids ≈ 7.5KB against a measured ~24.5-25.5KB cliff, so roughly 3x margin
  // (this line said "half the limit", which was arithmetic against the retracted
  // 16KB figure). A second round-trip only starts past 200 ids — well beyond any
  // real client.
  const CHUNK = 200;
  const inChunks = async <T>(
    values: string[],
    query: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
    what: string,
  ): Promise<T[]> => {
    const out: T[] = [];
    for (let i = 0; i < values.length; i += CHUNK) {
      out.push(...read(await query(values.slice(i, i + CHUNK)), what));
    }
    return out;
  };

  const entities = read<EntityRow>(
    await db.from("entities").select("id, name, kind").eq("owner", owner), "entities");
  const entityNames = ownNames(entities, (e, tag) => cut(e.name, tag), [(e) => ` (${String(e.kind).slice(0, 40)})`]);
  const entityName = new Map(entities.map((e, i) => [e.id, entityNames[i]] as const));
  for (const e of entities) {
    facts.push({ kind: "entity", name: entityName.get(e.id)!, label: "type", value: String(e.kind) });
  }
  const ids = entities.map((e) => e.id);
  if (!ids.length) return facts;

  const assets = await inChunks<AssetRow>(ids, (chunk) =>
    db.from("assets").select("id, name, type, value, entity_id").in("entity_id", chunk), "assets");
  const assetNames = ownNames(assets, (a, tag) => cut(a.name, tag), [(a) => ` held by ${(entityName.get(a.entity_id) ?? "nobody on file").slice(0, 50)}`]);
  const assetName = new Map(assets.map((a, i) => [a.id, assetNames[i]] as const));
  for (const a of assets) {
    const name = assetName.get(a.id)!;
    facts.push({ kind: "asset", name, label: "type", value: String(a.type) });
    const holder = entityName.get(a.entity_id);
    // Sent last of all: the prompt has a total bound, and who holds an asset must not push
    // out a policy's dates or limits.
    if (holder) holders.push({ kind: "asset", name, label: "held by", value: holder });
    if (a.value != null) facts.push({ kind: "asset", name, label: "value on file", value: dollars(a.value) });
  }
  const assetIds = assets.map((a) => a.id);
  if (!assetIds.length) return [...facts, ...holders];

  const policies = toldApart(withoutPastTerms(await inChunks<PolicyRow>(assetIds, (chunk) => db.from("policies")
    .select("id, renews, line, carrier, number, status, effective_date, renewal_date, premium_amount, premium_period, coverages, terms, terms_checked_at, asset_id")
    .in("asset_id", chunk), "policies"), todayInUS()), assetName);
  // Without the names the facts are still right, named by their keys.
  let names: CoverName[] = [];
  if (loadCoverNames && policies.some((p) => Object.keys(p.terms ?? {}).length)) {
    names = await loadCoverNames() ?? [];
  }
  for (const p of policies) {
    const on = assetName.get(p.asset_id) ?? "an asset";
    // "on asset", NOT "covers". That label is the verb the whole fact/advice
    // boundary turns on: rendered as `policy "Flood" "covers": "Harbor House"`,
    // the grounding reads as a record that ANSWERS a coverage question, so
    // "covers Harbor House, not the Tesla" looks like a fact to state rather than
    // a determination to refuse — and the spec's own refused example is "does my
    // flood policy cover the Tesla?". prompt.ts even uses "covers: the garage" as
    // its example of a FORGED coverage determination. The client sees this string
    // too, under "Based on". The relation is attachment; say attachment.
    facts.push({ kind: "policy", name: p.name, label: "on asset", value: String(on) });
    if (p.carrier) facts.push({ kind: "policy", name: p.name, label: "carrier", value: p.carrier });
    // Selected since the first draft and never surfaced, so "what is my policy
    // number?" answered "your records don't say" while CLAUDE.md's Anthropic
    // data-scope paragraph listed it as disclosed. Reading a number back is the
    // plainest FR-8 fact there is, so the fix is to surface it, not to stop
    // selecting it — and the documented scope is now accurate either way.
    if (p.number) facts.push({ kind: "policy", name: p.name, label: "policy number", value: String(p.number) });
    // ⚠️ STATUS AND EFFECTIVE DATE — ADDED 2026-10-09, and they are a
    // CORRECTNESS fix, not an enrichment. The prompt tells the model to work out
    // `"still active"` from today's date, and the only date it had was
    // `renewal_date`. So a policy that is CANCELLED, or one whose cover has not
    // STARTED yet, could be read back as active: a future renewal date looks
    // exactly like an active policy renewing later. Answering "is my flood
    // policy still active?" wrongly is the worst class of error this feature can
    // make, because reading a policy state back is precisely what it is for.
    // Found by Codex; both columns existed in `policies` the whole time and
    // neither was selected.
    //
    // Disclosure: `effective_date` is ALREADY rendered to the client on the
    // policy detail page (`policies-view.js` — "Effective"), and `status` is
    // broker-written policy state, not contact data, credentials or document
    // content. So this widens the digest by two low-sensitivity fields the
    // client's own screens already show or could. CLAUDE.md's Anthropic
    // data-scope paragraph is updated in the same change — per its own rule that
    // widening the select is a change to that constraint, not an implementation
    // detail.
    if (p.status) facts.push({ kind: "policy", name: p.name, label: "status", value: String(p.status) });
    facts.push({
      kind: "policy", name: p.name, label: "cover starts",
      value: p.effective_date ? String(p.effective_date) : "no effective date on file",
    });
    // Absent is stated as absent. `null` renewal is a real state in this schema
    // and the repo's rule is that it is never rendered as a confident value.
    facts.push({
      kind: "policy", name: p.name, label: "renews",
      value: p.renewal_date ? String(p.renewal_date) : "no renewal date on file",
    });
    if (p.premium_amount != null) {
      // The period is carried because "$2,400" alone is ambiguous between a year
      // and a month, and a client reading a premium back needs to know which.
      const per = p.premium_period ? ` / ${p.premium_period}` : "";
      facts.push({ kind: "policy", name: p.name, label: "premium", value: `${dollars(p.premium_amount)}${per}` });
    }
    // COVERAGE LIMITS. `policies.coverages` is the system of record the policy
    // view renders from, and without it the feature could not answer its own
    // advertised example — the prompt lists "Your flood policy's dwelling limit
    // is $400,000" as an ALLOWED fact (spec FR-8's table), while nothing loaded
    // the column it lives in. The model would have had to say the records don't
    // say, or invent it. Reading a limit back is a FACT; whether that limit is
    // enough is the determination the boundary refuses, and that distinction is
    // in the prompt, not here.
    //
    // Capped per policy: this is broker-written jsonb of unbounded length, and
    // every entry costs prompt tokens on every question the client asks.
    // They go last: the prompt has a total bound, and a long list of covers on one policy
    // must not push out another policy's dates.
    // A renewal starts with the last term's cover, until the broker has read its papers. For
    // an asset of type "other" there may be no list to record it on.
    if (p.renews && !p.terms_checked_at && !assets.some((a) => a.id === p.asset_id && a.type === "other")) {
      facts.push({ kind: "policy", name: p.name, label: "limits and covers", value: "carried over from the last term, and not yet confirmed by the broker for this one" });
    }
    const recorded = recordedOn(p, names);
    for (const f of recorded.facts) covers.push({ kind: "policy", name: p.name, ...f });
    for (const c of (Array.isArray(p.coverages) ? p.coverages : []).slice(0, COVERAGES_PER_POLICY)) {
      if (c && c.label && c.limit != null) {
        // "$500,000, $2,500 deductible" goes as typed: its own words say which amount is which,
        // and calling the whole of it a limit would not.
        for (const label of recorded.typed(c.label)) covers.push({ kind: "policy", name: p.name, label: /deductible/i.test(`${label} ${c.limit}`) ? label : `${label} limit`, value: String(c.limit) });
      }
    }
  }
  return [...facts, ...covers, ...holders];
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { admin, userDb, userClient, anthropic, loadGuide, loadCoverNames, hasKeys } = deps;
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  // FR-17: the CLIENT needs a notice, not a cause — but the OPERATOR needs the
  // cause, and this was the one FR-17 path that logged nothing. Every other one
  // (invite, reserve, guide, records, provider) emits a `where`, and owner-gate
  // step 8 says to read that field when the notice appears. A missing secret was
  // the single most likely reason for it on a first deploy and the single hardest
  // to diagnose, because the parent at least threw a stack naming the absent key
  // and the fix for THAT replaced it with silence. Names only, never values.
  if (!hasKeys) {
    console.error(JSON.stringify({ where: "config", message: "a required secret is unset" }));
    return unavailable("unavailable");
  }

  // These return the SHAPED payload at 200, not `{error}` at 400. A non-2xx makes
  // supabase-js surface an error with no body, so the client fell through to its
  // generic "unavailable" and `FAILURE_NOTICE.invalid` — a line written for
  // exactly this, "That question couldn't be read" — was unreachable code.
  let payload: { question?: string; history?: unknown };
  try { payload = await req.json(); } catch { return unavailable("invalid"); }
  // typeof, not String(): `{"question":{"a":1}}` coerced to "[object Object]",
  // which passed validation, was stored, and was sent to the model as a question.
  const question = typeof payload?.question === "string" ? payload.question.trim() : "";
  if (!question) return unavailable("invalid");
  if (question.length > QUESTION_MAX) return unavailable("invalid");
  // Earlier turns only help read a follow-up, so a malformed list is dropped
  // rather than refused. Bounded and quoted as data in prompt.ts.
  const history = cleanHistory(payload?.history);

  // Caller identity comes from the JWT and nowhere else.
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz) return json({ error: "unauthorized" }, 401);
  const { data: userData } = await userClient(authz);
  const owner = userData?.user?.id;
  if (!owner) return json({ error: "unauthorized" }, 401);


  // INVITE CHECK, before anything billable and before the throttle row.
  //
  // HOURLY_CAP is keyed on `owner`, so it is a per-ACCOUNT cap — and it is only a
  // per-PERSON cap if accounts cannot be freely created.
  //
  // ⚠️ THE TWO PARAGRAPHS BELOW ARE HISTORY. Both halves are now closed, and the
  // text is kept because the SHAPE of the hole is why this check exists at all.
  //   · 2026-10-09 — `revoke insert on public.profiles from authenticated` is
  //     live (`migrations/20261005120100_profiles_role_not_self_assignable.sql`).
  //     Measured as a client session: `insert into profiles` → 403 / 42501. So
  //     this check is a BOUNDARY now, not defence in depth.
  //   · 2026-10-14 — public sign-up is OFF. `GET /auth/v1/settings` returns
  //     `disable_signup: true`, `external.email: true`,
  //     `external.anonymous_users: false`.
  // ⚠️ The second is a project SETTING, not schema: no migration, policy or test
  // in this repo can see it, and nothing here goes red if it is switched back on.
  // The first is what makes this check hold REGARDLESS — which is the whole
  // reason it was done as a privilege rather than a config change.
  //
  // WAS (2026-10-06): the live project answered `disable_signup: false`: public
  // sign-up is ON, so an outsider can confirm a plus-addressed mailbox, sign in,
  // and collect their own 20 paid asks an hour. About twenty such accounts
  // exhaust DAILY_TOTAL_CAP and the desk is refused to every real client for a
  // day.
  //
  // WAS: ⚠️ THIS CHECK ONLY HOLDS ONCE
  // `supabase/proposed/20261006_profiles_no_client_insert.sql` IS APPLIED, and
  // the first version of this comment claimed otherwise. `authenticated`
  // currently holds INSERT on `public.profiles` with a
  // `with check (id = auth.uid())` policy, so a self-signed-up caller can create
  // the very row this reads — gating on a row the client can write is not a gate.
  // Measured on the live project; found by a security review of the commit that
  // added the check. That migration revokes the grant and drops the policy, which
  // is safe because nothing in `js/` inserts a profile and no trigger creates one
  // (verified both). ⚠️ The REVOKE shipped in `20261005120100` instead, which
  // carries the identical statement — so the pointer above was stale as well as
  // the state.
  //
  // Returns the generic notice rather than a new reason: a stranger is owed
  // nothing more specific, and FR-17 means the client never sees a cause anyway.
  //
  // Read through the CALLER'S client: `service_role` has no SELECT on `profiles`
  // in this project (measured — see Deps.admin), so doing this with `admin`
  // returned 42501 for every caller and refused the whole feature permanently.
  const caller = userDb(authz);
  // SELECTS `id` AND NOTHING ELSE. `role` was read here from 2026-10-14 for one
  // purpose — deciding whether the response named the model that answered — and
  // that gate is gone (every caller is now told, see the payload at the end), so
  // the column went with it. Narrowing a read when its last consumer disappears
  // is the cheap half of this file's disclosure discipline: a column still
  // selected "in case" is a column the next person has to reason about.
  const { data: invited, error: inviteErr } = await caller
    .from("profiles").select("id").eq("id", owner).maybeSingle();
  if (inviteErr || !invited) {
    console.error(JSON.stringify({ where: "invite", code: inviteErr?.code ?? null, message: inviteErr?.message ?? "no profile row" }));
    return unavailable("unavailable");
  }

  // THROTTLE: reserve the slot BEFORE the model call, not after.
  //
  // An earlier version of this counted, called, and inserted only on success,
  // with a comment calling that a courtesy: "a failed call does not consume the
  // caller's allowance". That is backwards, and a security review caught it. A
  // failed Claude call is STILL BILLED, so a caller who can reliably provoke a
  // failure — a max_tokens cut, a refusal — pays for every call and consumes no
  // quota. Counting-then-calling also races: two concurrent requests both read
  // a count under the cap before either writes.
  //
  // So: insert first, then count. Every billable attempt is already recorded
  // before it can be billed, and the race now over-counts (safe) instead of
  // under-counting (not).
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { data: slot, error: slotErr } = await admin.from("help_queries")
    // `{ owner }` only — the question TEXT is deliberately not stored. See the
    // help_queries migration: the throttle counts rows, and nothing reads the
    // text, so keeping it was indefinite retention of client free text with no
    // reader. The question still reaches the prompt; it just does not reach a table.
    .insert({ owner }).select("id").single();
  // Fails CLOSED. A missing table means the migration is not applied, and an
  // unthrottled paid endpoint is exactly what this exists to prevent — so
  // "cannot reserve" must never read as "go ahead".
  // `owner` is passed explicitly and is never taken from the request body: the
  // column's `default auth.uid()` is NULL under the service key, so an implicit
  // insert would fail the NOT NULL rather than silently mis-attribute.
  if (slotErr || !slot) {
    console.error(JSON.stringify({ where: "reserve", code: (slotErr as { code?: string })?.code ?? null, message: slotErr?.message ?? "no row returned" }));
    return unavailable("unavailable");
  }

  // EVERY exit from here until the provider call goes through `releaseAnd`, and
  // nothing after it does. Nothing has been billed yet on this side of the line,
  // so holding the row would let a transient failure eat the caller's hourly
  // allowance and the shared daily one — leaving the feature rate-limited after
  // its dependency recovered. Making it one helper rather than four open-coded
  // deletes is what lets a test assert the rule instead of trusting it: see
  // contract.test.mjs, which fails on a bare `unavailable(` in this region. Two
  // of the four paths did not release before that test existed.
  // ⚠️ THE DELETE'S RESULT IS CHECKED, and discarding it was a real hole: a
  // failed release reads exactly like a successful one. PostgREST resolves a
  // failed DELETE with `{ error }` rather than throwing, so a transient 5xx, a
  // network blip or a privilege regression left the reservation in place while
  // this returned the notice as though it had been given back — an UNBILLED
  // attempt counted against the caller's 20/hour and the shared 400/day. Repeat
  // that and the desk is locked out for the caller, or for everyone, after the
  // dependency it was failing on has recovered. Found by Codex, round 21.
  // Retried once because the statement is idempotent (`eq("id", slot.id)` on a
  // row only this request knows about), and logged with the same `where` shape as
  // every other failure here if it still does not take — an operator reading the
  // logs is the only way this is ever noticed.
  const releaseAnd = async (reason: string, extra: Record<string, unknown> = {}) => {
    let relErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { error } = await admin.from("help_queries").delete().eq("id", slot.id);
      relErr = error ?? null;
      if (!relErr) break;
    }
    if (relErr) {
      console.error(JSON.stringify({
        where: "release", reason,
        code: (relErr as { code?: string })?.code ?? null,
        message: (relErr as { message?: string })?.message ?? "unknown",
      }));
    }
    return unavailable(reason, extra);
  };

  // ── HOW LONG UNTIL AN ASK FITS AGAIN, in seconds, or null if it cannot be
  // worked out. ONE piece of arithmetic for BOTH caps, because the hourly branch
  // sent a flat 3600 until round 20 while the shared branch had already been
  // fixed twice — two copies of a wait calculation is how one of them stays
  // wrong. `scoped` carries the branch's own filter (per-owner, or none), so the
  // only difference between the callers is the window and the cap.
  //
  // COUNTED FROM SURVIVORS, NOT FROM THE REJECTING COUNT. The count that
  // rejected includes every CONCURRENT reservation, and each rejected one
  // deletes its own row on the way out. At the hourly cap that means two
  // simultaneous asks with 19 retained rows both see 21, both refuse, and both
  // would have said "wait an hour" — when the table drops straight back to 19
  // and the next ask is admissible immediately.
  //
  // A row younger than GRACE_MS might be such a peer, and nothing here can tell
  // a peer's row from a real one, so they are all excluded: the count is what
  // will still be present once this rejection has released itself. Deliberately
  // the conservative direction — it can say "retry sooner than strictly
  // possible" (another refusal, which is cheap and honest) and will not promise a
  // wait that is not real. Symmetric in the race, unlike filtering on this
  // request's own timestamp: a peer that reserved microseconds EARLIER is
  // excluded too.
  //
  // ⚠️ A NEGATIVE OFFSET MEANS NOTHING HAS TO EXPIRE, AND THAT SENDS A SHORT
  // NUMBER — not nothing. Omitting it was an earlier version of the shared fix,
  // on the strength of a comment claiming the consumer would then say "in a few
  // minutes". IT DOES NOT: `rateLimitNotice` reads a capped refusal with no
  // number as "try again tomorrow" (js/keep/logic/help.js), which reproduces the
  // ~24-hour overstatement this exists to remove — it just moves it from the
  // function to the view.
  //
  // ⚠️ The exact answer needs the reserve and the count to be ONE atomic
  // statement — a Postgres function, so a migration and an owner decision.
  // Recorded in CLAUDE.md rather than approximated further.
  const GRACE_MS = 5_000;
  // The PostgREST builder, structurally. `scoped` only ever chains one filter
  // onto it, so naming the real generic type here would buy nothing and pin this
  // helper to a supabase-js version.
  // deno-lint-ignore no-explicit-any
  type Builder = any;
  // ⚠️ `failed` IS NOT COSMETIC, and conflating it with `seconds: null` was a
  // real regression. Both outcomes used to be a bare `null`, and the two mean
  // opposite things to the consumer: "nothing has to expire, I just cannot name
  // a number" versus "a query failed and I know nothing". `rateLimitNotice`
  // renders a CLIENT-scope refusal with no number as **"Please try again in a
  // few minutes"** (js/keep/logic/help.js), so a transient PostgREST error on a
  // caller who is 5 minutes into a 60-minute window told them to come back in a
  // few minutes — for a block with 55 minutes left, over and over, with nothing
  // logged. The flat 3600 this replaced OVERSTATED, which is the safe direction;
  // the refactor swapped it for an understatement. Found by an independent
  // silent-failure review of the round-20 commit.
  // So the two are distinguished, each failure is LOGGED with the `where` field
  // owner-gate step 8 tells an operator to read, and the hourly caller falls back
  // to the window itself — the old upper bound — when `failed`.
  const retryAfterFor = async (
    windowStart: string, windowMs: number, cap: number, scoped: (q: Builder) => Builder,
  ): Promise<{ seconds: number | null; failed: boolean }> => {
    const fail = (stage: string, err: unknown) => {
      console.error(JSON.stringify({
        where: "retry_after", stage,
        code: (err as { code?: string })?.code ?? null,
        message: (err as { message?: string })?.message ?? "unknown",
      }));
      return { seconds: null, failed: true };
    };
    // ⚠️ THE WHOLE BODY IS WRAPPED, because everything past here is on the
    // reserved side of the line and `releaseAnd` has not run yet. postgrest-js
    // returns errors rather than throwing, so a rejection needs a rejecting
    // fetch underneath it — but if one happens, the throw escapes `handle()`,
    // `index.ts` wraps it in no try/catch, and the caller gets a bare 500 with
    // no CORS headers **and the reservation is never deleted**: a refused ask
    // would eat one of the caller's 20 hourly slots and one of the 400 daily
    // ones having billed nothing. That is the exact failure `releaseAnd` exists
    // to prevent. Same review.
    try {
      const settled = new Date(Date.now() - GRACE_MS).toISOString();
      // ⚠️ OUR OWN RESERVATION IS EXCLUDED BY ID, NOT BY AGE, and leaving it to
      // the grace was a real error. The grace exists for rows that MIGHT be
      // peers about to release; this row is one we KNOW will be released, two
      // lines further down, by `releaseAnd`. If the insert and the count are
      // more than GRACE_MS apart — a slow count, a cold function, a retried
      // query — our own row ages past the grace and is counted as settled, so
      // with 20 retained hourly rows the offset comes out 1 and the answer is
      // the SECOND-oldest row's expiry when only the oldest has to go. Found by
      // Codex, round 23, against the redesign that was supposed to have removed
      // this class.
      // Exact where it can be exact: the id is known, so no approximation is
      // needed for it. The grace still covers OTHER requests' reservations,
      // which is the residual the billing-line marker would close.
      const { count: survivors, error: survErr } = await scoped(
        admin.from("help_queries").select("id", { count: "exact", head: true }),
      ).neq("id", slot.id).gte("asked_at", windowStart).lt("asked_at", settled);
      if (survErr) return fail("survivors", survErr);
      // An ask fits when the retained count is at most cap-1, so `survivors - cap`
      // is the 0-based index of the last row that has to expire.
      const offset = (survivors ?? 0) - cap;
      // ⚠️ AMBIGUOUS — AND IT NO LONGER INVENTS A NUMBER FOR IT. A negative
      // offset means the refusal is explained only by rows younger than the
      // grace, and nothing here can tell which of those will be DELETED (a peer
      // about to release) from which will STAY for the whole window (a real ask
      // already past the billing line). The two readings are "retry in seconds"
      // and "retry in up to an hour", and no age-based rule gets both right:
      // counting survivors understates (20 real asks inside five seconds get
      // told "about a minute" for an hour-long block — Codex, round 22, and an
      // independent review before it), counting every row but our own overstates
      // in the concurrent case this grace was added for (Codex, round 20).
      // So the function stops answering a question it cannot answer: no
      // `retryAfter`, and the caller sends the WINDOW instead, which is true
      // whichever reading holds. See the note on the callers.
      if (offset < 0) return { seconds: null, failed: false };
      // Excluded here too, or the index can land ON our own row and report the
      // expiry of a reservation that is about to be deleted.
      const { data: oldest, error: oldErr } = await scoped(
        admin.from("help_queries").select("asked_at"),
      ).neq("id", slot.id).gte("asked_at", windowStart).order("asked_at", { ascending: true }).range(offset, offset);
      // ⚠️ THIS ERROR WAS DESTRUCTURED AWAY. `{ data: oldest }` alone turned a
      // failed select into `at = NaN` → `secs = NaN` → a silent `null`, which is
      // the understatement above with no trace of a cause.
      if (oldErr) return fail("oldest", oldErr);
      const at = oldest?.[0]?.asked_at ? Date.parse(oldest[0].asked_at) : NaN;
      const secs = Number.isFinite(at) ? Math.ceil((at + windowMs - Date.now()) / 1000) : NaN;
      // A legitimate `null`: the rows aged out or were released between the two
      // queries, so nothing has to expire after all. NOT a failure — the caller
      // must not promise the whole window for it.
      return { seconds: Number.isFinite(secs) && secs > 0 ? secs : null, failed: false };
    } catch (e) {
      return fail("threw", e);
    }
  };

  const { count, error: countErr } = await admin.from("help_queries")
    .select("id", { count: "exact", head: true }).eq("owner", owner).gte("asked_at", since);
  // A count that could not run has billed nothing — it must not cost the caller
  // an hour. (21 transient PostgREST errors used to lock them out having made
  // zero model calls.)
  if (countErr) return await releaseAnd("unavailable");
  // Over the cap, likewise: keeping the row would make a user who hammers the
  // endpoint extend their own lockout with every refused attempt.
  // SECONDS — the consumer builds its wait line from retryAfter.
  // `scope` so the consumer can word this correctly. Without it the view guessed
  // from the WAIT LENGTH, which told a client who had asked nothing all day
  // "You've asked a few questions in a short time" whenever the SHARED cap
  // happened to clear in under 90 minutes — the common case for a rolling window.
  // ⚠️ NOT A FLAT 3600 — that is what this sent for five review rounds. An hour
  // is a true UPPER bound for a one-hour rolling window, which is why it read as
  // safe; but it is an hour's lockout quoted to a client whose oldest ask is 59
  // minutes old, and in the concurrent case above to one who could retry now.
  // The window is rolling, so the honest answer is when the oldest row that has
  // to age out actually does. Found by Codex, round 20, pointing at the fix the
  // shared cap had already had.
  if ((count ?? 0) > HOURLY_CAP) {
    const wait = await retryAfterFor(since, 3600_000, HOURLY_CAP, (q) => q.eq("owner", owner));
    // ⚠️ `window` IS SENT WHENEVER `retryAfter` IS NOT, and that pairing is the
    // whole redesign. Three rounds running, this branch tried to express
    // uncertainty as a DURATION — a flat 3600 (overstated), then an omission
    // (which the view read as "a few minutes", understating), then a five-second
    // grace (understating by up to an hour). A single number cannot carry "I do
    // not know, but it is bounded by this", so the contract now carries the bound
    // separately and the view has wording that is true across the whole of it.
    // `global.md` → Review Rounds Have to Terminate: the third failure of one
    // mechanism is a redesign, not another patch.
    // `retryAfter` is sent ONLY when it is derived from settled rows alone, i.e.
    // when it is actually known.
    const WINDOW_S = 3600;
    return await releaseAnd("rate_limited", {
      scope: "client",
      ...(wait.seconds ? { retryAfter: wait.seconds } : { window: WINDOW_S }),
    });
  }

  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const { count: total, error: totalErr } = await admin.from("help_queries")
    .select("id", { count: "exact", head: true }).gte("asked_at", dayAgo);
  // Counts EVERY row in the window, which is only safe because `authenticated`
  // holds no INSERT on this table — the migration revoked it for exactly this
  // reason. With a client insert grant, one PostgREST call writing
  // DAILY_TOTAL_CAP+1 rows would turn the desk off for every client for a day at
  // no provider cost, which is a far better attack than the per-owner cap's
  // "lock yourself out". If that grant ever comes back, this count has to filter
  // on something the client cannot write.
  //
  // Fails CLOSED, like the reservation: a cap that cannot be counted must never
  // read as "under the cap".
  if (totalErr) return await releaseAnd("unavailable");
  if ((total ?? 0) > DAILY_TOTAL_CAP) {
    // NOT 3600, and not a flat anything. This is a ROLLING 24-HOUR window: 400
    // calls in the last hour means the cap holds for nearly another 23, so "try
    // again in an hour" would be a promise the endpoint cannot keep. The cap
    // clears when enough rows age out, and `retryAfterFor` works out which row
    // that is — see its note for why the count comes from survivors rather than
    // from `total`, and why a negative offset still sends a short number.
    // Same pairing as the hourly branch above: a number only when it is known,
    // and the window otherwise. `scope` is what lets the view word the two caps
    // differently — without it the view guessed from the WAIT LENGTH, and told a
    // client who had asked nothing all day "You've asked a few questions in a
    // short time" whenever the shared cap happened to clear in under 90 minutes.
    const wait = await retryAfterFor(dayAgo, 86_400_000, DAILY_TOTAL_CAP, (q) => q);
    const WINDOW_S = 86_400;
    return await releaseAnd("rate_limited", {
      scope: "shared",
      ...(wait.seconds ? { retryAfter: wait.seconds } : { window: WINDOW_S }),
    });
  }

  // One read an ask, for the records and for the words, and one line when it fails. Begun
  // beside the guide, which comes from the same place, so that it adds no wait of its own.
  let covers: Promise<CoverName[] | null> | null = null;
  const coverNames = () => covers ??= (async () => {
    const list = await loadCoverNames?.().catch(() => null) ?? null;
    if (loadCoverNames && !list?.length) console.error(JSON.stringify({ where: "cover_names", message: "the cover names could not be read" }));
    return list;
  })();
  void coverNames();
  const topics = await loadGuide();
  if (!topics?.length) { console.error(JSON.stringify({ where: "guide", message: "corpus empty or unreachable" })); return await releaseAnd("unavailable"); }

  // A read ERROR and an empty result must stay distinguishable: telling a client
  // they hold no policies because a SELECT failed is the invented answer FR-12
  // forbids, and the consumer has a separate notice for exactly this. ownRecords
  // throws on a query error rather than returning [] for precisely this reason.
  let facts: RecordFact[];
  try {
    facts = await ownRecords(caller, owner, coverNames);
  } catch (e) {
    console.error(JSON.stringify({ where: "records", message: (e as Error)?.message ?? "unknown" }));
    return await releaseAnd("records_error");
  }
  // TODAY, as grounding rather than a record: without it the model answered "is
  // my policy still active?" and "what renews soon?" from its own guess at the
  // date, against renewal dates it had been given in full. Passed separately so
  // it does not take a record tag or make a record-less client look stocked.
  // Without the list a word is left to the broker to explain: never a reason to fail the ask.
  const words = wordsFor(question, await coverNames() ?? [], history.at(-1)?.question);
  const { system, messages, sentRecordIds } = buildPrompt({ question, history, topics, facts, words, today: todayInUS() });

  // Resolved before the billing line because it is configuration, not spend. A
  // rejected value is logged on every ask that uses the fallback, deliberately:
  // it is bounded by the caps, and a secret that is silently not taking effect is
  // precisely the thing one line in the logs should be shouting about.
  //
  // PRECEDENCE: the stored row, then the `HELP_MODEL` secret, then the default.
  // ⚠️ THE ROW WINS ON PURPOSE, and the other order was the tempting one. If the
  // secret overrode the row, a broker moving the switch would see it save, read
  // back, and change nothing about the answers — the exact "appears to work"
  // failure the whole three-layer allow-list exists to avoid. The secret keeps
  // its job as the owner's break-glass for when the row is unreadable, and when
  // both are set and disagree the ignored one is NAMED in the log rather than
  // silently dropped.
  const stored = await storedModel(deps.admin);
  const source = stored.raw ? "settings" : (stored.failed ? "secret_after_settings_error" : "secret_or_default");
  const { model, rejected } = resolveModel(stored.raw ?? deps.helpModel);
  if (rejected !== null) {
    console.error(JSON.stringify({ where: "model", source, rejected, using: model, allowed: HELP_MODELS }));
  }
  // Both set and disagreeing: one of them is not taking effect, and which one is
  // not obvious from either place it was configured.
  const secret = resolveModel(deps.helpModel).model;
  if (stored.raw && deps.helpModel && secret !== model) {
    console.error(JSON.stringify({ where: "model", source, using: model, ignoredSecret: deps.helpModel }));
  }

  // ─── THE BILLING LINE. Past here the reservation STAYS, whatever comes back,
  // because the call has been paid for. No `releaseAnd` below this point. ───

  let answer: string | null = null;
  // ⚠️ HOISTED so the `!answer` check BELOW the try can name a cause. `blocks` is
  // scoped to the try, and the check that needs it is outside — moving the check
  // inside would put it on the same line as the extraction and lose the
  // distinction between "the provider threw" and "the provider returned nothing
  // usable", which is the whole point of logging them apart.
  let stopReason: string | null = null;
  let blockTypes: string[] = [];
  try {
    const res = await anthropic.messages.create({
      // From `HELP_MODEL`, allow-listed by resolveModel above — NOT a literal, and
      // not from the request body. A test asserts what actually reaches this
      // argument, because a resolver nothing calls is a resolver nobody checked.
      model,
      // MAX_TOKENS, not a literal: the `where: "answer"` log reports a cut
      // against this same number, and the reasoning for 8192 now lives at its
      // declaration so the two cannot disagree.
      max_tokens: MAX_TOKENS,
      system,
      messages,
    });
    // stop_reason is checked BEFORE content. On a refusal or a max_tokens cut the
    // blocks present read as a complete answer that merely stops — and thinking
    // cannot be disabled on this model and counts against max_tokens, so a cut
    // is a realistic outcome rather than a theoretical one.
    // The reservation is NOT released on any path below: the call was made and
    // therefore billed, whatever came back.
    stopReason = res.stop_reason ?? null;
    if (res.stop_reason !== "end_turn") {
      // A CAUSE, NOT CONTENT — see the `where: "answer"` note below. `stop_reason`
      // is a provider enum and `output_tokens` is a number, so neither can carry
      // the client's question or a record value.
      //
      // `outputTokens` against `maxTokens` is the measurement this repo's
      // `max_tokens: 8192` note asks for and had no way to take: a cut at or near
      // the ceiling is the 137 tok/s cliff, while a `refusal` at 40 tokens is a
      // different problem entirely. Logging the pair is what tells them apart.
      console.error(JSON.stringify({
        where: "answer", stage: "stop_reason", stopReason,
        outputTokens: (res as { usage?: { output_tokens?: number } }).usage?.output_tokens ?? null,
        maxTokens: MAX_TOKENS,
      }));
      return unavailable("incomplete");
    }
    // Extract by BLOCK TYPE, never content[0]: with thinking on, the first block
    // is a thinking block and content[0].text is undefined.
    const blocks = (res.content ?? []) as Array<{ type: string; text?: string }>;
    blockTypes = [...new Set(blocks.map((b) => b.type))];
    answer = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim() || null;
  } catch (err) {
    // ⚠️ THE ONE RELEASE PAST THE BILLING LINE, and it is deliberate.
    //
    // An HTTP-status error means the provider REJECTED the request — a bad key,
    // an unknown model, exhausted credit, a 429 or a 529 overload. No tokens were
    // generated and nothing was billed, so holding the reservation charges the
    // caller for the provider's refusal. Measured against a stubbed SDK throwing
    // 529: twenty asks return "unavailable", the twenty-first returns
    // rate_limited, and the caller is still locked out an hour after the provider
    // recovers. On the shared daily cap, 400 such failures take the desk down for
    // everyone for a day — the exact failure releaseAnd exists to prevent.
    //
    // A connection error or timeout has NO status and keeps the row: the request
    // may well have been served and the response lost, and "billing unknown" must
    // resolve the same way as "billed".
    const e = err as { status?: number; name?: string; message?: string } | null;
    // No question text and no record values — a cause, not content.
    console.error(JSON.stringify({ where: "provider", status: e?.status ?? null, name: e?.name ?? null, message: e?.message ?? null }));
    const status = e?.status;
    if (typeof status === "number") return await releaseAnd("unavailable");
    return unavailable("unavailable");
  }
  if (!answer) {
    // Block TYPE NAMES only, never `b.text`. "the model returned only a thinking
    // block" and "the model returned nothing at all" are different failures and
    // `blockTypes` is the only thing that separates them.
    console.error(JSON.stringify({ where: "answer", stage: "no_text", stopReason, blockTypes }));
    return unavailable("incomplete");
  }

  // The trailer carries the two things this function cannot know by itself:
  // WHICH help topics the answer drew on, and whether it declined a coverage
  // determination. Both were previously supplied wrongly — `usedTopics` credited
  // ALL topics on every answer, and `refused` was never emitted at all, so FR-8's
  // broker hand-off in the view was unreachable. Found by rendering the page.
  const split = splitTrailer(answer);
  // Stripping the trailer can leave nothing — a reply that is only protocol is
  // not an answer, and must not render as an empty bubble.
  if (!split.answer) {
    // A LENGTH, not the text. This one is the model emitting protocol and no
    // prose; the raw length distinguishes "a trailer and nothing else" from "a
    // long reply the splitter ate", which would be a bug in splitTrailer rather
    // than a bad generation.
    console.error(JSON.stringify({ where: "answer", stage: "trailer_only", rawLength: answer.length }));
    return unavailable("incomplete");
  }

  // Intersected with the ids actually SENT, here and not in prompt.ts, because
  // this is the only place that holds the corpus. A hallucinated id is dropped
  // rather than trusted; the browser drops unknown ids again in creditedTopics(),
  // which is belt-and-braces on purpose — a dead credit link is a client-visible
  // defect, and this one already shipped once as `#/keep/asset/:id`.
  const sent = new Set(topics.map((t) => t.id));
  const usedTopics = split.sourceIds.filter((id) => sent.has(id));
  // The SAME fix as usedTopics, applied to the half that was left behind.
  // `facts.map(...)` credited EVERY record on every answer: ask "where do I add a
  // business entity?" — answered from the corpus, touching no records — and the
  // client was told their renewal dates and premiums were the basis for an answer
  // about a button, on the refusal path too. Resolved through the same trailer,
  // and an unresolvable tag credits nothing rather than crediting record 0.
  // ⚠️ INTERSECT WITH WHAT WAS ACTUALLY SENT, exactly as usedTopics does one
  // line above. Resolving against the whole `facts` array credited records the
  // model never received: FACT_LIMITS drops lines past 400 or past the 22k char
  // budget, so a credited `r401` — hallucinated, or induced by a client who put
  // it in a name — produced a client-visible "Based on" line for a fact that was
  // never in the prompt. FR-11's promise is that the client can CHECK what the
  // answer drew on, so a false provenance line is worse than no line.
  const sentRecords = new Set(sentRecordIds);
  const usedRecords = split.recordIds
    .filter((tag) => sentRecords.has(tag))
    .map((tag) => facts[recordIndex(tag)])
    .filter((f): f is RecordFact => Boolean(f))
    // Clipped, like the prompt copy: these are the same client-written names,
    // and an unbounded one would be shipped to the browser and rendered.
    .map((f) => `${clipField(f.name)} — ${clipField(f.label)}: ${clipField(f.value)}`);

  return json({
    answer: split.answer,
    usedTopics,
    // Display LINES, not a count: FR-11 is "name what you drew on" so the client
    // can check it, and "3 records" is not checkable.
    usedRecords,
    // `refused` drives FR-8's hand-off, so it wins over the records distinction:
    // a declined coverage question is a refusal whether or not records were read.
    reason: split.refused ? "refused" : facts.length ? "answered" : "no_records",
    // SENT TO EVERY CALLER. ⚠️ This was BROKERS ONLY until 2026-10-14, gated on
    // the caller's own `profiles.role`, and the reason recorded for withholding
    // it was that "which tier they are getting is a spend decision of the
    // broker's, not a fact about their cover". The owner reversed that, and the
    // argument against it does not survive contact with the product's own copy:
    // the tier card calls Haiku "weakest on nuance", so a broker can move every
    // client to a cheaper model and the client has no way to know the answers
    // got worse. That is an asymmetry running in the broker's favour at the
    // client's expense, on a surface that ALREADY discloses "AI-generated by
    // Anthropic" — naming the model is a small increment on a disclosure
    // already made, not a new one.
    // It discloses nothing about any other client and is not a secret; the view
    // folds it into FR-10's existing sentence rather than adding a line, so it
    // reads as transparency instead of as a system label. The broker's separate
    // readout is gone with it: one fact, one place.
    model,
    // Tells the page that this deployment reads `history`, so it only invites a
    // follow-up where one will be understood.
    followUps: true,
  });
}
