// contract.test.mjs — pins the help-ask wire format to what js/keep/logic/help.js
// actually consumes.
//
// WHY THIS FILE EXISTS. The function and the logic module are two halves of one
// contract, and in an earlier draft each was correct and tested in isolation
// while disagreeing about `retryAfter` (seconds vs minutes), `usedRecords` (a
// list vs a count) and every reason name. Nothing caught it, because nothing
// tested the PAIR. That is exactly how js/nav.js and its history stamper stayed
// broken through three correct-looking fixes on PR #251 — the lesson that PR
// paid four review rounds for.
//
// So this reads the function's SOURCE for the reason strings it can emit and
// asserts the consumer understands each one. A hand-kept list of reasons would be
// a third place to drift.
//
// ⚠️ The reason given here used to be "the function cannot be imported (Deno-only
// `jsr:`/`npm:` specifiers)". That stopped being true when the logic moved to
// handler.ts so it could be executed: handler.test.mjs imports it and runs it.
// `index.ts` still cannot be imported — it is the file holding the jsr/npm
// specifiers — but handler.ts can. What justifies a SOURCE scrape now is narrower
// and worth stating precisely: this asserts a property of the TEXT, namely the
// complete SET of reason strings the file can emit. Executing the handler proves
// the reasons it does emit on the paths a test drives; only reading it catches a
// reason added on a path no test reaches. The two are complements, and the
// executed test is the stronger of them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { answerShape, FAILURE_NOTICE, ANSWER_REASONS } from "../../../js/keep/logic/help.js";

const here = dirname(fileURLToPath(import.meta.url));
// handler.ts, not index.ts: the logic moved there so it could be EXECUTED
// (see handler.test.mjs). A source scrape left pointing at the old file would
// still parse, still pass, and assert nothing — which is the failure mode this
// whole file exists to prevent, so the parse-health assertions below matter
// more than ever.
const fnSrc = readFileSync(join(here, "handler.ts"), "utf8");

// Every `unavailable("x")` the function can return.
const emitted = [...fnSrc.matchAll(/\bunavailable\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
// Every success `reason:` literal in the final json() payload. SHAPE-INDEPENDENT
// on purpose: the first version of this matched one exact ternary
// (`facts.length ? "a" : "b"`) and went silently empty the moment a third reason
// was added to it — so the only thing that noticed was the "did the parse break?"
// assertion below, which is the only reason this is not now a hole. A scraper
// that quietly finds nothing is worse than no scraper, because it reads green.
//
// ⚠️ AND IT IS NOW SCOPED TO THE `reason` PROPERTY, NOT TO THE OBJECT'S TAIL.
// The previous version sliced from `reason:` all the way to the closing `});`,
// so EVERY lowercase string literal in every property after it was collected as
// a success reason. It failed the moment a `model:` property was added below —
// correctly reporting `["broker"]` as an unrecognised reason, which is a string
// in a different property's ternary. That is the scoping defect CLAUDE.md
// records five times over: the region was the whole object when the property it
// owns is one key. The property's own value ends at the first comma at depth 0,
// because a value containing a top-level comma is not expressible in an object
// literal; `propertyValue` tracks nesting and quotes so a comma inside a call,
// an array or a string cannot end it early.
const payload = fnSrc.slice(fnSrc.lastIndexOf("return json({"));

/** The source text of one property's VALUE in an object literal, from `key:` to
 *  the comma that ends it. "" when the key is absent. */
function propertyValue(objSrc, key) {
  const at = objSrc.indexOf(`${key}:`);
  if (at < 0) return "";
  let i = at + key.length + 1;
  let depth = 0;
  let quote = "";
  for (; i < objSrc.length; i++) {
    const c = objSrc[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) { if (depth === 0) break; depth--; }
    else if (c === "," && depth === 0) break;
  }
  return objSrc.slice(at, i);
}

const reasonAt = payload.indexOf("reason:");
const reasonExpr = propertyValue(payload, "reason");
const successReasons = [...reasonExpr.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);

test("the function emits at least one failure reason and one success reason", () => {
  assert.ok(emitted.length > 0, "no unavailable() calls found — did the parse break?");
  assert.ok(reasonAt >= 0, "the final json() payload has no `reason:` property — did the parse break?");
  assert.ok(successReasons.length > 0,
    `no success reason found in ${JSON.stringify(reasonExpr.slice(0, 120))} — did the payload shape change?`);
});

// FR-8's hand-off exists in the view only because this reason can arrive. It was
// unreachable before the trailer shipped: the function never emitted `refused`,
// so `brokerHandoff` in help.js was dead code that read as a working feature.
test("the function can emit `refused`, which is what drives FR-8's broker hand-off", () => {
  assert.ok(successReasons.includes("refused"),
    `the payload cannot emit "refused" (found ${JSON.stringify(successReasons)}), so the view's broker hand-off is unreachable`);
});

test("every failure reason the function emits is one the consumer has a notice for", () => {
  const known = Object.keys(FAILURE_NOTICE);
  const unknown = [...new Set(emitted)].filter((r) => !known.includes(r));
  assert.deepEqual(unknown, [],
    `the function can emit ${JSON.stringify(unknown)}, which help.js has no notice for — ` +
    `add it to FAILURE_NOTICE or rename it to one of ${JSON.stringify(known)}`);
});

test("every success reason the function emits is one the consumer recognises", () => {
  const unknown = [...new Set(successReasons)].filter((r) => !ANSWER_REASONS.includes(r));
  assert.deepEqual(unknown, [],
    `the function can emit ${JSON.stringify(unknown)}, which is not in ANSWER_REASONS`);
});

test("retryAfter is sent in SECONDS, and is never a hardcoded literal", () => {
  // The bug the first half pins: `retryAfterMinutes: 60` would have rendered an
  // hour's wait as "try again in 60 seconds".
  assert.ok(!/retryAfterMinutes/.test(fnSrc), "retryAfterMinutes is the wrong key AND the wrong unit");

  // ⚠️ THE SECOND HALF IS INVERTED FROM WHAT IT USED TO BE, and the inversion is
  // the finding. It used to require a literal — `fnSrc.match(/retryAfter:\s*(\d+)/)`
  // with "no numeric retryAfter found" — and read the digits to check the unit.
  // Both caps now COMPUTE the wait from the rows that will survive the rejection,
  // so there is no literal left and that assertion became unsatisfiable: it could
  // only pass while the overstatement it was written beside was still there. Same
  // class as the `.k-help__out` assertion CLAUDE.md records — a check that fails
  // when the code gets better is not a check.
  // A literal cannot be right here: both windows are ROLLING, so any constant is
  // a promise the endpoint cannot keep (the hourly branch sent a flat 3600 for
  // five rounds). The UNIT is pinned where it can be: handler.test.mjs executes
  // the function and asserts the actual seconds — 5 for the grace case, ~600 and
  // ~1800 for the settled ones.
  const literal = fnSrc.match(/retryAfter:\s*(\d+)/);
  assert.equal(literal, null,
    `retryAfter is hardcoded as ${literal && literal[1]} — both cap windows roll, so a constant is a wait the endpoint cannot honour`);
  assert.ok(/retryAfterFor\(/.test(fnSrc), "the wait is no longer computed by retryAfterFor()");
  // ⚠️ The grace case no longer produces a number at all — it is the AMBIGUOUS
  // case, and the function now sends the window rather than inventing a duration
  // for it (Codex, round 22). This used to assert `Math.ceil(GRACE_MS / 1000)`,
  // which is a line the redesign correctly deleted; the assertion followed it
  // rather than outliving it as a check that could only pass while the
  // understatement was there.
  assert.ok(/window: WINDOW_S/.test(fnSrc),
    "a refusal with no derivable wait must still carry its window");
});

test("usedRecords is sent as a list of the records actually used, not all of them", () => {
  // TWO bugs, and this assertion used to pin the second one as correct. The
  // first is real: `retryAfterMinutes`-style, a COUNT cannot satisfy FR-11's
  // "name what you drew on" because "3 records" is not checkable — the consumer
  // maps over this. The second is that the fix for it sent `facts.map(...)`,
  // every record on file, on every answer. That is the same defect already found
  // and fixed for `usedTopics`, and this test asserted the exact expression that
  // caused it, so fixing the function would have failed a test whose message
  // said the fix was wrong.
  assert.ok(!/usedRecords:\s*\w+\.length/.test(fnSrc), "usedRecords must not be a count");
  assert.ok(!/usedRecords:\s*facts\.map/.test(fnSrc),
    "usedRecords: facts.map(...) credits EVERY record on every answer — the usedTopics defect, in the half that was left behind");
  assert.ok(/recordIds[\s\S]{0,400}?recordIndex\(/.test(fnSrc),
    "usedRecords must be resolved from the model's record tags via recordIndex(), the way usedTopics is resolved from its ids");
});

test("a rate_limited payload shaped as the function sends it yields a usable wait", () => {
  const shaped = answerShape({ answer: null, reason: "rate_limited", retryAfter: 3600 });
  assert.equal(shaped.ok, false);
  assert.equal(shaped.reason, "rate_limited");
  assert.equal(shaped.retryAfter, 3600);
  assert.ok(shaped.notice.length > 0);
});

test("a success payload shaped as the function sends it keeps its records and topics", () => {
  const shaped = answerShape({
    answer: "Your auto policy renews on 12 March.",
    usedTopics: ["insurance"],
    usedRecords: ["Personal auto — renews: 12 March 2027"],
    reason: "answered",
  });
  assert.equal(shaped.ok, true);
  assert.deepEqual(shaped.topics, ["insurance"]);
  assert.deepEqual(shaped.records, ["Personal auto — renews: 12 March 2027"]);
  assert.equal(shaped.answer, "Your auto policy renews on 12 March.");
});

// ─────────────────────────────────────────────────────────────────────────────
// THE BILLING LINE. Between reserving the throttle slot and calling the model,
// nothing has been billed, so every exit must release the reservation — or a
// transient corpus/database failure eats the caller's hourly allowance AND the
// shared daily one, and the feature stays rate-limited after its dependency
// recovers. Two of the four pre-provider exits did not release; Codex found one.
//
// Asserted structurally rather than by eye: every such exit goes through
// `releaseAnd`, so a bare `unavailable(` in that region is the defect itself.
// ─────────────────────────────────────────────────────────────────────────────
test("every exit between reserving the slot and calling the model releases the reservation", () => {
  // The region runs from where the helper is DEFINED (which is where a slot
  // exists to release) to the provider call. The exit just above it —
  // `if (slotErr || !slot)` — is deliberately outside: the reservation itself
  // failed there, so there is nothing to give back.
  const helperAt = fnSrc.indexOf("const releaseAnd");
  const bill = fnSrc.indexOf("messages.create(");
  assert.ok(helperAt > 0, "releaseAnd is gone — the release rule has no single place to live");
  assert.ok(bill > helperAt, "could not locate the provider call after the helper — did the parse break?");

  // The helper's own body legitimately calls unavailable(); everything else must
  // go through the helper.
  const helperEnd = fnSrc.indexOf("};", helperAt) + 2;
  const checked = fnSrc.slice(helperEnd, bill);

  const bare = [...checked.matchAll(/return\s+unavailable\(\s*"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(bare, [],
    `these pre-provider exits return without releasing the reservation: ${JSON.stringify(bare)} — ` +
    `use releaseAnd(...) instead, or the caller pays an hour of quota for a failure that cost nothing`);

  assert.ok(/releaseAnd\(/.test(checked), "nothing in the region calls releaseAnd — did the parse break?");
});

test("past the model call, ONLY a provider HTTP error releases the reservation", () => {
  // This test used to say "nothing after the model call releases", which was too
  // coarse and asserted a wrong rule as if it were right. The line is not the
  // call, it is whether the provider BILLED:
  //
  //   · an HTTP-status error (bad key, unknown model, exhausted credit, 429,
  //     529) is a REJECTED request — no tokens, no charge — so the reservation
  //     goes back, or the caller pays an hour of quota for the provider's
  //     refusal, and 400 such failures take the desk down for everyone;
  //   · a connection error or timeout carries no status, and the request may
  //     have been served with the response lost, so billing is UNKNOWN and the
  //     row stays;
  //   · max_tokens, a refusal, an empty answer and a trailer-only reply all
  //     produced output. Billed. The row stays.
  const bill = fnSrc.indexOf("messages.create(");
  assert.ok(bill > 0, "could not locate the provider call");
  const after = fnSrc.slice(bill);

  const releases = [...after.matchAll(/releaseAnd\(/g)];
  assert.equal(releases.length, 1, `expected exactly one post-call release, found ${releases.length}`);

  // It must be the status-guarded one, not just any release that happens to sit
  // in the catch.
  const guard = after.slice(0, releases[0].index);
  assert.ok(/status[\s\S]{0,200}typeof status === "number"/.test(guard),
    "the post-call release is not guarded by a provider HTTP status — a billed failure would refund quota");

  // The BILLED outcomes must each still return without releasing.
  //
  // ⚠️ INVERTED, after this loop failed on a change that only ADDED A LOG LINE.
  // It used to carry one regex per exit, each pinned to that exit's exact
  // surrounding syntax (`/stop_reason[\s\S]{0,120}?return .../`, `/if \(!answer\)
  // return .../`). Inserting a `console.error` between `stop_reason` and its
  // `return` pushed the window past 120 chars and turned the two one-liners into
  // blocks, so all three patterns missed and the test failed closed — correctly,
  // but on a change that broke nothing.
  //
  // The brittleness ran the other way too, and that is the real reason for the
  // rewrite: a per-exit pattern list cannot see an exit nobody wrote a pattern
  // for, so a FOURTH billed outcome added later would have been silently
  // unchecked — the enumeration failure this repo has now hit on
  // `privilege.test.mjs`, `BACK_ELIGIBLE` and `check-keep-back-routes.mjs`.
  // So: find EVERY `"incomplete"` return past the call and check all of them.
  const incompletes = [...after.matchAll(/return (\w+)\("incomplete"\)/g)];
  assert.equal(incompletes.length, 3,
    `expected 3 billed-outcome exits past the provider call, found ${incompletes.length}. ` +
    "If a path was ADDED, confirm it keeps the reservation (output was generated, " +
    "so it is billed) and raise this count deliberately. If one VANISHED, a billed " +
    "non-answer is now rendering as something other than the quiet notice.");
  for (const m of incompletes) {
    assert.equal(m[1], "unavailable",
      `a billed outcome returns via ${m[1]}(...) — output was generated, so the reservation must stand`);
  }

  // And no raw delete sneaking past the helper.
  assert.ok(!/help_queries"\)\s*\.delete\(/.test(after),
    "a raw delete after the model call bypasses the one place this rule is stated");
});

test("neither cap reports a wait it cannot derive — it reports the WINDOW instead", () => {
  // ⚠️ REWRITTEN FOR THE THIRD TIME, and the rewrite is the point. This test has
  // tracked one mechanism through three failures: a flat 3600 on the daily cap
  // (understating a 24h window), omitting the number (which the view read as
  // "tomorrow", overstating), and a five-second grace (understating by up to an
  // hour on 20 real asks inside it). `global.md` -> Review Rounds Have to
  // Terminate: the third failure is a redesign. The function now sends
  // `retryAfter` ONLY when it is derived from settled rows, and `window`
  // otherwise — mutually exclusive — and the view has wording true across the
  // whole of a window. So what this asserts is the PAIRING, not a number.
  for (const [label, needle, win] of [
    ["hourly", 'scope: "client"', "3600"],
    ["daily", 'scope: "shared"', "86_400"],
  ]) {
    const at = fnSrc.indexOf(needle);
    assert.ok(at > 0, `could not locate the ${label} refusal — did the parse break?`);
    const branch = fnSrc.slice(Math.max(0, at - 600), at + 300);
    assert.ok(new RegExp(`WINDOW_S = ${win}`).test(branch),
      `the ${label} cap does not carry its own window`);
    assert.ok(/\{ retryAfter: wait\.seconds \} : \{ window: WINDOW_S \}/.test(branch),
      `the ${label} cap does not pair a derived retryAfter with a window fallback — ` +
      "one or the other must always be sent, or the view has nothing true to say");
  }
  // And the daily branch still derives from the 24-hour window, not the hour.
  const at = fnSrc.indexOf("DAILY_TOTAL_CAP) {");
  const branch = fnSrc.slice(at, fnSrc.indexOf("\n  }", at));
  assert.ok(/86_400_000|86400000/.test(branch),
    "the daily cap does not derive its wait from the 24-hour window");
});

// ─────────────────────────────────────────────────────────────────────────────
// index.ts — THE ONE FILE NOTHING CAN EXECUTE, so the only gate it can have is
// a source scrape. It imports `jsr:` and `npm:` specifiers, so `node --test`
// cannot load it, and handler.test.mjs injects fakes for everything it wires.
// Review round 5 measured the consequence: reverting `maxRetries` to 1, deleting
// the corpus-fetch timeout, and un-pinning the supabase-js import EACH passed
// the entire suite. Every invariant below is one a previous round established at
// cost; a scrape is weak, but a weak gate on an unexecutable file beats none.
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ CODE ONLY. The first version of these tests scanned the raw file and the
// blanket `maxRetries: [1-9]` assertion matched the COMMENT that explains why
// `maxRetries: 1` was wrong — a scrape tripping over its own documentation. Any
// source scrape that asserts the ABSENCE of a pattern has to ignore comments, or
// writing down the defect reintroduces it. (schema.test.mjs carries the same
// helper for the same reason; duplicated rather than shared because these two
// files have no module between them and a third file in this directory would
// need its own manifest story.)
//
// ⚠️ KNOWN LIMIT: a REGEX LITERAL containing `/*` — e.g. `.replace(/\/*$/, "")`,
// a plausible trailing-slash trim — opens a block comment that runs to end of
// file, because this does not track regex-literal context (telling `/` as
// division from `/` as a regex start needs real lexing). It FAILS CLOSED: three
// of the index.ts scrapes then fail on correct code, with messages naming the
// wrong cause ("the Anthropic client must be built with maxRetries: 0"). If that
// happens, the scrape is wrong, not the code. Measured by review round 6; a lone
// quote or backtick inside a regex literal was tried and does not break it.
function codeOnly(src) {
  let out = "", i = 0, q = null;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (q) {
      out += c;
      if (c === "\\") { out += d ?? ""; i += 2; continue; }
      if (c === q) q = null;
      i++; continue;
    }
    if (c === '"' || c === "'" || c === "`") { q = c; out += c; i++; continue; }
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    out += c; i++;
  }
  return out;
}
const idxSrc = codeOnly(readFileSync(join(here, "index.ts"), "utf8"));

test("index.ts: one reservation buys exactly one provider call", () => {
  // maxRetries: 1 sent two billable generations against one reserved row, so the
  // throttle undercounted spend by up to 2x — the bypass the reservation exists
  // to prevent. It also doubled the worst case to ~121s against a 150s limit.
  assert.match(idxSrc, /new Anthropic\(\{[^}]*maxRetries:\s*0\b/,
    "the Anthropic client must be built with maxRetries: 0");
  assert.ok(!/maxRetries:\s*[1-9]/.test(idxSrc), "a non-zero maxRetries reintroduces the double-spend");
});

test("index.ts: the corpus fetch is bounded", () => {
  // This fetch runs AFTER the throttle row is inserted. A hung Pages response
  // held that reservation until the 150s platform timeout with nothing to
  // release it — pure loss to the client, since nothing was billed.
  assert.match(idxSrc, /help-guide\.json[\s\S]{0,400}?AbortSignal\.timeout\(/,
    "the corpus fetch must carry an AbortSignal.timeout");
});

test("index.ts: server dependencies are pinned, not floating", () => {
  // The file argues this itself four lines above the import, and the Anthropic
  // SDK beside it was already pinned while supabase-js was `@2`.
  //
  // ⚠️ THE FIRST VERSION OF THIS TEST WAS VACUOUS IN THREE WAYS. It matched
  // `from\s+"(jsr|npm):(@[^"]+)"` — double quotes only, a `from` clause only, and
  // a SCOPED package only — so it examined ZERO specifiers against single quotes
  // (`'jsr:@supabase/supabase-js@2'`), an unscoped package (`npm:dayjs`) or a
  // side-effect import (`import "jsr:@std/dotenv/load"`). Converting the two real
  // imports to single quotes with `@2` — the exact mutation this test was written
  // to catch — left it green, with nothing examined and nothing asserted.
  // Measured. So: every quoting style, with or without `from`, scoped or not, AND
  // a non-vacuity floor, because a scrape that matches nothing passes.
  const specs = [...idxSrc.matchAll(/(?:from\s*)?["'`](jsr|npm):([^"'`]+)["'`]/g)]
    .map(([, reg, spec]) => `${reg}:${spec}`);
  assert.ok(specs.length >= 3,
    `only ${specs.length} jsr:/npm: specifiers found — this scrape has gone vacuous: ${JSON.stringify(specs)}`);

  // A bare type/side-effect import of edge-runtime.d.ts is exempt: it carries no
  // code, and the deployed notify-enhancement has the identical line, so pinning
  // it here would diverge from the function that already works. deno lint still
  // reports it, which is the honest place for it.
  const floating = specs.filter((s) =>
    !/@\d+\.\d+\.\d+/.test(s) && !s.includes("functions-js/edge-runtime"));
  assert.deepEqual(floating, [],
    `unpinned server dependency specifier(s): ${JSON.stringify(floating)}`);
});

test("index.ts: hasKeys is decided before any client is constructed", () => {
  // handler.ts documents hasKeys as "checked before anything else". It was not:
  // `admin: createClient(...)` evaluated as an argument, so an empty URL or
  // service key threw inside createClient and the caller got a bare 500 with no
  // CORS headers, no JSON body and no `where` log line — instead of FR-17's one
  // quiet notice, and with nothing for owner-gate step 8 to read.
  const hasKeysAt = idxSrc.search(/const HAS_KEYS\s*=/);
  assert.ok(hasKeysAt > 0, "HAS_KEYS must be computed at module scope");
  const serveAt = idxSrc.search(/Deno\.serve\(/);
  assert.ok(hasKeysAt < serveAt, "HAS_KEYS must be computed before Deno.serve");
  // ⚠️ NO createClient MAY BE CALLED OUTSIDE THE HAS_KEYS GUARD AT ALL. The first
  // version of this assertion only rejected the literal text `admin: createClient(`,
  // so three rewrites restored the original 500 with the suite green: an
  // unguarded module-scope `const adminClient = createClient(...)`, an IIFE in the
  // deps literal, and `const HAS_KEYS = true`. Measured by executing each one.
  // So: every createClient call site must sit on a line that mentions HAS_KEYS,
  // and HAS_KEYS must be derived from the secrets rather than written.
  assert.match(idxSrc, /const HAS_KEYS\s*=\s*Boolean\(/,
    "HAS_KEYS must be derived from the secrets with Boolean(...), not assigned a literal");
  // ⚠️ THE EXACT SHAPE, not a proximity test — and this is the SECOND time this
  // assertion was too weak. A per-line check reported both real call sites as
  // unguarded (each spans lines). A 240-char preceding-context window then let two
  // of the three known defeats straight through, because `const HAS_KEYS =
  // Boolean(...)` sits directly above the admin client, so the window found the
  // string "HAS_KEYS" and called an UNGUARDED call guarded. Proximity to a
  // declaration is not a guard. Both measured.
  //
  // So this pins the shape that is known safe and fails on any deviation. That is
  // deliberately brittle: a refactor here must re-establish the property on
  // purpose rather than inherit a pass. The file cannot be executed under
  // `node --test`, so shape is all a gate can check.
  const sites = [...idxSrc.matchAll(/\bcreateClient\(/g)].map((m) => m.index);
  assert.equal(sites.length, 2,
    `expected exactly 2 createClient call sites (the guarded admin client and the per-request ` +
    `callerClient), found ${sites.length} — a new one needs its own guard and its own line here`);

  // 1. The admin client is the true branch of a HAS_KEYS ternary, and nothing else.
  assert.match(idxSrc, /const adminClient\s*=\s*HAS_KEYS\s*\?\s*createClient\(/,
    "adminClient must be the true branch of a HAS_KEYS ternary — an unguarded " +
    "`const adminClient = createClient(...)` throws on a blank key before handle() runs");

  // 2. Nothing constructs a client inside the deps literal. An IIFE there restores
  //    the original bare-500 defect byte for byte while every text match still holds.
  const depsBlock = idxSrc.slice(idxSrc.search(/Deno\.serve\(/));
  assert.ok(!/createClient\(/.test(depsBlock),
    "no createClient may appear after Deno.serve( — arguments are evaluated before handle() " +
    "can reach its hasKeys check, which is the whole defect");

  // 3. The deps literal uses the guarded binding by name.
  assert.match(depsBlock, /admin:\s*adminClient\b/, "deps.admin must reference the guarded binding");
});

// ─────────────────────────────────────────────────────────────────────────────
// THE MODEL TOGGLE'S WIRING IN index.ts
//
// ⚠️ A SOURCE SCAN, AND THAT LIMIT IS THE REASON IT EXISTS. index.ts imports
// `jsr:`/`npm:` specifiers Node cannot resolve, so nothing here EXECUTES it —
// which is the exact condition that let seven of eight behaviour-breaking edits
// survive this feature's original suite. handler.test.mjs proves the resolver and
// proves what reaches `messages.create`; neither can see whether index.ts ever
// hands the secret over. Only a scan can, and a scan is all this claims to be.
// ─────────────────────────────────────────────────────────────────────────────
test("index.ts reads HELP_MODEL from the environment", () => {
  assert.ok(/Deno\.env\.get\(\s*"HELP_MODEL"\s*\)/.test(idxSrc),
    "index.ts does not read the HELP_MODEL secret, so the dashboard toggle does nothing");
});

test("index.ts passes HELP_MODEL into the handler's deps", () => {
  // Reading the env and then not injecting it is a silent no-op: the handler
  // falls back to the default and logs nothing, because nothing was rejected.
  assert.ok(/helpModel:\s*HELP_MODEL\b/.test(idxSrc),
    "HELP_MODEL is read but never injected — the toggle would be silently inert");
});

test("HELP_MODEL is not folded into HAS_KEYS", () => {
  // A missing model is a working default, not a missing secret. Conflating them
  // would take the desk down over a setting that is correct when absent — the
  // Boolean(...) above is what turns a missing secret into FR-17's notice.
  // Scoped to the declaration itself, not the file: HELP_MODEL legitimately
  // appears elsewhere in index.ts, so a whole-file check could never fail.
  const at = idxSrc.search(/const HAS_KEYS\s*=/);
  assert.ok(at > 0, "HAS_KEYS must be computed at module scope");
  const decl = idxSrc.slice(at, idxSrc.indexOf(";", at) + 1);
  assert.ok(!/HELP_MODEL/.test(decl), "an unset HELP_MODEL must not make hasKeys false");
});

test("the provider call carries no hardcoded model literal", () => {
  // Belt for the one mutation that defeats every resolver test: reverting the
  // call site to a literal while leaving resolveModel in place and passing.
  const call = fnSrc.slice(fnSrc.indexOf("anthropic.messages.create("));
  const body = call.slice(0, call.indexOf("});"));
  assert.ok(!/model:\s*["'`]/.test(body),
    "model is a literal at the call site — the HELP_MODEL toggle is bypassed");
  assert.ok(/^\s*model,\s*$/m.test(body), "the resolved `model` is not passed to messages.create");
});

// ─────────────────────────────────────────────────────────────────────────────
// THE API KEY FALLBACK'S WIRING IN index.ts
//
// ⚠️ A SOURCE SCAN, AND THAT LIMIT IS WHY IT EXISTS — the same reasoning as the
// model toggle above. handler.test.mjs EXECUTES resolveSupabaseKey and proves
// every branch; nothing there can see whether index.ts calls it, or with the
// arguments in the order the precedence depends on. Only a scan can.
// ─────────────────────────────────────────────────────────────────────────────

// Both functions resolve their keys the same way, so each check runs on both.
const keySources = {
  "help-ask": idxSrc,
  "notify-enhancement":
    codeOnly(readFileSync(join(here, "../notify-enhancement/index.ts"), "utf8")),
};
function testEachFunction(name, check) {
  for (const [fn, source] of Object.entries(keySources)) {
    test(`${fn}: ${name}`, () => check(source));
  }
}

testEachFunction("index.ts reads both generations of API key variable", (idxSrc) => {
  // The new names are PLURAL. A singular spelling reads as absent, which makes
  // HAS_KEYS false at the cutover — the quiet death this fallback exists to stop.
  for (const name of [
    "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY",
    "SUPABASE_SECRET_KEYS", "SUPABASE_PUBLISHABLE_KEYS",
  ]) {
    assert.ok(
      new RegExp(`Deno\\.env\\.get\\(\\s*"${name}"\\s*\\)`).test(idxSrc),
      `index.ts does not read ${name}`);
  }
  // And not the singular forms, which are not what the platform injects.
  for (const wrong of ["SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY"]) {
    assert.ok(
      !new RegExp(`Deno\\.env\\.get\\(\\s*"${wrong}"\\s*\\)`).test(idxSrc),
      `index.ts reads ${wrong}, which the platform does not set — the plural ` +
      `${wrong}S is the real variable`);
  }
});

testEachFunction("both keys go through resolveSupabaseKey, KEY SET argument FIRST", (idxSrc) => {
  // ⚠️ THE ARGUMENT ORDER IS THE DECISION, AND THIS IS THE ONLY GATE ON IT.
  // Swapping the two arguments inverts the precedence and EVERY executed
  // resolver test still passes, because the resolver itself is unchanged.
  // It shipped the wrong way round once already (Codex #286, P1): legacy keys
  // are deactivated rather than deleted, so the legacy variable probably keeps
  // its rejected value and a legacy-first resolver would never fall through --
  // leaving the fallback inert and the desk dying quietly on a date anyway.
  const pairs = [
    ["SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"],
    ["SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"],
  ];
  const calls = [...idxSrc.matchAll(/resolveSupabaseKey\(([\s\S]*?)\)\s*;/g)].map((m) => m[1]);
  assert.equal(calls.length, 2,
    `expected exactly 2 resolveSupabaseKey call sites, found ${calls.length}`);
  for (const [keySet, legacy] of pairs) {
    const call = calls.find((c) => c.includes(legacy) && c.includes(keySet));
    assert.ok(call, `no resolveSupabaseKey call pairs ${keySet} with ${legacy}`);
    assert.ok(call.indexOf(keySet) < call.indexOf(legacy),
      `${legacy} is passed before ${keySet} -- that inverts the precedence. A ` +
      `deactivated legacy key is still PRESENT, so legacy-first never falls ` +
      `through and the fallback is inert; see resolveSupabaseKey in handler.ts`);
  }
});

testEachFunction("the resolver is not bypassed for either key", (idxSrc) => {
  // A bare `?? ""` read back into SERVICE_KEY/ANON_KEY restores the original
  // behaviour with the resolver still present and every other assertion green.
  for (const binding of ["SERVICE_KEY", "ANON_KEY"]) {
    const decl = new RegExp(`const ${binding}\\s*=\\s*([^;]+);`).exec(idxSrc);
    assert.ok(decl, `${binding} must be declared at module scope`);
    assert.ok(!/Deno\.env\.get/.test(decl[1]),
      `${binding} reads the environment directly, bypassing the fallback — ` +
      `it must come from a resolveSupabaseKey result`);
  }
});

test("help-ask: HAS_KEYS still decides, from both resolved keys", () => {
  const at = idxSrc.search(/const HAS_KEYS\s*=/);
  const hk = idxSrc.slice(at, idxSrc.indexOf(";", at) + 1);
  for (const binding of ["SERVICE_KEY", "ANON_KEY"]) {
    assert.ok(hk.includes(binding), `HAS_KEYS no longer depends on ${binding}`);
  }
});

testEachFunction("the key-source log carries a cause, never a key", (idxSrc) => {
  // These lines are emitted from inside the safety boundary, so the rule is the
  // same as `where: "answer"`: a cause, never content. A key value in a log is a
  // credential in a log.
  // ⚠️ SCOPED TO THE EMITTING LOOP, brace-matched — not a character window. The
  // first version took 400 chars either side of the marker and FAILED on this
  // repo's own correct code, because `const SERVICE_KEY = SECRET.key;` sits just
  // above and legitimately names both a binding and `.key`. A neighbourhood is
  // not a scope; this file records that defect five times already.
  const at = idxSrc.indexOf('where: "keys"');
  assert.ok(at > 0, "the key-source log line is gone");
  const forAt = idxSrc.lastIndexOf("for (", at);
  assert.ok(forAt > 0, "the key-source log is not inside a loop any more");
  let depth = 0, end = -1;
  for (let i = idxSrc.indexOf("{", forAt); i < idxSrc.length; i++) {
    if (idxSrc[i] === "{") depth++;
    else if (idxSrc[i] === "}" && --depth === 0) { end = i + 1; break; }
  }
  assert.ok(end > forAt, "could not delimit the key-source loop");
  const loop = idxSrc.slice(forAt, end);
  assert.ok(/source/.test(loop), "the log must name which variable answered");
  assert.ok(/keySetProblem/.test(loop),
    "the log must distinguish an ABSENT key set from an UNREADABLE one -- " +
    "\"create a secret key\" and \"fix the malformed dictionary\" are different " +
    "actions, and FR-17 renders both as the same notice");
  // Gated on the DESIRED end state, not on the deprecated one: silence must mean
  // "already on the supported credential". Keying it on !== "legacy" would go
  // quiet for a malformed key set with no legacy fallback, which is the worst
  // state of all.
  assert.ok(/!==\s*"keyset"/.test(loop),
    "the log must fire whenever the new key set did not answer cleanly");
  assert.ok(!/\br\.key\b|SERVICE_KEY|ANON_KEY/.test(loop),
    "the key-source log references a key VALUE — log the source, never the key");
});

// ─────────────────────────────────────────────────────────────────────────────
// CLAUDE.md'S CLAIMS ABOUT THE KEY RESOLVER, GATED MECHANICALLY
//
// ⚠️ THREE CONSECUTIVE REVIEW ROUNDS ON THIS CHANGE FOUND THE DOCUMENTATION,
// NOT THE CODE. CLAUDE.md records exactly this for PR #256 (rounds 23-27: ten
// findings, nine of them a sentence claiming more than it could) and the
// conclusion it drew — "prose that nothing checks is the least reliable artefact
// in the repo … the answer that finally worked was to gate the claims
// mechanically" — was available the whole time and not applied here until the
// third round. These two assertions are that gate.
//
// They check the two claims an operator ACTS on: the signature a maintainer
// would copy for a new call site, and which way round the boot log reads.
// ─────────────────────────────────────────────────────────────────────────────

// "The project's CLAUDE.md" is CLAUDE.md plus the `.main/` files its index names
// (claude.directives `.main/REPO_RULES.md` section 10); the key resolver's record
// lives in `.main/HELP-DESK.md`, so read them all.
const repoRoot = join(here, "../../..");
const claudeMd = [readFileSync(join(repoRoot, "CLAUDE.md"), "utf8")]
  .concat(readdirSync(join(repoRoot, ".main"))
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => readFileSync(join(repoRoot, ".main", f), "utf8")))
  .join("\n");

test("CLAUDE.md documents resolveSupabaseKey's REAL parameter order", () => {
  // Codex #286: the record said `(legacyRaw, keySetRaw, keyName)` after the flip.
  // A maintainer following it for another call site would try to JSON.parse the
  // legacy JWT and then use the whole key-set JSON string as the fallback key,
  // breaking every request whenever both variables exist.
  const decl = /export function resolveSupabaseKey\(([\s\S]*?)\):/.exec(fnSrc);
  assert.ok(decl, "resolveSupabaseKey's declaration is no longer parseable here");
  const real = decl[1]
    .split(",")
    .map((p) => (p.split(":")[0] || "").trim())
    .filter(Boolean);
  assert.deepEqual(real, ["keySetRaw", "legacyRaw", "keyName"],
    "the resolver's parameters changed — update this assertion AND CLAUDE.md together");

  const documented = [...claudeMd.matchAll(/`resolveSupabaseKey\(([^`)]*)\)`/g)]
    .map((m) => m[1].split(",").map((x) => x.trim()).filter(Boolean));
  assert.ok(documented.length > 0, "CLAUDE.md no longer documents the signature");
  for (const sig of documented) {
    assert.deepEqual(sig, real,
      `CLAUDE.md documents resolveSupabaseKey(${sig.join(", ")}) but the real ` +
      `order is (${real.join(", ")}) — a maintainer copying it would parse the ` +
      `legacy JWT as JSON and use the key-set string as a key`);
  }
});

test("CLAUDE.md states the boot log's gate the way index.ts actually gates it", () => {
  // Codex #286: after the flip, CLAUDE.md (in two places) still said a line meant
  // the cutover had SUCCEEDED. It means the opposite — the key is still resolving
  // from the deprecated variable. An operator reading it would take a deprecation
  // warning as proof of migration and sail past the end-2026 deadline, which is
  // the exact failure this change exists to prevent.
  const gate = /r\.source\s*!==\s*"([a-z]+)"/.exec(idxSrc);
  assert.ok(gate, "index.ts no longer gates the key-source log on r.source");
  const real = gate[1];
  assert.equal(real, "keyset",
    "the log gate moved off `keyset` — silence must mean 'the key set answered', " +
    "never merely 'not legacy', or a malformed key set with no fallback goes quiet");

  // ⚠️ SCOPED TO THE PHRASE THAT MAKES THE CLAIM, not to the whole file. CLAUDE.md
  // also contains `source !== "legacy"` as the example of what NOT to key on, so a
  // bare containment check would pass even with the code flipped — vacuous, which
  // is the defect this file records five times over.
  const claims = [...claudeMd.matchAll(/gated on `source !== "([a-z]+)"`/g)].map((m) => m[1]);
  assert.ok(claims.length >= 2,
    `CLAUDE.md should state the gate where it describes the log and in the ` +
    `where-stage list; found ${claims.length} statement(s)`);
  for (const c of claims) {
    assert.equal(c, real,
      `CLAUDE.md says the log is gated on source !== "${c}" but index.ts gates ` +
      `on "${real}" — the two readings are opposites, and the wrong one tells an ` +
      `operator a deprecation warning is proof of a successful cutover`);
  }
});
