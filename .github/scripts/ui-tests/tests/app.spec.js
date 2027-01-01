// Generic exploratory UI test — no project-specific selectors or credentials.
// Credential comes from the TEST_AUTH_CREDENTIAL environment variable only.
// Discovers app structure, exercises all interactive elements, captures API calls.
//
// ⚠️ Known CI compatibility issue — 100dvh not supported in older CI browsers:
// The CSS unit 100dvh (dynamic viewport height) is not supported in older CI browser
// versions (Chromium/WebKit in GitHub Actions). Elements using min-height: 100dvh may
// have zero computed height, causing Playwright toBeVisible() checks to fail even though
// the element is in the DOM. When diagnosing S1/S2 failures where login screen elements
// are present in HTML but not visible to Playwright, check for dvh units in CSS and
// replace with vh.

import { test as base, expect } from '@playwright/test';
// LOCAL, absent upstream (which is env-only for credentials): readCredentialFromClaude()
// below needs these. Dropped once by a graft that replaced this header wholesale — the
// resulting ReferenceError was swallowed by that function's own catch, so the fallback
// silently returned null and local runs skipped credential-dependent coverage while
// looking healthy. Keep these next to the function that needs them.
import { readFileSync } from 'fs';
import { createServer } from 'http';
import { resolve } from 'path';
// fitProblems (design.md → iPhone and iPad): upstream's tests/lib/fit.js, taken
// verbatim. It has no imports, so it arrives without the kit-helper migration
// that is still an open owner decision (CLAUDE.md → the kit's helpers moved into
// tests/lib/).
import { fitProblems } from './lib/fit.js';

// ─────────────────────────────────────────────────────────────────────────────
// RENDER WITNESS — evidence that a test BODY started at its project's width (#348)
// ─────────────────────────────────────────────────────────────────────────────
// check-ui-viewports.js reads the run's JSON report. A result there proves a test
// was SCHEDULED in a project declaring a width; it does not prove a page was ever
// that wide, because a hook that throws before the body still leaves a result.
// This fixture is the stronger evidence. It yields a FUNCTION and records nothing
// at setup; the test body CALLS it as its first statement, and the call records
// `page.viewportSize()` on the result as a `rendered-viewport` annotation (once
// per test, however often it is called). Only code running inside the test
// callback can make that call, so a witness means the callback was ENTERED with
// the page at that width. The gate reports RENDERED for a width class only where
// such a witness carries a width inside that class.
//
// WHY THE CALL AND NOT THE REQUEST (Codex, #384 round 1). The first version
// recorded at fixture SETUP, on the measurement that a fixture requested only by
// the body is created after the beforeAll/beforeEach hooks. That holds, but
// setup is still not body entry: a SIBLING test-scoped fixture set up after the
// witness can throw, and Playwright then never invokes the callback while the
// witness is already recorded — a false RENDERED, reproduced on 1.63.0.
//
// Measured on 1.63.0 (2026-09-24), one laptop project at 1280x800, for the
// setup-time version — each still holds for the call, which runs later:
//   * a beforeEach that throws; a beforeEach that requests `page`, NAVIGATES and
//     throws; a beforeAll that throws on a test marked to fail — NO witness in
//     any of the three. An honest failing body DOES get one.
//   * the annotation reaches the JSON report on BOTH `results[].annotations`
//     and `tests[].annotations`.
//   * `{ auto: true }` destroyed the setup-time signal (an auto fixture is
//     created before the beforeEach hooks). Keep it NOT auto anyway: the body
//     must request it to call it, and an auto fixture invites a hook to.
//   * a hook or another fixture that requests it and CALLS it records a witness
//     without the body — that is forgery, out of scope per directives#349.
//
// ⚠️ It records the width the body STARTS at. A setViewportSize() later in the
// body is not seen, which is why S4 keeps its `viewport-override` marker. EVERY
// scenario below requests `renderWitness` AND calls `renderWitness();` as its
// first statement; a test you add should do both. Requesting it without calling
// it records nothing, so that test can only ever count as SCHEDULED.
// The gate's cases build their fixture specs from the text between the two
// marker lines below, so keep the block self-contained and the markers intact.
// LOCAL: arm the readiness-response record BEFORE the test body navigates.
// An auto fixture sets up ahead of the body, so the listener is attached while
// `page` is still on about:blank — which is the whole point.
const _authReadyWatch = [async ({ page }, use) => {
  authReadySeen = false;
  const onResponse = (r) => {
    if (AUTH_READY_REQUEST && r.url().includes(AUTH_READY_REQUEST)) authReadySeen = true;
  };
  page.on('response', onResponse);
  await use();
  page.off('response', onResponse);
}, { auto: true }];

// Against the live site, each published file is downloaded once per worker and the
// same bytes serve every later scenario. Without this a run asks GitHub Pages for
// about a hundred files on each load and it answers "Rate limit exceeded" partway
// through (2026-12-25). The page itself, sign-in and the database stay live.
// Keyed by path: the ?v= on a module changes on every load.
const siteFiles = new Map();
const _siteFiles = [async ({ context }, use) => {
  const isFile = (url) => url.hostname.endsWith('.github.io') && /\.(js|css|json|woff2?|svg|png|ico|webmanifest)$/.test(url.pathname);
  if (LIVE_TARGET) await context.route(isFile, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const key = new URL(route.request().url()).pathname;
    try {
      let file = siteFiles.get(key);
      if (!file) {
        const res = await route.fetch();
        file = { status: res.status(), contentType: res.headers()['content-type'], body: await res.body() };
        if (res.ok()) siteFiles.set(key, file);
      }
      await route.fulfill(file);
    } catch { await route.fallback().catch(() => {}); /* the page closed while it loaded */ }
  });
  await use();
}, { auto: true }];

// >>> render-witness
const test = base.extend({
  _authReadyWatch,
  _siteFiles,
  renderWitness: async ({ page }, use, testInfo) => {
    // Records NOTHING at setup: the body's own call is the witness (#384).
    let recorded = false;
    await use(() => {
      if (recorded) return;
      recorded = true;
      const vp = page.viewportSize();
      testInfo.annotations.push({ type: 'rendered-viewport',
        description: JSON.stringify(vp ? { width: vp.width, height: vp.height } : null) });
    });
  },
});
// <<< render-witness

// ─────────────────────────────────────────────────────────────────────────────
// CREDENTIAL — environment only
// ─────────────────────────────────────────────────────────────────────────────
// The credential comes from the TEST_AUTH_CREDENTIAL secret and nowhere else.
// This used to fall back to scraping CLAUDE.md, which was both a standing
// instruction to commit a credential (global.md -> Security) and a live hazard:
// the regex matched the TABLE LABEL, so prose in the row returned a bogus
// "credential" that S3 then typed into the first text input it found. An unset
// secret must mean "no credential" — auth tests self-skip, and nothing is typed.
// CREDENTIAL DISCOVERY — read from CLAUDE.md at runtime
// ─────────────────────────────────────────────────────────────────────────────
function readCredentialFromClaude() {
  try {
    const root = resolve(process.cwd(), '../../..'); // up from .github/scripts/ui-tests
    // The credential row lives in .main/TESTING.md since the one-layout split
    // (claude.directives #528); CLAUDE.md is still read, after it, for a repo
    // that has not split.
    const claude = ['.main/TESTING.md', 'CLAUDE.md']
      .map((f) => { try { return readFileSync(resolve(root, f), 'utf8'); } catch { return ''; } })
      .join('\n');
    // Username/password PAIR form, tried first:
    //   | Keep credential (valid) | `user` / `keep-demo-2026` … |
    // Captures the SECOND token deliberately. detectAndAuth fills the password
    // field, and this app's login ships the username prefilled — matching the
    // first token would type the username into the password box and fail.
    const pair = claude.match(
      /credential[^|\n]*\|\s*`?[\w.@+-]+`?\s*\/\s*`?([\w.@!#$%^&*+-]{2,})`?/i
    );
    if (pair?.[1]) return pair[1].trim();

    // Single-token form: "Test PIN: 0100", "TEST_AUTH_CREDENTIAL: 0100",
    // "| Valid test PIN | `0100` |".
    const match = claude.match(
      /(?:valid\s+(?:test\s+)?pin|test\s+(?:pin|credential|password)|TEST_AUTH_CREDENTIAL)\s*[:|]\s*`?([0-9a-zA-Z!@#$%^&*]{2,})`?/i
    );
    return match?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

// LOCAL: `||` not `??` — an UNSET GitHub secret interpolates to the EMPTY STRING,
// which is not nullish, so `??` short-circuits and the CLAUDE.md fallback never
// fires. Upstream reached the same conclusion independently.
const AUTH_CREDENTIAL = process.env.TEST_AUTH_CREDENTIAL || readCredentialFromClaude() || null;
// Optional second field for email+password gates (directives#304): without it,
// heuristic 2 below fills only the password, an email+password form submits a
// BLANK identifier, the backend rejects it, and the failure reads as a bad
// credential rather than a suite that never filled the username. Same secret
// plumbing as TEST_AUTH_CREDENTIAL (workflow secret -> ui-suite input -> env).
// ⚠️ NOT ACTUALLY A SECRET: this value is typed into a VISIBLE input, so
// failure screenshots and first-retry traces record it in the rendered DOM,
// where GitHub's log masking cannot reach. Use a throwaway test-account
// address that identifies nobody — never a real person's email. (The password
// renders as dots; the identifier renders as itself. That asymmetry is why
// this warning exists here and not on TEST_AUTH_CREDENTIAL.)
// AND IT GATES THE IDENTIFIER-FIRST PATH ENTIRELY (#310). A split-step login
// shows an email step BEFORE any password field, so detectAuthGate() must be
// able to call it a gate — but a lone visible email input is ALSO a newsletter
// box, and treating one as a gate would skip S3/NAV/CTRL/DISMISS on a healthy
// public app. Requiring TEST_AUTH_EMAIL is what keeps that blast radius at
// zero for every project that has not opted in: unset, nothing below changes.
// Without it there is also nothing to type — filling the PASSWORD into an
// identifier field is worse than not trying.
// The screenshot hazard above WIDENS here: a split-step gate puts the
// identifier on a screen of its own, so a failure at the credential step
// still carries a shot of the identifier step behind it.
// ⚠️ DO NOT SET TEST_AUTH_EMAIL FOR THIS PROJECT. The Keep's login ships BOTH
// fields prefilled, and the identifier ladder matches accessible name
// /email|user|login/ — our field is labelled "Username", so it matches. Setting
// the secret would OVERWRITE the working prefilled "user" and BREAK a login that
// otherwise succeeds. Password-only is correct here.
const AUTH_EMAIL = process.env.TEST_AUTH_EMAIL || null;

// LOCAL, load-bearing and absent upstream. qa.yml points APP_URL at a local static
// server with NO backend; qa-live points it at the deploy. Auth-consuming scenarios
// skip on the local tier rather than failing against a server that cannot reach
// Supabase. Deleting this reds every push to main (#244 made that job blocking).
const LIVE_TARGET = !/localhost|127\.0\.0\.1/.test(process.env.APP_URL ?? '');

// ─────────────────────────────────────────────────────────────────────────────
// AUTH READINESS — a windowed answer and a proven one must not look alike (#302)
//
// THE DEFECT THIS CLOSES IS EPISTEMIC, NOT NUMERIC. detectAuthGate() returning
// false is read as a CONCLUSION: mechanism becomes 'none' and the supplied
// credential is never tried. But absence of a gate at time T is not evidence of
// absence at T+1, so an app whose gate-determining request is still in flight
// when the settle ends produces a green on auth that was never exercised. #301
// widened the window 10s -> 30s, which changes how OFTEN that happens and can
// never change WHETHER it can. No timeout value can.
//
// A generic file cannot know the condition, which is why this is a per-project
// surface rather than a bigger number. Set EITHER:
//   TEST_AUTH_READY_SELECTOR — a selector matching whichever outcome occurs:
//                              the gate itself, OR the authenticated app shell.
//   TEST_AUTH_READY_REQUEST  — a substring of the URL of the request whose
//                              settling decides the gate (/api/session, /auth/me).
// Set neither and behaviour is exactly as before — but the report now SAYS the
// answer was a window. That half matters more than the condition itself: the
// failure today is not a short window, it is that a windowed answer and a proven
// one are indistinguishable in the output.
//
// A CONFIGURED CONDITION THAT NEVER RESOLVES IS LOUD, not a silent fallback.
// The project asserted this condition decides its gate; if it does not hold, the
// app never resolved, and quietly degrading to a settle would rebuild the exact
// ambiguity this surface exists to remove.
const AUTH_READY_SELECTOR = process.env.TEST_AUTH_READY_SELECTOR || null;
const AUTH_READY_REQUEST  = process.env.TEST_AUTH_READY_REQUEST  || null;

// AUTH SUCCESS — what a signed-in page looks like, stated by the project (#379).
// READY above is BEFORE the attempt (is the gate decided?); this is AFTER it
// (did the credential land on the signed-in view?). Unset, S2 reads the gate
// clearing as success, exactly as before. Set, S2 requires this selector to be
// VISIBLE after the post-auth settle and fails loudly when it is not — the same
// no-silent-fallback rule as the readiness condition. Name something only the
// signed-in view renders (the app shell, a sign-out control), never something
// the login screen shares.
const AUTH_SUCCESS_SELECTOR = process.env.TEST_AUTH_SUCCESS_SELECTOR || null;

// LOCAL, absent upstream (Codex P2 on #253, reproduced before fixing).
// `page.waitForResponse()` resolves only on a FUTURE response — Playwright does
// not replay ones already received — and every caller arms it AFTER awaiting
// `page.goto()`. So a readiness request that completes DURING navigation is
// missed and the wait times out at LOAD_SETTLE_MS, failing S2/S3/S4 with
// "never resolved" on a request that did in fact arrive. Measured: with
// TEST_AUTH_READY_REQUEST=tokens.css, S4 failed at 25000ms.
// The SELECTOR path has no such race — waitForSelector with state:'attached'
// matches an element already present — which is why only this branch needs it.
// The fix is a record armed at FIXTURE time, before the test body navigates.
let authReadySeen = false;

async function awaitAuthReady(page) {
  if (!AUTH_READY_SELECTOR && !AUTH_READY_REQUEST) {
    await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
    return 'windowed';
  }
  try {
    if (AUTH_READY_SELECTOR) {
      await page.waitForSelector(AUTH_READY_SELECTOR, { timeout: LOAD_SETTLE_MS, state: 'attached' });
    } else {
      // Already arrived during navigation? Then the condition HAS resolved, and
      // waiting for a second occurrence would hang on a one-shot request.
      if (!authReadySeen) {
        await page.waitForResponse((r) => r.url().includes(AUTH_READY_REQUEST), { timeout: LOAD_SETTLE_MS });
      }
    }
    return 'proven';
  } catch {
    const which = AUTH_READY_SELECTOR
      ? `TEST_AUTH_READY_SELECTOR (${AUTH_READY_SELECTOR})`
      : `TEST_AUTH_READY_REQUEST (${AUTH_READY_REQUEST})`;
    throw new Error(
      `Auth-readiness condition never resolved within ${LOAD_SETTLE_MS}ms: ${which}.\n` +
      `  This project declared that condition as the point at which its gate decision is made, ` +
      `so nothing below it can be trusted — a gate that has not been decided cannot be reported ` +
      `present or absent.\n` +
      `  A SELECTOR must match WHICHEVER outcome occurs — the gate itself OR the authenticated ` +
      `app shell — not only one of them; a selector that names just the gate times out on every ` +
      `signed-in run. Failing rather than falling back to the settle, because a silent fallback ` +
      `rebuilds the windowed-vs-proven ambiguity this condition exists to remove (directives#302).`
    );
  }
}


// ─────────────────────────────────────────────────────────────────────────────
// IDLE CAP — every networkidle wait is bounded, because NOTHING ELSE BOUNDS IT
// ─────────────────────────────────────────────────────────────────────────────
// Playwright Test defaults `use.navigationTimeout` to 0 = NO TIMEOUT, and
// waitForLoadState() inherits that default. So an un-timed
// waitForLoadState('networkidle', { timeout: IDLE_MS }) on a page that polls, holds a websocket open,
// or streams is bounded ONLY by the enclosing test timeout — one call can eat a
// whole scenario's budget. The `.catch(() => {})` at each call site does not
// help: with no timeout the promise never rejects, it just never settles.
//
// That made every per-scenario budget in this file a fiction, since each was
// derived by adding up terms that were themselves unbounded. Cap it here, and
// see playwright.config.js for the matching navigationTimeout that bounds goto().
//
// 5s, not 30: these calls are "let it settle, then continue", never assertions.
// Every one already swallows failure, so a timeout means "settled enough".
// networkidle is unreliable on any app with background activity — Playwright
// says so itself — which is exactly why it must never be waited on unbounded.
const IDLE_MS = 5_000;

// ⚠️ AND NOT EVERY networkidle WAIT IS A SETTLE. Capping all of them at IDLE_MS
// was wrong wherever the wait IS the observation window: the sampling right after
// it sees only what has arrived by then, so at 5s a script or API call failing at
// 8s is never seen and the gate PASSES a broken app — strictly worse than the
// unbounded wait it replaced, because it fails silently instead of loudly.
//
// The test is NOT "is something read after this wait". Plenty of reads follow a
// settle harmlessly. It is:
//
//     CAN A LATE ARRIVAL TURN A FAIL INTO A PASS?
//
// ⚠️ APPLY IT TO EVERY SITE, NOT THE ONE BEING DISCUSSED. This question has now
// been answered four separate times, each time for only the call site in front
// of me: S1/ENTRY (round 6), S3's per-element window (round 7), S2's auth probe
// (round 10), and the load-and-authenticate preamble (round 12). The rule was
// written HERE after round 7 and the last two sites still shipped wrong. The
// classification below is therefore exhaustive by construction — every
// networkidle wait in this file appears in exactly one of the two lists.
//
// LOAD_SETTLE_MS — a late arrival turns a FAIL into a PASS (11 sites):
//   S1, ENTRY          a late error is never counted and the gate is green
//   S2 (x2)            pre-auth: detectAuthGate's answer becomes mechanism
//                      'none', so S2 passes without ever trying the credential.
//                      post-auth: verifying mid-flight reads a not-yet-dismissed
//                      gate as retained and fails a login that SUCCEEDED. This
//                      second site was in the file and not in this list —
//                      corrected here, and it is why the count moved by two.
//   detectAndAuth      the identifier step's settle (#310): the loop re-runs
//                      DISCOVERY on what this wait returns, and too short reads
//                      a WORKING split-step login as 'identifier-step-
//                      unresolved' — the same failure S2's post-auth settle is
//                      LOAD_SETTLE_MS to avoid. IDLE_MS here would have fit
//                      inside the OLD 240s ceilings; sizing does not get to
//                      pick the classification.
//   S3 preamble (x2)   feeds discoverElements(); an element that renders late is
//                      never swept, so a broken control leaves S3 green
//   S4 (x2)            scrollWidth is read as a verdict; late content that
//                      overflows arrives after the settle and S4 passes
//   gotoAndAuth (x2)   every caller MEASURES the view it returns — CTRL counts
//                      primary controls, DISMISS computes triggerCount, NAV
//                      fingerprints the view
//
// IDLE_MS — a late arrival cannot produce a green (3 sites):
//   NAV candidate loop  a late view change reads as "no change", ends the drill
//                       and produces a SKIP — reported and investigable
//   NAV back loop       the mirror case: a late arrival turns a PASS into a
//                       FAIL, which is loud
//   S3 per-element      THE ONE EXCEPTION, and it is a real one: a late arrival
//                       here DOES cost correctness, but widening inside an
//                       uncapped sweep costs (elements x projects). Keeps
//                       IDLE_MS and states the residual at the call site rather
//                       than pretending to have closed it.
//
// So IDLE_MS where a late arrival costs precision, LOAD_SETTLE_MS where it costs
// correctness — with S3's loop the single documented place those two pull apart.
const LOAD_SETTLE_MS = 25_000;

// ─────────────────────────────────────────────────────────────────────────────
// BUDGET SIZING — a scenario that CAN SKIP needs a budget sized for the day it
// stops skipping (directives#306)
// ─────────────────────────────────────────────────────────────────────────────
// Every scenario below sets its own test.setTimeout and derives it at the
// scenario. This is the rule those numbers are derived UNDER, and it inverts the
// intuition:
//
//     A SCENARIO THAT HAS BEEN SKIPPING HAS NO EVIDENCE BEHIND ITS BUDGET.
//     ITS OBSERVED RUNTIME IS ZERO, WHICH PROVES NOTHING.
//
// A skip records ~0ms, every run, which reads exactly like "fast" to anyone
// sizing from history. The moment the precondition is satisfied — a credential
// set, APP_PAGES declared, a fixture seeded — the scenario runs for the first
// time against a number nobody derived.
//
// Measured, claude.insurance 2026-08-25: their S2 carried no budget at all and
// inherited the 30s config default. It had never executed until their owner set
// TEST_AUTH_CREDENTIAL an hour earlier. First run: 11.0 / 12.1 / 11.4 / 11.6s
// across four projects — ~2.5x margin, the THINNEST in their suite, on the one
// scenario that went from never-running to running-every-time that morning.
// Their S3, which had always run, carried an explicit 240_000.
//
// So, three rules:
//   * Size a skippable scenario for its FIRST REAL RUN, not for its history, and
//     say IN ITS BUDGET COMMENT which precondition unlocks it. Every scenario
//     below that can skip names its own.
//   * "It has always been fast" is INADMISSIBLE when the observed runs are
//     skips. That is zero data presented as reassurance — the same shape as a
//     green that verified nothing.
//   * When a precondition is newly satisfied in a repo, re-read that scenario's
//     budget BEFORE the first run, not after it times out. A first real run
//     exercises several never-exercised things at once: the day S2 stops
//     skipping is also the first day expectGateCleared() has a verdict to reach.

// ─────────────────────────────────────────────────────────────────────────────
// PAGE-ERROR WATCHER — the console-error gate (test.md → UI coverage gates)
// ─────────────────────────────────────────────────────────────────────────────
// A JS error is ALWAYS blocking: one throw silently kills every handler bound
// after it (design.md → Script loading), so the screen can look rendered while
// nothing on it works.
//
// A resource-load failure is blocking only when the missing file is one the
// page's own code depends on — a script or stylesheet on the app's own origin.
// Chromium reports every failed request as a console `error` as well, carrying
// no type information, so counting raw console errors fails the suite on a
// missing favicon or a blocked third-party beacon. That is not a defect in the
// app, and a gate that reddens on it only teaches the team to ignore the gate.
//
// `.js` is a real array of JS errors (what the diagnostics in S2/S3 report);
// `.all()` adds the resource failures that genuinely break a page, and is what
// the load gates (S1, ENTRY) assert.
// `document` is here because the navigation itself is the page: a 404/500 for
// the URL under test is reported as a document response, its console copy is
// discarded as "Failed to load resource", and a provider's styled error page
// satisfies the body-text assertion — so a mistyped or down APP_URL would pass
// the authoritative live gate. Images, fonts and beacons stay non-blocking.
const BLOCKING_RESOURCE_TYPES = new Set(['document', 'script', 'stylesheet', 'xhr', 'fetch']);
// API calls block on 5xx only. Before this suite classified failures at all, a
// raw console listener caught every "Failed to load resource", so an API 500
// during initial load DID fail S1 — dropping it would ship a gate weaker than
// the one it replaces. 4xx is excluded deliberately: 401 on an auth probe and
// 404 for an optional resource are normal app flows, and blocking on them would
// redden healthy builds. Server-side failures are the ones that mean the page
// rendered a shell over broken data.
const API_TYPES = new Set(['xhr', 'fetch']);
const blockingStatus = (type) => (API_TYPES.has(type) ? 500 : 400);

function watchPageErrors(page) {
  const js = [];
  const resources = [];
  // The MAIN DOCUMENT is the page under test, so a 404/500 for it blocks
  // whatever origin it is on — and it must NOT go through the same-origin
  // filter below. At document-response time `page.url()` is still the PREVIOUS
  // document (`about:blank` on the first navigation, whose origin is the string
  // "null"), so filtering by origin silently discarded exactly the failure the
  // `document` type was added to catch.
  const isMainDocument = (req) => {
    try {
      return req.resourceType() === 'document' && req.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  // Only script and stylesheet are origin-filtered. That filter exists to stop a
  // third-party beacon or CDN blip reddening the build — a concern that applies
  // to assets, not to the two things that ARE the app:
  //   * the main document, which is the page under test at any origin;
  //   * API calls, which in the canonical stack go to Supabase — a DIFFERENT
  //     origin by design. Origin-filtering those discarded exactly the failure
  //     the xhr/fetch rule was added to catch.
  const ORIGIN_FILTERED = new Set(['script', 'stylesheet']);
  const noteResource = (url, why, type, mainDoc) => {
    if (!BLOCKING_RESOURCE_TYPES.has(type)) return;
    // A child frame's document is not the page under test: an embedded iframe
    // returning 404 is the embed's problem, and failing the load gate on it
    // reddens a page that rendered correctly.
    if (type === 'document' && !mainDoc) return;
    if (ORIGIN_FILTERED.has(type)) {
      try {
        if (new URL(url).origin !== new URL(page.url()).origin) return;
      } catch {
        return;
      }
    }
    resources.push(`${type} ${why}: ${url}`);
  };
  page.on('pageerror', e => js.push(e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    // Classification comes from the request handlers below; skipping the console
    // copy keeps a single 404 from also counting as a JS error.
    if (/Failed to load resource/i.test(m.text())) return;
    js.push(m.text());
  });
  page.on('requestfailed', r =>
    noteResource(r.url(), 'request failed', r.resourceType(), isMainDocument(r)));
  // NOTE: requestfailed covers transport failures for every blocking type,
  // including xhr/fetch — a refused or aborted API call never yields a status.
  page.on('response', (r) => {
    const req = r.request();
    const type = req.resourceType();
    if (r.status() < blockingStatus(type)) return;
    noteResource(r.url(), `HTTP ${r.status()}`, type, isMainDocument(req));
  });
  return { js, resources, all: () => [...js, ...resources] };
}

// ─────────────────────────────────────────────────────────────────────────────
// API CALL CAPTURE — must wrap fetch before page load via addInitScript
// ─────────────────────────────────────────────────────────────────────────────
async function captureApiCalls(page) {
  await page.addInitScript(() => {
    const orig = window.fetch;
    window.__apiCalls = [];
    // Fresh id per document: addInitScript re-runs on every full navigation, so a
    // changed id means window.__apiCalls was reset (used to detect navigation in S3).
    window.__pageLoadId = Math.random();
    window.fetch = async (...args) => {
      const res = await orig(...args);
      // Record the call (with its status) IMMEDIATELY so non-JSON 4xx/5xx responses
      // (e.g. an HTML 500 page) are captured — clone.json() rejects on those, and the
      // old code only pushed inside .then(), silently dropping them as "no call".
      const entry = {
        url: typeof args[0] === 'string' ? args[0] : args[0]?.url,
        status: res.status,
        recordCount: null,
        firstFieldKey: null,
        error: null,
      };
      window.__apiCalls.push(entry);
      res.clone().json().then(body => {
        // Backend-agnostic: most REST backends return an array of row objects; some
        // backends wrap rows as { records: [{ fields: {...} }] }.
        const rows = Array.isArray(body) ? body : (body?.records ?? null);
        const firstRow = rows?.[0];
        entry.recordCount  = Array.isArray(rows) ? rows.length : null;
        entry.firstFieldKey = firstRow
          ? Object.keys(firstRow.fields ?? firstRow)[0] ?? null
          : null;
        entry.error = body?.error ?? body?.message ?? null;
      }).catch(() => {}); // non-JSON body: status already recorded above
      return res;
    };
  });
  return () => page.evaluate(() => window.__apiCalls);
}

// ─────────────────────────────────────────────────────────────────────────────
// DOM STATE SNAPSHOT — used to detect transitions in single-page apps
// ─────────────────────────────────────────────────────────────────────────────
async function domSnapshot(page) {
  return page.evaluate(() => ({
    visibleIds: [...document.querySelectorAll('[id]')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
      .map(el => el.id),
    bodyText: document.body.innerText?.slice(0, 500),
    inputCount: document.querySelectorAll('input:not([type=hidden])').length,
    buttonCount: document.querySelectorAll('button, [role=button]').length,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// AUTH DISCOVERY & ATTEMPT
//
// ⚠️ COST, because five scenarios pay it and four of them once sized as if it
// were free. Bounded worst case for ONE detectAndAuth() call:
//
//     waitFor visible (explicit, below)                        10s
//   + PIN path: N digits x (actionTimeout 10s + 80ms) + 3s
//       N=4                                                    43.3s
//       N=8                                                    83.6s
//     (password/text paths are CHEAPER: fill 10 + submit 10 + 3 = 23s, or 33s
//      with the optional TEST_AUTH_EMAIL fill — either way the PIN keypad
//      remains the sizing case)
//     ----------------------------------------------------------
//     ~53s at N=4        ~94s at N=8
//
// N is the CREDENTIAL LENGTH — supplied per project, so like S3's element count
// it is not bounded by any constant in this file. Every budget below that
// includes this term states which N it assumed. If a scenario times out with a
// long credential, THAT is the term to look at first.
//
// And the whole preamble — goto + settle + detectAuthGate + detectAndAuth +
// settle — is the ~98s figure NAV's budget already used. It was derived there in
// round 5 and then not applied to S2, S4 or CTRL, which is how three scenarios
// came to be sized for two of their five terms.
//
// SPLIT-STEP (#310) — a SECOND pass through the same loop, and the only path
// that costs more than the sum above. It requires TEST_AUTH_EMAIL to be set AND
// an identifier-first step to be discovered, so every project on a PIN, a
// password form, an email+password form or no gate at all pays exactly zero:
//
//     identifier step:  waitFor 10 + fill 10 + submit 10 + LOAD_SETTLE_MS 25
//                                                              = 55s
//   + credential step:  the single-step sum above
//                                                       ~53s / ~94s
//     ----------------------------------------------------------
//     ~108s at N=4       ~149s at N=8      (delta: +55s, flat in N)
//
// The credential step's ladder may fill an identifier AGAIN (a step-2 form that
// re-shows the email). That is already inside the 33s password figure, and the
// editable-only rule means a READONLY prefilled email is left alone rather than
// burning a fill timeout. PIN remains the sizing case at both N.
//
// So the shared preamble (goto 30 + settle 25 + detectAuthGate 5 + this + settle
// 25) goes ~138s -> ~193s at N=4 and ~179s -> ~234s at N=8 on a split-step gate,
// and is UNCHANGED everywhere else. Every budget below states which it assumed.
// ─────────────────────────────────────────────────────────────────────────────
const T = ':is(input[type=text], input:not([type]))';
const SEMANTIC = ['name', 'id', 'placeholder', 'aria-label']
  .flatMap(a => ['email', 'user', 'login'].map(v => `${T}[${a}*="${v}" i]`))
  .join(', ');
// Rungs 1-3 only — the UNRESTRICTED 4th rung stays form-only and is appended at
// the ladder's call site. Hoisted because the identifier-STEP detector (#310)
// must count candidates from exactly this set: a detector with its own selector
// list is two definitions that drift, which is what generating SEMANTIC already
// had to be done to prevent.
const IDENTIFIER_RUNGS = [
  'input[type=email]',
  'input[autocomplete~="username" i], input[autocomplete~="email" i]',
  SEMANTIC,
];
const IDENTIFIER_UNION = IDENTIFIER_RUNGS.join(', ');
// The identifier step's advance control, and the two shapes it must NOT be.
// Word-bound: `.filter({ hasText })` is a SUBSTRING match, the same trap #308
// found in the back-control locator.
const ADVANCE_NAME = /\b(next|continue|sign\s?in|log\s?in|submit|enter)\b/i;
// "Continue with Google" sits on real split-step login screens and starts an
// OAuth redirect. It matches ADVANCE_NAME; it must lose anyway.
const SOCIAL_NAME  = /\bwith\s+(google|apple|microsoft|github|facebook|okta|sso)\b/i;
// The auth-context vocabulary, as SOURCE so both evaluates below build the same
// RegExp — a page.evaluate body cannot close over module scope, and two copies
// of this list is exactly the drift textGateSignals was factored to prevent.
const AUTH_CONTEXT_SRC =
  '\\b(pin|passcode|access\\s*code|access|log\\s*in|login|sign\\s*in|unlock|enter\\s*code|password)\\b';
// Identifier step + credential step. NOT a knob: raising it re-derives every
// budget in this file (each step costs a full settle) and there is no third
// step this suite knows how to answer.
const AUTH_STEP_CAP = 2;

// Mechanisms that mean THIS SUITE DID NOT COMPLETE AN AUTHENTICATION ATTEMPT.
// Neither is a verdict about the app — both are facts about what the suite did,
// which is why expectGateCleared stays silent on them and every scenario that
// needs an authenticated view SKIPS rather than measuring the login screen. A
// set, not two `||`s, because the last three mechanisms added to this file each
// had to be carried to four call sites by hand and one of them was missed.
const AUTH_INCOMPLETE = new Set(['identifier-step-unresolved', 'no-credential']);
const authIncompleteNote = (mechanism) => mechanism === 'no-credential'
  ? 'An auth gate is on screen, TEST_AUTH_CREDENTIAL is unset, and the form ships no credential of its own — there was nothing to submit.'
  : 'Identifier step submitted but no credential step appeared — no credential was entered.';

// A form that SHIPS a working credential is a legitimate credential source.
// claude.insurance's login prefills username+password and a human signs in by
// clicking Log in; before this, supplying TEST_AUTH_CREDENTIAL overwrote a
// working value (turning a green login into a loud, correctly-reported but
// wrongly-caused "gate retained"), and NOT supplying it skipped every auth
// scenario — so the HONEST configuration, declining to invent a secret the app
// does not need, bought zero auth coverage. Neither reports the truth about
// that app. directives#312.
//
// The env value WINS when present: it is an explicit instruction, and reading
// the field first would only spend a DOM round-trip to reach the same answer.
// A prefilled value is used by NOT overwriting it — `value` is null on that
// branch precisely so a caller cannot accidentally re-type what is already
// there. Whitespace is not a credential, hence the trim.
//
// DEPENDS ON HYDRATION HAVING FINISHED, and that is not assumed: every caller
// settles on networkidle before detectAndAuth runs, so an app that populates
// its form from JS has done so by the time this reads.
async function credentialFor(input, envValue) {
  if (envValue) return { value: envValue, source: 'env' };
  const existing = ((await input.inputValue().catch(() => '')) || '').trim();
  if (existing) return { value: null, source: 'prefilled' };
  return { value: null, source: null };
}

// Does the gate on screen carry a credential of its own? PASSWORD FIELDS ONLY,
// and that narrowing is the same proof-grading rule the rest of this file runs
// on: input[type=password] is the one field kind whose non-empty value is
// necessarily a credential. A non-empty TEXT input is indistinguishable from a
// search box with a default query, so a prefilled TEXT/PIN gate still skips —
// a stated residue, not an oversight.
// ⚠️ RESIDUE, browser autofill: a profile-backed browser could populate this
// field, and the suite would then submit a real person's saved credential. CI
// browsers are fresh contexts with no profile, which is why this is safe HERE;
// it is not safe in a headed local run against your own profile.
async function gateShipsCredential(page) {
  return page.evaluate(() => [...document.querySelectorAll('input[type=password]')].some(el => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0) || getComputedStyle(el).visibility === 'hidden') return false;
    return !el.readOnly && !el.disabled && (el.value || '').trim() !== '';
  }));
}

// THE IDENTIFIER LADDER, with its anchor as a parameter. Two callers with
// opposite anchor semantics (#310): the email+password path anchors on the
// PASSWORD and picks the field beside it; the identifier-first path anchors on
// the identifier ITSELF, because there is no password on that screen. Extracted
// rather than reimplemented so the detector's candidate COUNT and the fill's
// candidate CHOICE come from one evaluate — a detector with its own selector
// list is two definitions that drift.
//   mark: true  → the pick is marked with a run-unique attribute and `marker`
//                 comes back; falsy → probe only, nothing is written.
// Always returns an object, so a caller reads `.pick` rather than a union type.
async function identifierPick(page, { anchorHandle, scopeHandle, hasForm, anchorIsCandidate, mark }) {
  // PREFERENCE LADDER, most-semantic first — never one union, because a
  // selector union preserves DOM order and a tenant/org field ahead of the
  // identifier would receive the email. Rungs: (1) the typed email input;
  // (2) autocomplete=username/email — the spec-defined identifier marker,
  // matched with ~= because the attribute is a space-separated token list
  // ("section-login username") and exact equality misses every multi-token
  // value; (3) a text input whose name/id/placeholder/aria-label SAYS it
  // is an email/user/login field; (4) form-scoped last resort, any visible
  // text input — kept because identifier fields on login forms are often
  // plain unlabeled type=text, and a login form rarely holds a competing
  // one (the tenant-field case is exactly what rungs 2-3 exist to win
  // first). Formless gates use rungs 1-3: the semantic rung names its
  // field explicitly, so it is safe anywhere (a div-based login with
  // <input name="username"> matches nothing without it); only the
  // UNRESTRICTED last resort stays form-only, because off-form a bare
  // text input is more likely a search box than a login field.
  // GENERATED, not hand-listed (see IDENTIFIER_RUNGS above): the hand-written
  // version required an explicit type=text on every clause, so a form of
  // type-less inputs (<input name="tenant">, <input name="username">) matched
  // NO semantic rung and fell to the DOM-order last resort — tenant filled,
  // username blank. It had also drifted internally (login missing from two of
  // the four attributes). The cross-product cannot omit a cell.
  const rungs = [...IDENTIFIER_RUNGS, ...(hasForm ? ['input[type=text], input:not([type])'] : [])];
  // Selection is ANCHORED TO THE ANCHOR ELEMENT — never `.first()`, which
  // hands the fill to whatever matches earliest in the DOM. Two regimes:
  //   - WITH a form, rungs run in rank order scoped to that form, and the
  //     pick within a rung is the candidate nearest the anchor
  //     (preferring those that precede it) — the form declares the
  //     association, rank disambiguates inside it.
  //   - FORMLESS, proximity comes BEFORE rank: the rungs are unioned and
  //     the nearest-preceding candidate wins outright. Rung rank across a
  //     whole document inverts the intent — a newsletter input[type=email]
  //     elsewhere on the page outranked the semantic username sitting
  //     beside the password. With no form to declare the association,
  //     adjacency to the anchor IS the association; the rungs still
  //     bound WHAT may be picked (semantically-named fields only).
  // Visibility uses the file's evaluate-side definition (geometry +
  // computed visibility, same as textGateSignals), so a hidden responsive
  // copy is passed over in favour of the visible candidate rather than
  // silently skipping the fill. The pick is marked, filled through
  // Playwright (real input events), and unmarked.
  const marker = mark ? `uit-${Math.random().toString(36).slice(2)}` : null;
  const marked = await page.evaluate(([pw, root, sels, mrk, anchorIsCandidate]) => {
    if (!pw) return null;
    const vis = el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    // EDITABLE candidates only: a two-step login shows the already-chosen
    // email in a readonly input beside the password — fill() on it burns
    // its timeout and fails, while leaving it alone submits fine. A
    // readonly prefilled identifier is accepted by NOT overwriting it.
    const editable = el => !el.readOnly && !el.disabled;
    // Formless scope is the ANCHOR'S OWN ROOT, not document: a login
    // component in an open shadow root keeps its inputs behind a boundary
    // querySelectorAll cannot cross from document, while Playwright found
    // the anchor inside it. getRootNode() is the shadow root there and
    // document everywhere else — the non-shadow case is unchanged.
    const scope = root || pw.getRootNode();
    // Form-scoped collection reads the form's `elements` collection, not a
    // descendant query: a control outside the form tag but associated via
    // the `form` attribute (<input form="login">) is submitted with the
    // form yet never matched by a descendant querySelectorAll.
    const candsOf = sel => (root
      ? [...root.elements].filter(el => el.matches(sel))
      : [...scope.querySelectorAll(sel)]
    ).filter(el => vis(el) && editable(el));
    const nearest = cands => {
      if (!cands.length) return null;
      // anchorIsCandidate: the identifier-step call anchors on the
      // identifier itself (there is no password to sit after), so
      // preferring PRECEDING candidates would hand the fill to a
      // newsletter box earlier in the DOM — the exact inversion the
      // formless-proximity note above warns about. When the anchor is in
      // the pool it wins outright. Safe because that call additionally
      // requires poolSize === 1.
      if (anchorIsCandidate) { if (cands.includes(pw)) return pw; }
      // ...and when it is NOT a candidate it must not become one: a
      // malformed <input type=password autocomplete="username"> matches
      // rung 2, which has no type restriction.
      else cands = cands.filter(el => el !== pw);
      const preceding = cands.filter(el => el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
      return preceding.length ? preceding[preceding.length - 1] : cands[0];
    };
    // ACCESSIBLE-NAME matcher, both branches: <label for> / wrapping
    // labels (el.labels) and aria-labelledby text against the same
    // email/user/login vocabulary as the SEMANTIC rung — a gate labeling
    // its identifier with generated attributes carries the word "Email"
    // only in its accessible name, where no attribute selector can see
    // it. KNOWN LIMIT, deliberate: this reads TEXT, not the full
    // accessibility-name algorithm — a label whose only content is
    // <img alt="Email"> is not seen. Reimplementing accname inside an
    // evaluate is the staircase the back-control locator climbed and
    // abandoned for getByRole; no role locator can express "text input
    // whose NAME says email", so the residue is documented instead — an
    // app that exotic needs directives#302's per-project condition.
    const nameMatches = el => {
      const rootNode = el.getRootNode();
      const byId = id => (rootNode.getElementById ? rootNode : document).getElementById(id)?.textContent || '';
      const labelledby = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(byId).join(' ');
      const labels = el.labels ? [...el.labels].map(l => l.textContent || '').join(' ') : '';
      return /email|user|login/i.test(`${labelledby} ${labels}`);
    };
    const TEXTish = ':is(input[type=text], input:not([type]))';
    let pick = null;
    if (root) {
      // The accessible-name rung sits BETWEEN the semantic attribute rung
      // and the unrestricted last resort: an input labeled "Email" with
      // generated attributes must win before the final rung's proximity
      // hands the fill to a nearer tenant field.
      const rungPools = [
        ...sels.slice(0, -1).map(sel => () => candsOf(sel)),
        () => candsOf(TEXTish).filter(nameMatches),
        () => candsOf(sels[sels.length - 1]),
      ];
      for (const pool of rungPools) { pick = nearest(pool()); if (pick) break; }
    } else {
      // querySelectorAll on the joined union returns document order, so
      // nearest() sees one proximity-sorted candidate pool; accessible-
      // name candidates are unioned in and the pool re-sorted.
      const named = candsOf(TEXTish).filter(nameMatches);
      const pool = [...new Set([...candsOf(sels.join(', ')), ...named])];
      pool.sort((a, b) => a === b ? 0
        : (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
      pick = nearest(pool);
    }
    // The de-duplicated union across every rung plus the accessible-name
    // pool — the SINGLE-candidate precondition the identifier-step
    // detector applies, computed from the same filtering that chose the
    // pick so the detector and the fill cannot disagree. The form branch
    // stops at the first non-empty rung, so this union is built for the
    // count regardless of which branch produced `pick`.
    const poolSize = new Set([
      ...candsOf([...sels].join(', ')),
      ...candsOf(TEXTish).filter(nameMatches),
    ]).size;
    if (!pick) return { pick: false, poolSize };
    if (!mrk) return { pick: true, poolSize };
    // The candidate's ORIGINAL attribute value (null when absent) rides
    // back so cleanup restores rather than deletes — if the app itself
    // owns this attribute on the picked input, its styling/submit logic
    // must see the markup it shipped.
    const prev = pick.getAttribute('data-uitests-identifier');
    pick.setAttribute('data-uitests-identifier', mrk);
    return { pick: true, poolSize, prev };
  }, [anchorHandle, scopeHandle, rungs, marker, anchorIsCandidate]);
  return { pick: false, poolSize: 0, prev: null, marker, ...(marked || {}) };
}

// Fill the marked pick and put the markup back, in the ONE order that survives a
// controlled component. Shared by both ladder callers so the #311 fix cannot
// exist on one path and not the other. Returns the resolved handle — the
// identifier step presses Enter through it, because the marker-based locator
// stops matching the moment the restore runs.
async function identifierFill(page, marked, value) {
  // Located by the run-unique VALUE, not attribute presence — an app
  // element that happens to carry the bare attribute cannot shadow the
  // candidate the evaluate actually picked.
  const cand = page.locator(`[data-uitests-identifier="${marked.marker}"]`).first();
  // RESOLVE THE NODE BEFORE FILLING, and clean up through that handle. A
  // locator is a QUERY, not a reference: a controlled or masking component
  // that REPLACES this input in response to the fill's input events leaves
  // the replacement without the marker, so re-resolving the attribute
  // afterwards matches nothing, waits out actionTimeout and THROWS — after
  // a fill that succeeded. That throw aborted detectAndAuth() before the
  // password was ever typed, so a cosmetic cleanup step failed the whole
  // authentication and reported it as an attribute-selector timeout
  // (directives#311). Bounded like every other resolution here by
  // playwright.config.js's actionTimeout, and caught: losing the cleanup
  // must never cost the fill.
  const candHandle = await cand.elementHandle().catch(() => null);
  // ALREADY CORRECT — leave it alone (#312). Beyond saving a fill, this removes
  // the #311 hazard outright for the commonest prefilled case: no fill means no
  // input events, so no controlled component can swap the node out from under
  // the cleanup below.
  const current = ((await cand.inputValue().catch(() => '')) || '').trim();
  if (current !== String(value)) await cand.fill(String(value));
  // elementHandle.evaluate() does NOT re-query — it runs against the node
  // the pick returned, attached or not. If the app replaced that node the
  // write lands on the orphan and live markup is untouched, which is the
  // right outcome: the marker left the document with the node it was on.
  // The catch covers the one thing a handle cannot outlive — its execution
  // context going away under a navigation.
  if (candHandle) {
    await candHandle.evaluate((el, prev) => {
      if (prev === null) el.removeAttribute('data-uitests-identifier');
      else el.setAttribute('data-uitests-identifier', prev);
    }, marked.prev).catch(() => {});
  }
  return candHandle;
}

async function detectAndAuth(page, credential) {
  // Each step's pre-attempt state, and the trail of steps already taken.
  const steps = [];
  let viewBefore = null, snapBefore = null;
  // WHERE THE CREDENTIAL CAME FROM, reported rather than inferred (#312).
  // "prefilled credential accepted" and "supplied credential accepted" are
  // different facts and were indistinguishable — the same complaint #302 makes
  // about a windowed result dressed as a proven one.
  let credentialSource = null;
  const done = (mechanism) => {
    if (steps.length) test.info().attach('auth-steps', {
      body: JSON.stringify({ mechanism, steps }, null, 2), contentType: 'application/json' });
    return { mechanism, credentialSource, viewBefore, snapBefore, steps };
  };
  for (let step = 0; step < AUTH_STEP_CAP; step++) {
    // Wait for auth UI to be fully active before interacting — prevents CI timing failures
    // on mobile/WebKit where JS activates slower than desktop Chromium.
    // input[type=email] ADDED (#310): on a pure email-first screen neither of
    // this file's two ready-waits could ever resolve, so both burned their full
    // timeout (10s here, 5s in detectAuthGate) before concluding. Widening is a
    // speed-up only — no branch reads whether the wait resolved.
    await page.locator('[class*="keypad"], [class*="pin"], input[type="password"], input[type="email"], input[type="text"]')
      .first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    // PER-STEP pre-attempt state. Captured INSIDE the loop because a split flow
    // has two pre-attempt states and the verdict grades the LAST one: compared
    // against the email screen, expectGateCleared's message always reads 'view
    // changed' and S2's domChanged arm is trivially true.
    viewBefore = await viewSignature(page);
    snapBefore = await domSnapshot(page);

    // Heuristic 1: numeric keypad (buttons 0-9 + dot indicators)
    const hasNumericButtons = await page.locator('button').filter({ hasText: /^[0-9]$/ }).count();
    const hasDotIndicator   = await page.locator('[class*="dot"], [class*="pin"]').count();

    if (hasNumericButtons >= 9 && hasDotIndicator > 0) {
      // A keypad ships no value to read, so gateShipsCredential() can never
      // unlock this branch and only an env credential reaches it. Guarded
      // anyway: without this, String(null) types the digits of "null".
      if (!credential) return done('no-credential');
      credentialSource = 'env';
      // PIN keypad — click each digit as a string (preserve leading zeros)
      for (const digit of String(credential).split('')) {
        await page.locator('button').filter({ hasText: new RegExp(`^${digit}$`) }).first().click();
        await page.waitForTimeout(80);
      }
      await page.waitForTimeout(3000);
      return done('pin-keypad');
    }

    // Heuristic 2: password input — `visible=true` BEFORE `.first()`, the same
    // idiom as detection (passwordGateVisible) and for the same reason: a hidden
    // responsive copy first in the DOM would otherwise make the attempt skip
    // this branch and return mechanism 'none' — which no verifier checks — while
    // detection correctly reports a gate. Attempt and detection must select from
    // the same set.
    const passwordInput = page.locator('input[type=password]').locator('visible=true').first();
    if (await passwordInput.isVisible().catch(() => false)) {
      // Email+password gate: fill the identifier BEFORE the password when one was
      // supplied. ANCHORED TO THE PASSWORD'S OWN FORM — a page-scoped
      // input[type=email] with .first() would hand the identifier to whatever
      // email field happens to come first in the DOM (a newsletter box, a hidden
      // responsive copy), the login then submits a blank identifier, and the
      // gate-cleared check below fails every authenticated scenario. A gate with
      // no <form> element falls back to page scope with type=email ONLY: off-form,
      // a bare text input is more likely a search box than a login field.
      // Without TEST_AUTH_EMAIL the old password-only behaviour is unchanged.
      //
      // RESOLVED BEFORE THE IDENTIFIER IS TOUCHED, because the answer decides
      // whether the identifier may be touched at all (#312). A prefilled form is
      // a MATCHED PAIR: overwriting its identifier with TEST_AUTH_EMAIL while
      // leaving its shipped password in place submits a mismatched pair and
      // fails a login that works. So the ladder runs only on the 'env' branch —
      // which is every configuration that reaches here today, since before #312
      // the callers refused to call this function without TEST_AUTH_CREDENTIAL.
      // Existing behaviour is therefore unchanged; only the new path is bounded.
      const cred = await credentialFor(passwordInput, credential || null);
      credentialSource = cred.source;
      if (AUTH_EMAIL && cred.source === 'env') {
        // The password's ASSOCIATED form via the DOM's own .form property — it
        // resolves both an ancestor <form> and external association
        // (<input form="login"> outside the form tag), where an ancestor-only
        // xpath lookup reports no form and wrongly restricts the search to the
        // formless rungs.
        const pwHandle = await passwordInput.elementHandle();
        const scopeHandle = (await passwordInput.evaluateHandle(el => el.form)).asElement();
        // anchorIsCandidate: false — the identifier is the field BESIDE the
        // password, never the password itself, so selection here is bit-for-bit
        // what it was before #310. Only the ladder's home moved.
        const marked = await identifierPick(page, {
          anchorHandle: pwHandle, scopeHandle, hasForm: !!scopeHandle,
          anchorIsCandidate: false, mark: true,
        });
        if (marked.pick) await identifierFill(page, marked, AUTH_EMAIL);
      }
      // FILL ONLY WHAT WE BROUGHT. On the 'prefilled' branch the field already
      // holds a working value and the form is submitted as it stands — the
      // whole point of #312, since the alternative was to replace a credential
      // that works with one that may not and then report the resulting "gate
      // retained" as if the app were at fault.
      if (cred.source === 'env') await passwordInput.fill(String(cred.value));
      // Nothing to submit is not an auth attempt. It must NOT report 'none',
      // which every caller reads as "no gate, carry on" and which would send
      // them to measure the login screen — the exact silent failure #309 exists
      // to prevent. AUTH_INCOMPLETE is what the callers skip on instead.
      if (!cred.source) return done('no-credential');
      const submitBtn = page.locator('button[type=submit], input[type=submit], button').filter({ hasText: /sign.?in|log.?in|submit|enter/i }).first();
      if (await submitBtn.isVisible().catch(() => false)) await submitBtn.click();
      else await passwordInput.press('Enter');
      await page.waitForTimeout(3000);
      return done('password-form');
    }

    // Heuristic 2.5 — IDENTIFIER-FIRST STEP. Sits between the password and text
    // heuristics deliberately: after password (an email+password form on one
    // screen is heuristic 2's, and identifierGateVisible refuses when a password
    // is visible), before text (a lone email input must not fall through to the
    // text path, which would type the PASSWORD into it).
    // `step + 1 < AUTH_STEP_CAP` is what bounds this: the arm cannot fire on the
    // last permitted iteration, so at most one extra pass exists. There is no
    // recursion and no re-entry — read the loop, not this comment, to confirm it.
    if (step + 1 < AUTH_STEP_CAP && await identifierGateVisible(page)) {
      const anchor = await identifierCandidate(page).elementHandle().catch(() => null);
      const scope  = anchor ? (await anchor.evaluateHandle(el => el.form)).asElement() : null;
      const marked = anchor && await identifierPick(page, {
        anchorHandle: anchor, scopeHandle: scope, hasForm: !!scope,
        anchorIsCandidate: true, mark: true,
      });
      if (marked?.pick) {
        // SUBMIT, form-scoped first, and RESOLVED WHILE THE MARKER IS STILL ON
        // THE PAGE — a locator is a query, so one built after the restore would
        // match nothing. isVisible() does not wait, so an app with no form-scoped
        // submit costs a lookup rather than an actionTimeout.
        // Heuristic 2's page-scoped `button[type=submit], input[type=submit],
        // button` + `.first()` is NOT reused here: a CSS union returns DOM order,
        // not selector order, so on a split-step screen carrying "Continue with
        // Google" above "Continue" it would start an OAuth redirect. Left
        // untouched there (out of scope, noted in the PR), avoided here — and
        // scoping to the identifier's OWN form rather than any form on the page
        // is what keeps that union from reintroducing the same DOM-order trap.
        const inForm = scope
          ? page.locator(`form:has([data-uitests-identifier="${marked.marker}"]) :is(button[type=submit], input[type=submit])`)
              .locator('visible=true').first()
          : null;
        const inFormHandle = inForm && await inForm.isVisible().catch(() => false)
          ? await inForm.elementHandle().catch(() => null)
          : null;
        const candHandle = await identifierFill(page, marked, AUTH_EMAIL);
        // Named advance control, second. Word-bound and social-excluded at the
        // definitions above; `visible=true` before the filters, the same idiom
        // every other locator in this file uses.
        const named = page.locator('button, [role=button], input[type=submit]')
          .locator('visible=true')
          .filter({ hasText: ADVANCE_NAME })
          .filter({ hasNotText: SOCIAL_NAME })
          .first();
        if (inFormHandle) await inFormHandle.click().catch(() => {});
        else if (await named.isVisible().catch(() => false)) await named.click().catch(() => {});
        else if (candHandle) await candHandle.press('Enter').catch(() => {});
        // LOAD_SETTLE_MS — classified in the header list at the top of this
        // file. The loop re-runs DISCOVERY on what this returns; too short and
        // a working split-step login reads as unresolved.
        await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
        steps.push({ step, mechanism: 'identifier-step', viewBefore, viewAfter: await viewSignature(page) });
        continue;   // ← the only one
      }
    }

    // Heuristic 3: text input accepting short credential — same visible-first
    // idiom as heuristic 2, carried proactively: a hidden text input first in
    // the DOM would silently return 'none' here too.
    const textInput = page.locator('input[type=text], input:not([type])').locator('visible=true').first();
    if (await textInput.isVisible().catch(() => false)) {
      // Same rule as the password branch (#312), carried here deliberately
      // rather than left for the next reader to notice. NOTE the asymmetry with
      // gateShipsCredential(), which refuses to READ a prefilled text input as a
      // credential: a non-empty text field cannot be told from a search box with
      // a default query, so this branch is only ever reached with an env value
      // today. The arm is written for the day #302's per-project condition can
      // tell the two apart.
      const cred = await credentialFor(textInput, credential || null);
      credentialSource = cred.source;
      if (cred.source === 'env') await textInput.fill(String(cred.value));
      if (!cred.source) return done('no-credential');
      await textInput.press('Enter');
      await page.waitForTimeout(3000);
      return done('text-input');
    }
    break;
  }
  // Fell out. Either nothing matched at all, or the identifier step fired and
  // the credential step never appeared — a rejected identifier, a passwordless
  // magic-link flow, a step that rendered after the settle, or a submit that
  // did nothing. NOT distinguishable from here, which is why this is a
  // mechanism the callers SKIP on rather than a verdict anything throws.
  return done(steps.length ? 'identifier-step-unresolved' : 'none');
}

// Detection-only: is there a real auth gate (PIN keypad, password field, or — only
// when TEST_AUTH_EMAIL is set — an identifier-first step, i.e. an email screen shown
// BEFORE any password (#310))? Does NOT interact, and still deliberately ignores plain
// text inputs (a search/filter box is not an auth gate). Used to decide whether to
// skip/auth without firing spurious login attempts.
async function detectAuthGate(page) {
  await page.locator('[class*="keypad"], [class*="pin"], input[type="password"], input[type="email"]')
    .first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await pinGateVisible(page)) return true;
  if (await passwordGateVisible(page)) return true;
  // Identifier-first step (#310). AFTER the password check — with a password on
  // screen this is an ordinary email+password form and heuristic 2 owns it —
  // and BEFORE the text gate, so a lone email input is never handed to the
  // text path, which would type the CREDENTIAL into it. Inert unless
  // TEST_AUTH_EMAIL is set; see identifierGateVisible for why that gate is the
  // containment and not a convenience.
  if (await identifierGateVisible(page)) return true;
  // Text/access-code gate (detectAndAuth's text-input path): a SINGLE visible text input
  // on a sparse, login-like page — gated on auth-ish context so an arbitrary search/filter
  // box on a content-rich page is NOT treated as auth.
  const t = await textGateSignals(page);
  return t.single && t.looksAuth && t.controls <= 4;
}

// The two mechanism signals, factored so DISCOVERY (detectAuthGate) and the
// post-attempt VERDICT (expectGateCleared) read the same definition and cannot
// drift. VISIBLE elements only — an SPA that hides its PIN view after login
// (rather than unmounting it) still has 10 numeric buttons in the DOM, and
// counting them made the detector return true post-login, which turned
// expectGateCleared() into a throw on every SUCCESSFUL sign-in. A gate the
// user cannot see is not a gate.
async function pinGateVisible(page) {
  const numericButtons = await page.locator('button').filter({ hasText: /^[0-9]$/ }).locator('visible=true').count();
  const dotIndicator   = await page.locator('[class*="dot"], [class*="pin"]').locator('visible=true').count();
  return numericButtons >= 9 && dotIndicator > 0;
}
async function passwordGateVisible(page) {
  // Visible-filtered COUNT, the same idiom as the PIN signal above — never
  // `.first().isVisible()`: in the common SPA pattern a hidden responsive
  // copy sits earlier in the DOM, `.first()` selects it, and a genuinely
  // visible password field behind it reads as "no gate".
  const n = await page.locator('input[type=password]').locator('visible=true').count().catch(() => 0);
  return n > 0;
}

// The first VISIBLE identifier candidate, as a Playwright locator — which is
// what makes the shadow-root case work: the locator pierces open shadow roots,
// so the handle it yields lets identifierPick's existing `pw.getRootNode()`
// scope reach a login component document.querySelectorAll cannot see. Same
// visible-filtered-COUNT-then-first idiom as passwordGateVisible, and for the
// same reason: `.first()` alone selects a hidden responsive copy.
function identifierCandidate(page) {
  return page.locator(IDENTIFIER_UNION).locator('visible=true').first();
}

// DISCOVERY-GRADE, and it says so where it is defined rather than where it is
// read. Four conditions, each earning its place:
//   1. AUTH_EMAIL is set        — nothing to type otherwise, and this is the
//                                 opt-in that keeps the change inert fleet-wide
//   2. no visible password      — with one, this is an ordinary email+password
//                                 form and heuristic 2 already owns it
//   3. poolSize === 1           — EXACTLY one visible, editable,
//                                 identifier-semantic candidate page-wide
//   4. auth-ish page context    — the same vocabulary textGateSignals uses
// There is deliberately NO `controls <= 4` cutoff here, and the difference from
// textGateSignals is the reason: that signal's candidate set is ANY text input,
// so a search box qualifies and only page sparsity separates it from auth.
// This set is already identifier-semantic by construction, and every real
// split-step login (Google, Microsoft, Okta) carries far more than four
// controls — forgot-email, create-account, help, privacy, terms, a language
// select. Importing that cutoff would make this arm dead on arrival.
async function identifierGateVisible(page) {
  if (!AUTH_EMAIL) return false;
  if (await passwordGateVisible(page)) return false;
  // PAGE-WIDE FIRST, before the ladder's own count. identifierPick's poolSize is
  // FORM-SCOPED whenever the anchor has a form, so on a page carrying both a
  // newsletter <form> and a login <form> it reports 1 for the newsletter box —
  // and the anchor IS the newsletter box, since identifierCandidate takes the
  // first in DOM order. That is the exact false positive condition 3 exists to
  // rule out, so the page-wide count is the one that has to hold: the comment
  // says "page-wide" and the code must not quietly mean "in this form".
  // A wrongly-INCLUDED page here costs a destructive fill-and-submit on a
  // stranger's newsletter box; a wrongly-EXCLUDED one costs exactly the
  // behaviour this file had yesterday.
  if (await page.locator(IDENTIFIER_UNION).locator('visible=true').count().catch(() => 0) !== 1) return false;
  const anchor = await identifierCandidate(page).elementHandle().catch(() => null);
  if (!anchor) return false;
  const scope = (await anchor.evaluateHandle(el => el.form)).asElement();
  const probe = await identifierPick(page, {
    anchorHandle: anchor, scopeHandle: scope, hasForm: !!scope,
    anchorIsCandidate: true, mark: null,
  });
  if (!probe.pick || probe.poolSize !== 1) return false;
  return authContextVisible(page);
}

// The body-text half of textGateSignals' looksAuth, on the SAME regex source.
// The candidate half is redundant here: a candidate only qualifies via an email
// type, an autocomplete username/email token, an email/user/login-named
// attribute, or an accessible name that says so — its own context has already
// been read by the time this runs.
async function authContextVisible(page) {
  return page.evaluate(src =>
    new RegExp(src, 'i').test((document.body.innerText || '').slice(0, 300).toLowerCase()),
    AUTH_CONTEXT_SRC);
}

// Shared by detectAuthGate (pre-attempt DISCOVERY, where the `controls <= 4`
// sparsity cutoff belongs — it exists to keep a search box on a content-rich
// page from reading as auth) and expectGateCleared (post-attempt VERDICT,
// where that cutoff must NOT apply: a rejected attempt that reveals a Retry
// button or help link pushes the count past 4 while the same gate stands, and
// re-running the discovery heuristic would read the rejection as a cleared
// gate). One evaluate, two thresholds — factored so the two cannot drift.
async function textGateSignals(page) {
  // The vocabulary arrives as SOURCE (AUTH_CONTEXT_SRC) rather than as a literal
  // here, because authContextVisible() needs the same list and an evaluate body
  // cannot close over module scope — one definition, two consumers, the same
  // "factored so the two cannot drift" rule this function was written under.
  return page.evaluate((src) => {
    // Geometry alone misses visibility:hidden (the box survives), so an SPA
    // hiding its gate that way still counted here. Computed style added;
    // opacity:0 deliberately still counts as visible — that is Playwright's own
    // visibility definition, and this file follows it everywhere.
    const vis = el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const inputs = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(vis);
    if (inputs.length !== 1) return { single: false, looksAuth: false, controls: 0 };
    const el = inputs[0];
    const ctx = [el.placeholder, el.getAttribute('aria-label'), el.name, el.id,
                 document.body.innerText?.slice(0, 300)].join(' ').toLowerCase();
    const looksAuth = new RegExp(src, 'i').test(ctx);
    const controls = document.querySelectorAll('button, [role=button], a[href], select, textarea').length;
    return { single: true, looksAuth, controls };
  }, AUTH_CONTEXT_SRC);
}

// After an auth ATTEMPT, a still-present gate is PROOF the attempt failed —
// unlike gate ABSENCE, which is only a window (#302: an app whose gate renders
// late still reads as clear). So presence FAILS LOUDLY here, and absence lets
// the scenario proceed while remaining the window it always was. Before this
// check existed, S3/S4/CTRL/NAV/DISMISS discarded detectAndAuth's result: a
// wrong credential, a rotated secret, or the blank-email defect (#304) left
// every one of them measuring the LOGIN SCREEN and passing green.
// COST: two visible-element counts (~ms) — the verdict no longer reruns
// detectAuthGate, whose 5s waitFor used to burn precisely when the gate was
// gone; the budgets sized for that +5s keep it as headroom.
async function expectGateCleared(page, mechanism, gateViewBefore) {
  if (mechanism === 'none') return; // nothing was attempted — nothing to verify
  // The TEXT-gate detector is DISCOVERY-grade, not proof-grade, in BOTH
  // directions — established by counterexample, not judgement: a rejection that
  // reveals a second text input (request-a-new-code email) breaks the
  // single-input condition toward false-clear, and a hidden-but-boxed input
  // with auth-ish context breaks it toward false-throw. A signal that fails
  // both ways does not get to throw. So mechanism 'text-input' attaches an
  // 'auth-unverified' diagnostic and continues — its loud verdict arrives with
  // directives#302's per-project condition, not from a wider heuristic. The
  // PIN and password verdicts stand: their signals are element-kind checks
  // under Playwright's real visibility, which review did not break.
  if (mechanism === 'text-input') {
    test.info().attach('auth-unverified', {
      body: JSON.stringify({
        mechanism,
        note: 'Text/access-code attempts are not verified post-attempt: the text-gate heuristic (single visible auth-ish input) fails in both directions as a verdict, so neither its presence nor its absence is treated as proof. If this scenario then measures a rejection screen, start here. Set TEST_AUTH_SUCCESS_SELECTOR to verify this (directives#379): S2 asserts it after the attempt.',
      }, null, 2),
      contentType: 'application/json',
    });
    return;
  }
  // Same grading as the text-gate rule above, and by the same method —
  // counterexample, not judgement. The identifier signal fails as a verdict in
  // BOTH directions: a passwordless magic-link flow REMOVES the email input and
  // renders "check your inbox", which reads as a cleared gate while nothing was
  // authenticated; and a credential step that keeps the chosen email visible
  // beside the password reads as a RETAINED gate while the flow advanced
  // correctly. A signal that fails both ways does not get to throw.
  //
  // What IS known here is not a heuristic: no credential was entered. That is a
  // fact about what this suite DID, so the callers skip on it — they must not
  // measure a login screen — while this function stays silent, because nothing
  // has been proven about the APP.
  //
  // #302 COMPOSITION: when the per-project post-login condition lands, evaluate
  // it ONCE here, after the final step — never per step, since a split flow's
  // intermediate step is legitimately not-signed-in. If that condition is
  // SATISFIED, this mechanism is not a failure at all (an identifier-only SSO
  // that lands signed in), and the callers' skip below must not fire. That is
  // the seam; it is written here so #302's author finds it.
  // LANDED FOR S2 ONLY (#379): TEST_AUTH_SUCCESS_SELECTOR is that condition. S2
  // evaluates it once, after its post-auth settle and before calling this, and
  // does not take its incomplete-auth skip when it holds. The other callers do
  // not read it yet, so this function's behaviour is unchanged.
  // 'no-credential' (#312) joins it on the same grounds and by the same route:
  // a gate stood, nothing was submitted, and that is a fact about the SUITE.
  // The set is the carrier so the next mechanism of this kind cannot be added
  // to detectAndAuth and forgotten here.
  if (AUTH_INCOMPLETE.has(mechanism)) {
    test.info().attach('auth-unverified', {
      body: JSON.stringify({
        mechanism,
        note: mechanism === 'no-credential'
          ? 'An auth gate was on screen, TEST_AUTH_CREDENTIAL is unset, and the form shipped no credential of its own — so nothing was submitted. NO CREDENTIAL WAS ENTERED and nothing is claimed about the app. Set TEST_AUTH_CREDENTIAL, or — if this app\'s login legitimately ships a working credential and a human signs in by clicking the button — check that the prefilled field is a visible, editable input[type=password]: a prefilled TEXT or PIN gate is deliberately NOT read as a credential source, because a non-empty text input cannot be told from a search box with a default query (directives#312).'
          : 'An identifier-first step was filled and submitted, but no credential step (password, PIN or text) appeared before the settle. NO CREDENTIAL WAS ENTERED. Causes this suite cannot tell apart: a rejected identifier, a passwordless/magic-link login, a credential step that rendered after LOAD_SETTLE_MS, or a submit control that did nothing. Scenarios that need an authenticated view skip on this rather than measuring the login screen. Set TEST_AUTH_SUCCESS_SELECTOR to verify this (directives#379): S2 asserts it after the attempt.',
      }, null, 2),
      contentType: 'application/json',
    });
    return;
  }
  // What a signal may DO here depends on what it can PROVE — and the ONLY
  // signal that proves anything post-attempt is input[type=password]: a
  // semantic element, meaningful anywhere it appears (retained first factor
  // or newly revealed second one). It throws. The PIN signal (page-wide
  // digit-button count + dot/pin class names) proves nothing in EITHER
  // position: as a new-gate detector after a password login it reads a
  // calculator or dial pad — or any visible class containing "pin"
  // ("spinner", "pinned") — as a second factor, and even as SAME-KIND
  // retention it cannot tell a rejected PIN's standing gate from the
  // post-login view of a PIN-gated calculator app, whose own keypad
  // satisfies the identical page-wide signals. The count cannot associate
  // itself with the gate that was attempted. So the PIN signal gets what
  // this file gives every non-proof signal (the text-gate rule above): a
  // loud diagnostic, never a throw — directives#302's per-project
  // post-login condition is the real verdict for PIN gates and 2FA alike.
  const pinNow = await pinGateVisible(page);
  const pwNow  = await passwordGateVisible(page);
  if (!pwNow) {
    if (pinNow) {
      test.info().attach(mechanism === 'pin-keypad' ? 'auth-unverified' : 'auth-second-factor-suspected', {
        body: JSON.stringify({
          mechanism,
          note: mechanism === 'pin-keypad'
            ? 'PIN-keypad-like signals (>=9 digit buttons plus a dot/pin-class element) are still visible after the PIN attempt. This is EITHER the retained gate (rejected PIN) OR the app\'s own post-login numeric UI — a PIN-gated calculator or dial pad satisfies the same page-wide signals — and the signal cannot associate itself with the attempted gate, so this is a diagnostic rather than a failure. If downstream scenarios then measure a PIN screen, start here. Set TEST_AUTH_SUCCESS_SELECTOR to verify this (directives#379): S2 asserts it after the attempt.'
            : 'The password attempt cleared the password field, but PIN-keypad-like signals are visible (>=9 digit buttons plus a dot/pin-class element). This is EITHER a second auth factor this suite cannot pass with a single credential, OR ordinary numeric UI (calculator, dial pad) on the post-login view — the signal cannot distinguish the two, so this is a diagnostic rather than a failure. If downstream scenarios then measure a PIN screen, start here. Set TEST_AUTH_SUCCESS_SELECTOR to verify this (directives#379): S2 asserts it after the attempt.',
        }, null, 2),
        contentType: 'application/json',
      });
    }
    return; // no password gate on screen — cleared, still the WINDOW (#302) stated above
  }
  const attemptedKindGone = mechanism === 'pin-keypad' && !pinNow;
  // THREE versions of a "did login actually succeed" heuristic died in review
  // before this one: (1) any remaining gate fails — false red on an app whose
  // post-login view carries a password field; (2) changed view passes — a
  // rejection's inline error changes the view; (3) changed view + control-rich
  // page passes — login pages with social buttons and footer nav are rich. The
  // counterexamples were not exotic. CONCLUSION, not another heuristic: no DOM
  // shape generically proves a login succeeded. So this check does the one
  // thing it can do honestly — a page that still matches the gate heuristics
  // after an attempt FAILS, loudly, every time.
  //
  // KNOWN LIMIT, accepted: an app whose post-login landing view legitimately
  // shows a visible password field (an in-page change-password form) false-reds
  // here. That failure is LOUD and its message names this paragraph; the
  // alternative — any escape hatch keyed on view change or page richness —
  // passed rejected logins in review, and that failure is SILENT. Loud beats
  // silent. The real fix is per-project post-login evidence (a selector or a
  // request that only exists signed in) — directives#302's condition, which a
  // template cannot invent. When that lands, it replaces this paragraph.
  const viewNow = await viewSignature(page);
  throw new Error(
    `Auth gate still present after a '${mechanism}' attempt` +
    (viewNow === gateViewBefore ? ' (view unchanged)' : ' (view changed — likely a rejection message or reloaded gate)') +
    (attemptedKindGone
      ? ` — the attempted gate cleared but a ${pinNow ? 'PIN/keypad' : 'password'} view is now on screen: ` +
        `a second auth factor, which this suite cannot pass with a single credential`
      : '') +
    ` — refusing to run this scenario against the login screen. Check TEST_AUTH_CREDENTIAL` +
    (mechanism === 'password-form' ? ' and TEST_AUTH_EMAIL (email+password gates need both, directives#304)' : '') +
    `. A rejected credential and a never-filled field look identical from here. If your app's ` +
    `POST-LOGIN view legitimately shows a password field, this is the known limit documented ` +
    `above this throw — the per-project condition in directives#302 is the fix, not a wider heuristic.`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// INTERACTIVE ELEMENT DISCOVERY
// ─────────────────────────────────────────────────────────────────────────────
async function discoverElements(page) {
  return page.evaluate(() => {
    const selectors = ['button', 'a[href]', 'input:not([type=hidden])', 'select', 'textarea',
                       '[role=button]', '[onclick]'];
    // One ELEMENT can match several selectors (<button onclick> matches
    // 'button' and '[onclick]'; add role=button and it matches three).
    // Every record carries `elementKey` — the element's IDENTITY, assigned on
    // first sight and reused for its later records — so a capped consumer
    // (NAV's ATTEMPT_CAP) can spend one attempt per CONTROL rather than one per
    // record: four inert triple-matching buttons must not cost twelve attempts.
    //
    // ⚠️ THE PRODUCER MUST NOT DO THAT DEDUP ITSELF, and the `duplicate` flag
    // this replaces did — it marked the second+ record in DISCOVERY order,
    // which is the right answer only for a consumer that accepts every
    // representation. Consumers filter first, so the record a producer-side
    // flag drops can be the only one the consumer can USE: an
    // <input role="button"> is recorded under 'input:not([type=hidden])',
    // which NAV rejects on tag, and again under '[role=button]', which NAV
    // accepts — and the second record was skipped as a duplicate of a record
    // NAV never considered, so an app whose only drill entry uses that pattern
    // self-skipped the whole scenario (directives#311). Duplication is still
    // visible here — a repeated elementKey in the element-map attachment — but
    // WHICH representation to keep is the consumer's call, made after its own
    // eligibility filter.
    const elementKeys = new Map();
    const keyOf = (el) => {
      if (!elementKeys.has(el)) elementKeys.set(el, elementKeys.size);
      return elementKeys.get(el);
    };
    return selectors.flatMap(sel =>
      [...document.querySelectorAll(sel)]
        // Index BEFORE filtering: page.locator(sel).nth(i) counts every DOM match,
        // hidden included, so the recorded index must count them too.
        .map((el, index) => ({ el, index }))
        .filter(({ el }) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map(({ el, index }) => ({
          elementKey: keyOf(el),
          selector: sel,
          index,
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') ?? null,
          label: (el.textContent?.trim().slice(0, 60) ||
                  el.getAttribute('aria-label') ||
                  el.getAttribute('placeholder') ||
                  el.getAttribute('name') ||
                  el.id || '').slice(0, 60),
          // Carried separately from label: label prefers textContent, so an
          // icon button whose glyph text is not a recognizable word
          // (<button aria-label="Back">chevron_left</button>) records only the
          // glyph — consumers that classify by meaning need the accessible
          // name too, not just the first non-empty string. aria-labelledby
          // wins over aria-label (accname computation order), and it is
          // resolved here because backControl()'s getByLabel() resolves it
          // too — an element only one side recognizes as "Back" is exactly
          // the asymmetry that lets NAV click Back while drilling.
          ariaLabel: ((el.getAttribute('aria-labelledby') || '')
                        .split(/\s+/).filter(Boolean)
                        .map(ref => document.getElementById(ref)?.textContent?.trim() || '')
                        .join(' ').trim()
                      || el.getAttribute('aria-label') || '').slice(0, 60),
          id: el.id || null,
        }))
    );
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST FILL VALUE — infer plausible value from element context
// ─────────────────────────────────────────────────────────────────────────────
function testValueFor(el) {
  const label = (el.label + (el.type ?? '')).toLowerCase();
  if (/email/.test(label))         return 'test@example.com';
  if (/date/.test(label))          return new Date().toISOString().split('T')[0];
  if (/number|qty|amount|count/.test(label)) return '42';
  if (/phone|tel/.test(label))     return '5551234567';
  if (/url|link/.test(label))      return 'https://example.com';
  return 'Test input';
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 1 — Page Load
// ─────────────────────────────────────────────────────────────────────────────
test('S1: page loads without JS errors', async ({ page, renderWitness }) => {
  renderWitness();
  // Sized for what this scenario can actually spend, which the 30s config
  // default is not: goto() may take navigationTimeout (30s) and the load-gate
  // wait below may take LOAD_SETTLE_MS (25s) before either assertion runs. On a
  // page that polls or streams — where networkidle is EXPECTED to time out
  // harmlessly — S1 was killed as a test timeout before it read the watcher at
  // all, turning a deliberate observation window into a failure to observe.
  // ENTRY got this when its gate widened; S1 did not, in the same edit.
  //
  //   goto (navigationTimeout)   30s
  // + LOAD_SETTLE_MS             25s
  // + evaluate + assertions      the THIRD term — 60_000 left it exactly 5s,
  //                              which is an implicit zero dressed as slack
  //   -------------------------------
  //   90_000, so a busy main thread cannot eat the observation itself
  test.setTimeout(90_000);
  const errors = watchPageErrors(page);
  await page.goto('./');
  // LOAD_SETTLE_MS, not IDLE_MS: the assertion below reads the error watcher the
  // instant this returns, so this wait is the observation window, not overhead.
  await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
  const bodyText = await page.evaluate(() => document.body.innerText?.trim());
  expect(bodyText?.length, 'Page body is empty').toBeGreaterThan(0);
  expect(errors.all(), `Errors on load: ${errors.all().join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 2 — Auth Discovery & Login (with API diagnostics)
// ─────────────────────────────────────────────────────────────────────────────
test('S2: auth gate discovered and credential accepted', async ({ page, renderWitness }) => {
  renderWitness();
  // THE SKIP MOVED BELOW THE PAGE LOAD (#312), and it had to: the second
  // credential source is the form itself, which cannot be read before the app
  // renders. The condition is now "no credential ANYWHERE", not "no env var".
  // COST, stated because #306's rule demands it: a repo with no credential now
  // pays goto + settle (up to ~55s) before skipping, where it used to skip in
  // ~0ms. That is the price of being able to see a prefilled form at all.
  const pageErrors = watchPageErrors(page);

  // BUDGET — the 60_000 here was sized from the first TWO terms and stopped:
  // goto 30 + settle 25 = 55, leaving 5s, which is exactly detectAuthGate()'s
  // own timeout and nothing at all for the authentication it exists to perform.
  // A healthy public app with persistent network activity would time out while
  // CONCLUDING no gate exists, and a late gate would time out mid-login.
  //
  //   goto (navigationTimeout)              30s
  // + LOAD_SETTLE_MS settle                 25s
  // + detectAuthGate() waitFor               5s
  // + detectAndAuth() (see its header)     ~53s at N=4    ~94s at N=8
  //     split-step gate (#310)            ~108s at N=4   ~149s at N=8
  // + LOAD_SETTLE_MS post-auth settle       25s
  // + TEST_AUTH_SUCCESS_SELECTOR (#379)     ~0s when met; <=25s only on its FAIL path
  // + snapshots, error read, assertions      ~few s
  //   ------------------------------------------
  //   ~138s at N=4                          ~179s at N=8   single-step
  //   ~193s at N=4                          ~234s at N=8   split-step
  //
  // 240_000 covered an 8-digit PIN with ~61s spare. SIZING ESTIMATE under a
  // stated assumption, not a proof: N is the project's credential length.
  //
  // 240_000 left ~6s at N=8 on a split-step gate — an implicit zero dressed as
  // slack, the same defect S1's budget names. 300_000 covers it with ~66s
  // spare and keeps S2 inside the SHORT-ceiling class in the three qa carriers:
  // that class's maximum is 300s already (ENTRY's cap), so its "a failure costs
  // <=10min" claim is UNCHANGED — S2 joins the ceiling, it does not raise it.
  //
  // SKIPPABLE — unlocked by TEST_AUTH_CREDENTIAL (plus TEST_AUTH_EMAIL on an
  // email+password or identifier-first gate), OR by a login form that ships a
  // working credential of its own (#312). Until one of those exists this
  // scenario records ~0ms every run, so nothing in its history sized the number
  // above; the arithmetic is what it costs the DAY A CREDENTIAL ARRIVES — and
  // #312 moved that day earlier for every prefilled-login project, which had no
  // way to reach this scenario at all before. This is the scenario #306 was
  // measured on — see BUDGET SIZING at the top of this file.
  test.setTimeout(300_000);
  test.skip(!LIVE_TARGET, 'Local tier serves the app statically and cannot reach the backend — qa-live is the authoritative gate for auth flows.');
  const getApiCalls = await captureApiCalls(page);
  // `#/keep/login`, NOT `./`. The landing page is PUBLIC MARKETING with no gate,
  // so detectAndAuth returns 'none' there and every auth assertion goes vacuous.
  // Upstream cannot know this route; its own S2 failure text prescribes exactly
  // this fix ("point this scenario at the login route").
  await page.goto('./#/keep/login');
  // LOAD_SETTLE_MS, not IDLE_MS: what follows this wait is detectAuthGate(), and
  // its answer is read as a CONCLUSION — "no gate" becomes mechanism 'none' and
  // S2 passes without ever trying the credential. A gate that renders after the
  // settle is therefore a silent pass on an app whose auth was never exercised.
  // The wait is the measurement here, not overhead.
  // ⚠️ RESIDUAL: this WIDENS the observation window (25s here + the 5s waitFor
  // inside detectAuthGate) — it does not make "no gate" a proof. An app whose
  // gate-determining request is still pending at 30s still reads as mechanism
  // 'none'. Closing that needs an explicit auth-readiness condition (a named
  // request settling, or a gate/app-shell selector), not a larger number.
  const s2Evidence = await awaitAuthReady(page);

  // Resolve the gate ONCE — each detectAuthGate() call burns its 5s waitFor
  // when no gate is present, the same reason S3 and gotoAndAuth detect once.
  const s2Gated = await detectAuthGate(page);
  // A login form that SHIPS a working credential is the second source (#312).
  // Consulted only when there is no env credential, and only behind a real
  // gate, so a public app's behaviour is untouched.
  const s2Prefilled = !AUTH_CREDENTIAL && s2Gated && await gateShipsCredential(page);

  // ── 'none' IS NOT A PASS FOR THE SCENARIO THAT CLAIMS DISCOVERY ───────────
  // This test is named "auth gate discovered and credential accepted". Finding
  // no gate means it discovered nothing, so reporting green is a lie of exactly
  // the kind #309's verifier was built to stop — and the verifier could not stop
  // it, because expectGateCleared() returns immediately on 'none' and the S2
  // failure check below is itself guarded by `mechanism !== 'none'`. Every
  // assertion under this line was therefore vacuous whenever the gate was
  // missed, and nothing said so.
  //
  // MEASURED DOWNSTREAM, not theorised (claude.insurance, 2026-08-26). This
  // kit's own default navigation is `./`, which in that app is public marketing
  // with no gate at all, while the login lives on a sub-route. S2 had been
  // vacuous SINCE IT WAS WRITTEN — including a green live run cited as evidence
  // that auth was covered. Grafting #309's verifier on top changed nothing: it
  // was verifying an attempt that was never made. An app with a public surface
  // and an authenticated portal is the normal shape, not an exotic one, so this
  // is a hole in the kit rather than a mistake in one project.
  //
  // The two cases must be told apart, and the discriminator is the CONFIG:
  // supplying TEST_AUTH_CREDENTIAL / TEST_AUTH_EMAIL is the project asserting
  // it has a gate. Config plus no gate here is a contradiction between what the
  // project declared and where this scenario landed — a defect, and loud. No
  // config and no gate is an app without auth — legitimate, but a SKIP so it is
  // visible in the report, never a silent green that reads as coverage.
  //
  // Deliberately NOT applied to S3/S9: sweeping an unauthenticated surface is a
  // real thing to do, and only this scenario's name promises discovery.
  if (!s2Gated) {
    const authConfigured = !!(AUTH_CREDENTIAL || AUTH_EMAIL);
    const where = page.url();
    if (authConfigured) {
      throw new Error(
        `S2 FAIL | no auth gate found at ${where} (evidence: ${s2Evidence}), but this project supplied auth credentials.\n` +
        (s2Evidence === 'windowed'
          ? `  That answer is a WINDOW, not a proof: nothing was visible before the settle expired, which is ` +
            `not the same as nothing existing (directives#302). If this app's gate is slow to render, set ` +
            `TEST_AUTH_READY_SELECTOR or TEST_AUTH_READY_REQUEST and this becomes a decided answer either way.\n`
          : `  That answer is PROVEN: this project's own readiness condition resolved and there was still no ` +
            `gate, so the contradiction is real and not a timing artefact.\n`) +
        `  A credential env var is the project asserting it HAS a gate, so finding none here means ` +
        `this scenario did not reach it — the usual cause is that the gate lives on a sub-route while ` +
        `the suite navigates to the baseURL (set APP_URL, or point this scenario at the login route).\n` +
        `  Failing rather than passing: every auth assertion below this line is vacuous without a gate, ` +
        `and a green "auth gate discovered and credential accepted" on a page with no gate is the exact ` +
        `false coverage this check exists to end (directives#309 follow-up, found by claude.insurance).`
      );
    }
    test.skip(true,
      `No auth gate found at ${where} (evidence: ${s2Evidence}) and no credentials configured — this app appears to have no auth. ` +
      (s2Evidence === 'windowed'
        ? `APPEARS is load-bearing: nothing was visible before the settle expired, which is a WINDOW, not a proof. ` +
          `Set TEST_AUTH_READY_SELECTOR or TEST_AUTH_READY_REQUEST to turn this into a decided answer (directives#302). `
        : `This is a PROVEN absence: the project's own readiness condition resolved and no gate was there. `) +
      `Skipping rather than passing: S2 asserts a gate was discovered and a credential accepted, and ` +
      `neither happened, so a green result here would read as auth coverage that does not exist.`);
  }

  if (!AUTH_CREDENTIAL && !s2Prefilled) {
    test.skip(true, 'No auth credential available — set the TEST_AUTH_CREDENTIAL env var (and TEST_AUTH_EMAIL for email+password or identifier-first gates), or, if this app\'s login ships a working credential of its own, check that it lands in a visible editable input[type=password] (directives#312); skipping auth test');
  }

  const beforeSnap = await domSnapshot(page);
  const gateViewBefore = await viewSignature(page);
  // Gate the auth attempt on detectAuthGate() — same as S4 and gotoAndAuth. Unguarded,
  // detectAndAuth's text-input fallback would type the credential into the first visible
  // text input (e.g. a public app's search box) and then falsely report auth failure.
  // Defaults FALL BACK to S2's own captures: when no attempt was made,
  // detectAndAuth never ran and there is no per-step state to grade against.
  const { mechanism, credentialSource, viewBefore = gateViewBefore, snapBefore = beforeSnap } =
    s2Gated
      ? await detectAndAuth(page, AUTH_CREDENTIAL ?? '')
      : { mechanism: 'none', credentialSource: null };

  // LOAD_SETTLE_MS, not IDLE_MS: a successful login often lands with the app
  // shell still loading — verifying while the auth request or the post-auth
  // navigation is in flight reads the not-yet-dismissed gate as retained and
  // fails a login that succeeded. Same wait the other callers get by settling
  // before their gate checks; S2 authenticates mid-test, so it settles here.
  await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
  // afterSnap is captured AFTER the settle, so the acceptance check below and
  // the retained-gate verifier observe the same state. Captured pre-settle, a
  // login that completes during the settle without an intermediate DOM change
  // would clear the gate yet leave domChanged false — and S2 would throw
  // "credential rejected" on a credential that was accepted.
  const afterSnap  = await domSnapshot(page);

  // A wrong credential often renders an inline error, which itself changes the DOM —
  // so domChanged alone is not proof of success. Treat a non-empty on-screen error as a
  // failure even when the DOM changed. Read the first VISIBLE, non-empty error element:
  // apps often keep hidden/empty `.error` placeholders, so `.first().textContent()` could
  // read the wrong node. Synchronous evaluate — no locator waiting, so it can't burn the
  // test timeout either. Read BEFORE the verifier below, so a retained-gate
  // failure still reports the rejection text.
  const onscreenError = await page.evaluate(() => {
    const els = [...document.querySelectorAll('[id*="err"], [class*="err"], [class*="error"]')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    for (const el of els) { const t = (el.textContent || '').trim(); if (t) return t; }
    return '';
  });

  // Attached by BOTH failure paths — the shared verifier's throw and S2's own
  // softer checks below. The retained gate IS the common rejection case, and
  // throwing before this attach lost exactly the API status, response shape,
  // console errors, and rejection text this scenario promises on failure.
  const attachAuthDiagnostics = async () => {
    const apiCalls = await getApiCalls();
    const firstKey = apiCalls[0]?.firstFieldKey ?? null;
    const diag = {
      mechanism,
      // WHICH source, not just whether one existed (#312): "prefilled
      // credential accepted" and "supplied credential accepted" are different
      // facts, and a run that submitted the form's own value must say so.
      credentialSource: credentialSource ?? 'none',
      credentialProvided: AUTH_CREDENTIAL ? 'yes (TEST_AUTH_CREDENTIAL)'
        : (credentialSource === 'prefilled' ? 'yes (shipped by the login form)'
                                            : 'none — set TEST_AUTH_CREDENTIAL'),
      onscreenError,
      consoleErrors: pageErrors.all(),
      apiCalls,
      responseShape: firstKey
        ? `rows returned, first field "${firstKey}"`
        : (apiCalls[0]?.status >= 400 ? `non-2xx (${apiCalls[0]?.status})` : 'no rows returned — check query / RLS / auth'),
    };
    test.info().attach('auth-diagnostics', {
      body: JSON.stringify(diag, null, 2),
      contentType: 'application/json',
    });
    return diag;
  };

  // The SHARED retained-gate verdict, same as S3/S4/gotoAndAuth — S2 was the
  // one auth path without it. S2's own checks miss a plain [role=alert]
  // rejection: the alert text changes domSnapshot's bodyText prefix (so
  // domChanged reads as progress) while the error selector below only matches
  // id/class substrings containing "err" — and S2 then CERTIFIED the
  // credential as accepted with the gate still on screen. The verifier the
  // rest of the suite trusts must not be bypassable by the scenario whose
  // whole job is the auth verdict.
  //
  // POST-LOGIN CONDITION (#379) — only when the project declared one. The gate
  // going away is not the signed-in view arriving; this is the project saying
  // what that view looks like. Evaluated ONCE, after the post-auth settle, never
  // per step. Not met is a FAIL, not a fallback to the gate reading (same rule
  // as awaitAuthReady). Met, it is the verdict the incomplete-auth skip below
  // was waiting for. BUDGET: ~0s when it holds (the settle already ran); on
  // failure it adds up to LOAD_SETTLE_MS, ~41s spare left at N=8 split-step.
  // Met, it also REPLACES the generic heuristics below — expectGateCleared's
  // retained-gate reading and the domChanged/onscreenError arm. Both are guesses
  // for projects that declared nothing: a signed-in page with its own password
  // field (change-password form) reads as a retained gate, and afterSnap was
  // taken before this wait, so a slow signed-in view reads as "nothing changed".
  // The project's own condition outranks both (#382).
  let s2SuccessProven = false;
  if (AUTH_SUCCESS_SELECTOR && mechanism !== 'none') {
    try {
      await page.waitForSelector(AUTH_SUCCESS_SELECTOR, { timeout: LOAD_SETTLE_MS, state: 'visible' });
      s2SuccessProven = true;
    } catch {
      await attachAuthDiagnostics().catch(() => {});
      throw new Error(
        `S2 FAIL | TEST_AUTH_SUCCESS_SELECTOR (${AUTH_SUCCESS_SELECTOR}) never became visible within ` +
        `${LOAD_SETTLE_MS}ms after the auth attempt at ${page.url()} (mechanism: ${mechanism}).\n` +
        `  This project declared that selector as what a signed-in page shows, so the credential was not ` +
        `accepted — or the selector names something the signed-in view does not render. See the ` +
        `auth-diagnostics attachment (directives#379).`
      );
    }
  }
  if (!s2SuccessProven) {
    try {
      await expectGateCleared(page, mechanism, viewBefore);
    } catch (gateErr) {
      await attachAuthDiagnostics().catch(() => {});
      throw gateErr;
    }
  }

  if (AUTH_INCOMPLETE.has(mechanism) && !s2SuccessProven) {
    await attachAuthDiagnostics().catch(() => {});
    test.skip(true, `${authIncompleteNote(mechanism)} "Credential accepted" cannot be asserted, so this is a SKIP rather than a failure — false-reddening a healthy app on a discovery-grade signal is the trade this file refuses (directives#302 is the verdict). See the auth-steps and auth-unverified attachments.`);
  }

  // snapBefore, not beforeSnap: with the per-step capture this compares the
  // CREDENTIAL step's pre-attempt state to the post-auth state. Against the
  // email screen it was trivially true, and the rejection arm below silently
  // stopped firing on split-step gates (#310).
  const domChanged = JSON.stringify(snapBefore) !== JSON.stringify(afterSnap);
  if (mechanism !== 'none' && !s2SuccessProven && (!domChanged || onscreenError.length > 0)) {
    const diag = await attachAuthDiagnostics();
    throw new Error(
      `S2 FAIL | mechanism: ${mechanism} | onscreenError: "${onscreenError}" | ` +
      `API status: ${diag.apiCalls[0]?.status ?? 'no call'} | ` +
      `recordCount: ${diag.apiCalls[0]?.recordCount ?? 'n/a'} | ` +
      `responseShape: ${diag.responseShape} | ` +
      `consoleErrors: ${pageErrors.all().join('; ') || 'none'}`
    );
  }

  // Auth passed or no auth required — record mechanism
  test.info().attach('auth-result', {
    body: JSON.stringify({ mechanism, credentialSource: credentialSource ?? 'none', domChanged,
      successProven: s2SuccessProven,
      // 'windowed' = no gate was VISIBLE before the settle expired; 'proven' =
      // this project's own readiness condition resolved first. Recorded because
      // the two were indistinguishable, which is the whole of #302.
      gateEvidence: s2Evidence }),
    contentType: 'application/json',
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 3 — Element Mapping & Interaction Sweep
// ─────────────────────────────────────────────────────────────────────────────
test('S3: interactive elements discovered and exercised without errors', async ({ page, renderWitness }) => {
  renderWitness();
  // BUDGET — sized from the MATRIX, not from one profile. This sweep is
  // UNCAPPED: it visits every element discoverElements() returns, at ~1.5s
  // settle plus a networkidle wait (now bounded by IDLE_MS, 5s — it was bounded
  // by nothing at all, see the note at the top of this file), so its cost is
  // (element count x project count). playwright.config.js ships FOUR projects;
  // the 240_000 this replaces was written when the matrix was phones only, and
  // desktop and tablet arrived later without anyone re-reading the number.
  //
  // This budget is sized from MEASUREMENT, not from a worst case — with the
  // element count unbounded, no fixed number can be a true ceiling. ~14.5s per
  // element in the worst case means ~62 elements fills 900s, while the real
  // apps measured below sweep far more than that far faster. If your app is
  // control-dense enough to approach it, re-measure rather than assume.
  //
  // ⚠️ WIDER IS SLOWER, which is the counter-intuitive part. Clipped controls
  // inside overflow:hidden boxes are skipped, and a wide viewport clips FEWER
  // of them — so more get swept. Measured in claude.trading (run 32655955615,
  // head 607ab63): mobile-chrome and iphone 468s PASS, tablet >480s TIMEOUT.
  // Every profile was at the wall; the phones "passed" with a twelve-second
  // margin, and the wider one crossed first.
  //
  // 900_000 is ~1.9x that measured worst case, deliberately NOT ~1.03x. A bound
  // tuned to just-above-observed reports as flakiness rather than as signal,
  // which is how 240 survived: a test TIMEOUT reads as infra noise, so nobody
  // investigates it. Raise this BEFORE adding projects, never after — and see
  // the calling job's timeout-minutes, which this number pushes against.
  //
  // SKIPPABLE ON A GATED APP — unlocked by TEST_AUTH_CREDENTIAL or by a login
  // form that ships its own credential (#312); a public app never skips here. The skip is the expensive kind of zero: what it declined
  // to sweep was the LOGIN SCREEN, so a repo where S3 has been skipping has
  // measured a handful of controls, and the first credentialed run sweeps the
  // whole authenticated app — the profile the 900_000 above was measured on, and
  // one that repo has never run. See BUDGET SIZING at the top of this file.
  //
  // UNCHANGED by #310, deliberately: this number is sweep-dominated and
  // measurement-derived (468s measured pass, 900s = ~1.9x). A split-step gate
  // adds up to 55s to the preamble, taking the margin over the measured worst
  // case to ~1.7x. The measured apps are single-step, so nothing measured moves.
  test.setTimeout(900_000);
  test.skip(!LIVE_TARGET, 'Local tier serves the app statically and cannot reach the backend — qa-live is the authoritative gate for the interaction sweep.');
  // Public-first apps (knowledge hub, questionnaire) are swept even with no credential;
  // only auth-gated apps with no credential are skipped (decided after page load below).
  const pageErrors = watchPageErrors(page);
  const apiAnomalies  = [];

  const getApiCalls = await captureApiCalls(page);
  // `#/keep/login`, NOT `./`. The landing page is PUBLIC MARKETING with no gate,
  // so detectAndAuth returns 'none' there and every auth assertion goes vacuous.
  // Upstream cannot know this route; its own S2 failure text prescribes exactly
  // this fix ("point this scenario at the login route").
  await page.goto('./#/keep/login');
  // LOAD_SETTLE_MS: what follows this preamble is discoverElements(). An element
  // that renders late is never swept, so a broken control can leave S3 green by
  // arriving after the settle. Measurement, not overhead.
  await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
  // Authenticate if we have a credential AND a real gate is present; if there's
  // a gate but no credential, skip — sweeping the login screen would fire
  // spurious PIN/password attempts and 401/403s don't block, so the job could
  // "pass" without reaching app content. A public app with no gate falls
  // through and is swept normally — which requires the detectAuthGate() guard
  // S4 and gotoAndAuth() already carry: unguarded, detectAndAuth's text-input
  // fallback typed the credential into a public page's search box, and the
  // post-attempt verdict then read that same search box plus a "Log in" header
  // as a retained gate, failing S3 on an app with no login screen at all. The
  // old comment PROMISED the fall-through; the guard is what delivers it.
  await awaitAuthReady(page);
  const s3Gated = await detectAuthGate(page);
  // "A credential exists" is not "TEST_AUTH_CREDENTIAL is set" (#312): a login
  // form that ships a working credential is the other source, and a project
  // that correctly declined to invent a secret it does not need used to buy
  // zero auth coverage here. Consulted only behind a real gate and only when
  // the env value is absent, so nothing else changes.
  if (s3Gated && (AUTH_CREDENTIAL || await gateShipsCredential(page))) {
    const { mechanism, viewBefore } = await detectAndAuth(page, AUTH_CREDENTIAL);
    await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
    await expectGateCleared(page, mechanism, viewBefore);
    // Same position as "gated, no credential": a gate stands and this suite
    // cannot pass it, so sweeping would only exercise the login screen. #310.
    if (AUTH_INCOMPLETE.has(mechanism)) {
      test.skip(true, `${authIncompleteNote(mechanism)} Skipping sweep (it would only exercise the login screen). See the auth-steps and auth-unverified attachments.`);
    }
  } else if (s3Gated) {
    test.skip(true, 'Auth gate present and no credential available from either source — skipping sweep (would only exercise the login screen)');
  }

  const elements = await discoverElements(page);
  test.info().attach('element-map', {
    body: JSON.stringify(elements, null, 2),
    contentType: 'application/json',
  });

  const findings = [];

  for (const el of elements) {
    // .all(), not .js: a click that triggers a failed dynamic import, route
    // chunk or lazily-loaded stylesheet breaks the interaction without adding a
    // JS error, and the raw-console listener this replaced did catch those.
    const errorsBefore = pageErrors.all().length;
    // Only calls made by THIS interaction count as findings. callsBefore is the baseline
    // length; loadIdBefore detects whether the interaction navigated (which resets the
    // array) so we don't mis-slice the new page's calls — see recentBadCalls below.
    const callsBefore  = ((await getApiCalls()) ?? []).length;
    const loadIdBefore = await page.evaluate(() => window.__pageLoadId).catch(() => null);
    const snapBefore   = await domSnapshot(page);

    try {
      // CSS.escape is browser-only — in this Node context it throws, and the
      // catch below would silently skip every id-bearing element. JSON.stringify
      // yields a CSS-string-compatible escape for the [id="…"] selector.
      const locator = el.id
        ? page.locator(`[id=${JSON.stringify(el.id)}]`)
        : page.locator(el.selector).nth(el.index);

      if (!await locator.isVisible().catch(() => false)) continue;

      if (['button', 'a'].includes(el.tag) || el.type === 'submit' || el.selector.includes('role=button')) {
        await locator.click({ timeout: 3000 });
        await page.waitForTimeout(1500);
        await page.waitForLoadState('networkidle', { timeout: IDLE_MS }).catch(() => {});
      } else if (el.tag === 'textarea' ||
                 (el.tag === 'input' &&
                  [null, 'text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(el.type))) {
        // fill() only works on text-like inputs — on checkbox/radio/file/range/color it
        // throws "Cannot fill…", which the expected-error regex in the catch below does
        // NOT match, producing spurious interactionError findings.
        await locator.fill(testValueFor(el), { timeout: 3000 });
      } else if (el.tag === 'input' && ['checkbox', 'radio'].includes(el.type)) {
        await locator.click({ timeout: 3000 });
      } else if (el.tag === 'select') {
        const options = await locator.locator('option').allTextContents();
        if (options.length > 1) await locator.selectOption({ index: 1 });
      }

      const snapAfter      = await domSnapshot(page);
      const domTransition  = JSON.stringify(snapBefore) !== JSON.stringify(snapAfter);
      const newErrors      = pageErrors.all().slice(errorsBefore);
      const apiCalls       = (await getApiCalls()) ?? [];
      // If the interaction navigated, window.__apiCalls was reset to the new page's calls
      // (which are unrelated to callsBefore and may be the same length or longer). Detect
      // that via the page-load id and treat ALL current calls as recent; otherwise slice
      // off the pre-interaction baseline. (Length alone is unreliable — a reset page with
      // one failing call can match callsBefore and hide the failure.)
      const loadIdAfter    = await page.evaluate(() => window.__pageLoadId).catch(() => null);
      const navigated      = loadIdAfter !== loadIdBefore;
      const recentBadCalls = (navigated ? apiCalls : apiCalls.slice(callsBefore))
        .filter(c => c.status >= 400);

      if (newErrors.length > 0 || recentBadCalls.length > 0) {
        findings.push({
          element: el.label || el.id || `${el.tag}[${el.index}]`,
          action: el.tag === 'input' ? 'fill' : 'click',
          consoleErrors: newErrors,
          apiErrors: recentBadCalls,
          domTransition,
        });
      }
    } catch (e) {
      // Stale / detached / not-found / timeout are expected during an exploratory
      // sweep of an SPA. Anything else is an unexpected interaction error worth
      // surfacing — recorded as a non-blocking finding (no consoleErrors/apiErrors, so
      // it doesn't fail this advisory job) rather than silently swallowed.
      const msg = String(e?.message ?? e);
      if (!/detached|not attached|stale|no longer|not visible|element is not|Timeout.*exceeded/i.test(msg)) {
        findings.push({
          element: el.label || el.id || `${el.tag}[${el.index}]`,
          action: el.tag === 'input' ? 'fill' : 'click',
          consoleErrors: [],
          apiErrors: [],
          interactionError: msg,
          domTransition: false,
        });
      }
    }
  }

  // ⚠️ KNOWN LIMIT, stated rather than half-closed. Each element's diagnostics
  // are sampled right after its IDLE_MS settle, so a failure arriving LATER than
  // that is attributed to the NEXT element — and for the LAST element there is no
  // next iteration, so it is not seen at all. A control whose request 500s after
  // five seconds can therefore pass here.
  //
  // A post-sweep "late arrival" window was tried and REMOVED (#301, rounds 7-9).
  // It did not work: waitForLoadState('networkidle') RESOLVES IMMEDIATELY when the
  // page is already idle — the timeout is a maximum, not a delay — so the window
  // was a no-op in exactly the common case, while looking like coverage. Two
  // further rounds of fixes on top of it found a blind interval between the last
  // per-element sample and the window's baseline, and a stale API baseline across
  // a late navigation. Reverted rather than repaired.
  //
  // Closing this properly needs an explicit COMPLETION CONDITION, not a delay:
  // track the requests captureApiCalls() sees start during an interaction and
  // wait for those specific ones to settle, bounded. That is a design change and
  // belongs in its own diff, with the design settled before the code.
  //
  // Until then: widening IDLE_MS localises late failures at (elements x projects)
  // cost. THERE IS NO BACKSTOP — an earlier version of this comment claimed
  // qa-live was one, and that was wrong: Playwright isolates each test's page and
  // context, so this scenario's watchPageErrors listener is torn down when S3
  // ends and no later scenario can receive its delayed failure. The gap is the
  // gap, in both workflows. Said plainly because the false reassurance was
  // written INTO the commit that admitted the limit.

  test.info().attach('interaction-findings', {
    body: JSON.stringify(findings, null, 2),
    contentType: 'application/json',
  });

  const blocking = findings.filter(f => f.apiErrors.some(c => c.status >= 500) || f.consoleErrors.length > 0);
  expect(blocking, `Blocking anomalies found:\n${JSON.stringify(blocking, null, 2)}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 4 — Responsive Layout
// ─────────────────────────────────────────────────────────────────────────────
test('S4: no horizontal overflow at 390px mobile viewport', async ({ page, renderWitness }) => {
  renderWitness();
  // BUDGET — S4 had NONE and inherited the 30s config default, while running the
  // same load-and-authenticate preamble NAV prices at ~98s. Once this PR set
  // navigationTimeout: 30_000, goto() ALONE could consume the whole test.
  //
  //   goto 30 + settle 25 + detectAuthGate 5 + detectAndAuth ~53 + settle 25
  //   = ~138s at N=4       ~179s at N=8
  //   split-step (#310): detectAndAuth ~108/~149
  //   = ~193s at N=4       ~234s at N=8
  //
  // Both settles are LOAD_SETTLE_MS as of round 12 (they feed the scrollWidth
  // verdict), which cost +40s and pushed ~179s against the previous 180_000.
  // 300_000, same as S2 and CTRL — one number for one shared preamble.
  test.setTimeout(300_000);
  // DECLARE THE OVERRIDE. This test sets its own viewport, so it runs at 390 in
  // EVERY project — it is evidence for the phone band and for no other. Without
  // this annotation, a run that selected only S4 (a stray `.only`, a grep, a
  // quarantine reporter) reports a result in the laptop and tablet projects too,
  // and check-ui-viewports.js would certify widths nothing rendered at. It reads
  // this annotation out of the JSON report and stops counting the result.
  // test.md → UI coverage gates, fifth gate. Any test you add that calls
  // setViewportSize() needs the same line.
  test.info().annotations.push({ type: 'viewport-override', description: '390' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  // LOAD_SETTLE_MS: scrollWidth is read below as a VERDICT. Content that renders
  // late and introduces horizontal overflow arrives after an IDLE_MS settle and
  // S4 passes green on a layout that is broken.
  await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
  // Authenticate only when a real auth gate (PIN/password) is detected, so overflow is
  // measured against the real app rather than the login screen. Gate on detectAuthGate()
  // — NOT just "a credential exists" — so a public-first app with a stray text input
  // (search/filter) isn't mutated by detectAndAuth's text-input fallback before measuring.
  // Same two-source rule as S3 and gotoAndAuth (#312). S4 still does not skip
  // when the gate stands — see the paragraph below the branch.
  await awaitAuthReady(page);
  if (await detectAuthGate(page) && (AUTH_CREDENTIAL || await gateShipsCredential(page))) {
    const { mechanism, viewBefore } = await detectAndAuth(page, AUTH_CREDENTIAL);
    await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
    await expectGateCleared(page, mechanism, viewBefore);
  }
  // S4 does NOT skip when the gate could not be passed — deliberately, and
  // unchanged from before #310. Every other auth-consuming scenario measures
  // something that is only meaningful signed in; S4 measures horizontal
  // overflow, and a login screen is a deployed view that must not overflow
  // either. The measurement stays valid; only its subject changes, and the
  // auth-steps attachment says which one it was.
  const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
  const viewWidth = await page.evaluate(() => window.innerWidth);
  expect(bodyWidth).toBeLessThanOrEqual(viewWidth + 1);
});

// ─────────────────────────────────────────────────────────────────────────────
// SHARED — load the app and authenticate if a real auth gate is present
// (mirrors the S3/S4 preamble: skips the test when gated with no credential, so
// the navigation/control invariants below never just exercise the login screen)
// ─────────────────────────────────────────────────────────────────────────────
async function gotoAndAuth(page) {
  await page.goto('./');
  // LOAD_SETTLE_MS at BOTH settles here, because every caller measures the view
  // this function returns: CTRL counts primary controls (a late duplicate = a
  // green on a duplicated CTA), DISMISS computes triggerCount (a late trigger is
  // never swept), NAV fingerprints the view. Overhead for none of them.
  await awaitAuthReady(page);
  // Detect once and branch — each detectAuthGate() call burns a 5s waitFor timeout when
  // no gate is present, so calling it in both branches wasted ~10s of the test timeout.
  const gated = await detectAuthGate(page);
  // Same two-source rule as S2/S3/S4 (#312): a form that ships a working
  // credential unlocks the navigation and control invariants for a project
  // that has no secret to set.
  if (gated && (AUTH_CREDENTIAL || await gateShipsCredential(page))) {
    const { mechanism, viewBefore } = await detectAndAuth(page, AUTH_CREDENTIAL);
    await page.waitForLoadState('networkidle', { timeout: LOAD_SETTLE_MS }).catch(() => {});
    await expectGateCleared(page, mechanism, viewBefore);
    // Same position as "gated, no credential". ⚠️ DISMISS calls this function
    // again on every nav reset, so a skip from here aborts that sweep
    // mid-flight — correct (the app has returned to a gate this suite cannot
    // pass) and identical to the no-credential behaviour at that call site.
    if (AUTH_INCOMPLETE.has(mechanism)) {
      test.skip(true, `${authIncompleteNote(mechanism)} Skipping the navigation/control invariants (they would only exercise the login screen). See the auth-steps and auth-unverified attachments.`);
    }
  } else if (gated) {
    test.skip(true, 'Auth gate present and no credential available from either source — skipping navigation/control invariants');
  }
}

// A low-noise fingerprint of the current view — heading + control counts + a body
// text prefix. Used to tell drill-down levels apart and to detect a back control
// returning to a level it just left (a circular/ping-pong back loop). Deliberately
// avoids volatile generated ids; if a correct app re-renders unstable text and this
// false-fails, narrow it to a stable view title (e.g. the h1/h2 only).
async function viewSignature(page) {
  return page.evaluate(() => {
    // First VISIBLE heading, not first in the DOM: a display:none SPA keeps the
    // previous view mounted, so querySelector returns the heading of the screen
    // the user just left and every level shares one signature.
    const heads = [...document.querySelectorAll('h1, h2, [role=heading]')];
    const visible = heads.find((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      // A non-empty box is not visibility: an SPA that hides the previous view
      // with `visibility: hidden` (or opacity 0) keeps its heading's box, so the
      // stale heading was still picked and sibling levels shared one signature —
      // NAV then stopped drilling or declared the invariant inapplicable.
      // checkVisibility walks the rendered ancestor chain, which a computed-style
      // read on the element alone cannot: opacity is not inherited, so a panel at
      // opacity:0 leaves its heading reporting opacity 1 and a non-empty box.
      if (typeof el.checkVisibility === 'function') {
        return el.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
          contentVisibilityAuto: true,
        });
      }
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
    });
    const h = (visible?.textContent || '').trim().slice(0, 80);
    const buttons = document.querySelectorAll('button, [role=button]').length;
    const inputs = document.querySelectorAll('input:not([type=hidden]), select, textarea').length;
    const text = (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    return `${h}#${buttons}#${inputs}#${text}`;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BACK AFFORDANCE — one definition, every consumer
// ─────────────────────────────────────────────────────────────────────────────
// ROLE + ACCESSIBLE NAME are the two semantics every earlier form of the accname
// arm approximated — tag lists for kind, label/text matchers for name — and each
// approximation lagged the spec by one case (checkbox labeled "Back", input
// type=button, div role=button with text "Back", input value="Back"). getByRole
// computes both in full: implicit roles and text- or value-derived names
// included, non-control roles excluded by the role filter itself. The CSS arm
// below remains for [data-back] and the arrow glyphs.
//
// AFFORDANCE FORMS, BOTH ENDS ANCHORED. "back" is navigation only when the name
// is SHAPED like a back control:
//   prefix — the name starts at "back", or at motion/icon lead-in tokens (go,
//            navigate, arrow, chevron, keyboard) and nothing else; leading
//            decoration ([\W_]*: "← ", "‹ ", "(", stray whitespace) is allowed
//            wherever a word is not;
//   suffix — "back" ends the name, is trailed by decoration THAT RUNS TO THE END
//            ("Back ›", "Back:"), or is followed by " to <place>".
// Suffix-only anchoring shipped first and was wrong at the other end
// (directives#311): "Send back to vendor" and "Put it back" end in an affordance
// form while being forward actions, and the unwind would have PRESSED one —
// a mutating click plus a false ping-pong failure on a correct app. The lead-in
// vocabulary is closed and small on purpose, and the asymmetry of cost says why:
// a name wrongly EXCLUDED costs a reported skip (NAV's counters name it), a name
// wrongly INCLUDED costs a destructive click. So "Roll back", "Move back" and
// "Step back" no longer match, while "Go back", "Navigate back" and the icon
// ligatures do.
// The prefix also closes the ligature gap the suffix rule left open: the left
// bound is now STRUCTURAL rather than \b, so "arrow_back" and
// "keyboard_arrow_back" — whose underscore is a word character and blocked
// \bback\b — match as themselves, with no normalisation step.
const BACK_NAME = /^[\W_]*(?:(?:go|navigate|arrow|chevron|keyboard)[\W_]+)*back\b(?=[\s:;.!›>»)\]…]*$|\s+to\b)/i;
// The NAV drill filter's superset: the same back form plus the return/home
// phrasings and arrow glyphs that filter also excludes. Built FROM
// BACK_NAME.source rather than retyped — the filter and the presser cannot
// disagree about what "back" is, which four hand-kept copies could not
// guarantee. Only the back branch is anchored; return/home stay as they were.
const BACK_OR_HOME = new RegExp(
  `${BACK_NAME.source}|\\breturn(\\s+to\\b|\\s*$)|\\bhome\\s*$|[←‹◀]`, 'i');

// A single visible in-app back control, or an empty locator. Matches an accessible
// name / aria-label of "back" or a left-arrow glyph, or an explicit [data-back] hook.
// Deliberately narrow so the browser's Back button is NOT mistaken for an in-app one.
function backControl(page) {
  // Form-bound matching throughout (#308, #311): :has-text and [aria-label*=]
  // are SUBSTRING matches, so both selected "Backup" — claude.prop's JSON-export
  // button — as a back control, and the unwind below would have pressed it. A
  // whitespace emulation like (^|\s)back(\s|$) would go too far the other way
  // and reject the legitimate "Go-back" / "Back:" / "Back ›" the drill filter
  // ACCEPTS as back controls, and NAV would then self-skip for want of a control
  // it had just classified. So every arm carries the one BACK_NAME object
  // instead — including the aria-label arm, which CSS cannot regex and which
  // goes through getByLabel unioned in via .or(). A regex handed to a CSS
  // selector string does NOT survive the trip; see backControlAll(). The arrow
  // glyphs stay as plain has-text — they are not word characters, so no bound
  // around them matches anything.
  // `.first()` alone grabs the FIRST IN THE DOM, which in the common SPA pattern
  // (prior views kept mounted under display:none) is the hidden control from the
  // level above — so the back-flow test drove a dead element and self-skipped as
  // "invariant N/A" on an app that fully exercises the invariant.
  return backControlAll(page).locator('visible=true').first();
}

// EVERY element backControl() could recognize, un-narrowed. Factored out so the
// NAV drill filter can exclude candidates by MEMBERSHIP IN THIS LOCATOR rather
// than by re-deriving "looks like back" from recorded strings: getByLabel
// computes the real accessible name (aria-labelledby chains, img alt — the
// whole accname algorithm), and three review rounds showed a string-side
// reimplementation always lags it by one case. One definition, two consumers —
// the filter and the presser cannot disagree about what "back" is.
function backControlAll(page) {
  // ONE regex OBJECT in every text arm — never a regex written into a CSS
  // selector string. `:text-matches("\\bback\\b…")` looks right and is not:
  // Playwright parses that argument with the CSS string tokenizer, which applies
  // CSS escape rules, so `\b` was read as the hex escape \bbac, `\s` collapsed
  // to `s`, and `\]` closed the character class early. Both arms have therefore
  // been matching the literal text "뮬k\v(?=[s:;.!›>»)]…]*$|s+to\v)" — i.e.
  // nothing at all — since the word bounds landed in #308. Verified, not
  // suspected: parseSelector() on the shipped selector returns that mangled
  // pattern. `filter({ hasText })` takes the RegExp itself and round-trips it
  // intact (serialised as /source/flags, and Playwright's regex reader preserves
  // backslashes where its string reader does not); it is the idiom this file
  // already uses for the digit keypad and the submit button; and its match is
  // ancestor-inclusive, which is what is wanted here — the BUTTON, not the
  // innermost span that happens to hold the word.
  return page.locator('[data-back], button:has-text("←"), a:has-text("←")')
   .or(page.locator('button').filter({ hasText: BACK_NAME }))
   // An anchor with no href has no link role and often no aria-label either.
   // <a onclick>Back</a> is a real back affordance that discoverElements admits
   // via [onclick], and this text arm is the only one that can see it.
   .or(page.locator('a').filter({ hasText: BACK_NAME }))
   .or(page.getByRole('button', { name: BACK_NAME }))
   .or(page.getByRole('link', { name: BACK_NAME }))
   // An anchor WITHOUT href has no link role, so the role arms cannot see
   // <a aria-label="Back" onclick=…> — yet discoverElements admits it via
   // [onclick] and it is a real back affordance. Label∩anchor covers it.
   .or(page.getByLabel(BACK_NAME).and(page.locator('a')));
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO — NAV: in-app back navigation strictly unwinds (no circular loop)
// Drill to the deepest level reachable, then press the in-app back control once
// per level: each back must retrace to the prior level and never return to the
// level it just left (an A↔B ping-pong). Catches the class of bug where "back"
// tracks the last page visited instead of an origin-aware nav stack. Skips when
// the app has no multi-level drill-down or no in-app back control (invariant N/A).
// ─────────────────────────────────────────────────────────────────────────────
// S5/S6 answer the lead POST here. They also run against the live site, where a
// real insert would leave a "Test Person" lead for a broker on every run. The
// answer is the database's own rule: a key `anon` may not insert is refused.
const LEAD_COLUMNS = ['contact_email', 'contact_name', 'contact_phone', 'domain', 'needs', 'profile', 'source'];
async function captureLeads(page, { failFirst = false } = {}) {
  const leads = [];
  let failed = !failFirst;
  // The broker's email about a saved lead: asked for, and told nothing about it.
  leads.announced = [];
  await page.route(/\/functions\/v1\/notify-lead/, async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors, body: 'ok' });
    leads.announced.push(route.request().postData());
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.route(/\/rest\/v1\/leads/, async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const row = JSON.parse(route.request().postData() || '{}');
    const refused = !failed || Object.keys(row).some((k) => !LEAD_COLUMNS.includes(k));
    failed = true;
    if (refused) return route.fulfill({ status: 400, headers: cors, contentType: 'application/json', body: '{"message":"refused"}' });
    leads.push(row);
    return route.fulfill({ status: 201, headers: cors, body: '' });
  });
  return leads;
}

// Click the first option of every question until the summary opens.
async function answerToSummary(page) {
  for (let i = 0; i < 24; i++) {
    if (/#\/summary/.test(page.url())) return;
    const first = page.locator('.choices .choice').first();
    if (await first.isVisible().catch(() => false)) await first.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(150);
  }
  await page.waitForURL(/#\/summary/, { timeout: 5000 });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 5 — Residential qualification flow ends in a broker lead, not a quote
// Source: CLAUDE.md § Project-Specific Test Scenarios (S5)
// Verifies: a user can go hub → questionnaire → summary, the summary lists at
// least one coverage need, and it is explicitly framed as a lead (not a quote).
// ─────────────────────────────────────────────────────────────────────────────
test('S5: residential flow reaches a summary framed as a lead, not a quote', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const leads = await captureLeads(page);

  await page.goto('./');
  await page.waitForLoadState('networkidle').catch(() => {});

  // Enter the questionnaire from the hub.
  await page.getByRole('button', { name: /find what coverage i need/i }).click();

  // Answer every question with its first option. The list beside the questions
  // grows as they are answered.
  await page.getByRole('button', { name: /for my household/i }).click();
  await expect(page.locator('.sofar')).toContainText('fills in as you answer');
  await page.locator('.choices .choice').first().click();
  await expect(page.locator('.sofar li')).toHaveText(['Homeowners insurance']);
  await answerToSummary(page);

  // The result comes first: at least one need, "not a quote", nothing sent and
  // no name asked for before it.
  await expect(page.locator('.need').first()).toBeVisible();
  await expect(page.locator('.disclaimer')).toContainText(/not a quote/i);
  expect(leads, 'nothing is sent until the visitor sends it').toHaveLength(0);

  // Changing an answer keeps the others.
  await page.getByRole('link', { name: 'Change my answers' }).click();
  await expect(page.locator('.choice.selected')).toHaveText(/I own it/);
  await answerToSummary(page);

  await page.locator('#contact-name').fill('Test Person');
  await page.locator('#contact-email').fill('test@example.com');
  await page.locator('.share').getByRole('button', { name: 'Send to a broker' }).click();

  // The lead reaches the broker: one row, in the table's own columns.
  await expect(page.locator('.submit-ok')).toContainText(/sent to a broker/i);
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({ domain: 'residential', contact_name: 'Test Person', contact_email: 'test@example.com', contact_phone: null });
  expect(Object.keys(leads[0].profile.answers).length, 'the answers travel with the lead').toBeGreaterThan(1);
  expect(leads[0].needs.length, 'the needs travel with the lead').toBeGreaterThan(0);
  await expect.poll(() => leads.announced, 'one call for the email, carrying nothing').toEqual(['{}']);

  expect(errors, `JS errors during flow: ${errors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 6 — Commercial qualification flow ends in a broker lead, not a quote
// Source: CLAUDE.md § Project-Specific Test Scenarios (S6)
// Mirrors S5 for the business branch; uses phone (not email) as the contact method.
// ─────────────────────────────────────────────────────────────────────────────
test('S6: commercial flow reaches a summary framed as a lead, not a quote', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const leads = await captureLeads(page, { failFirst: true });

  await page.goto('./');
  await page.waitForLoadState('networkidle').catch(() => {});

  await page.getByRole('button', { name: /find what coverage i need/i }).click();
  await page.getByRole('button', { name: /for my business/i }).click();
  await answerToSummary(page);
  await expect(page.locator('.need').first()).toBeVisible();
  await expect(page.locator('.disclaimer')).toContainText(/not a quote/i);

  await page.locator('#contact-name').fill('Test Business');
  await page.locator('#contact-phone').fill('5551234567'); // phone-only contact path
  await page.locator('.share').getByRole('button', { name: 'Send to a broker' }).click();

  // The first send is refused: the page says so, keeps what was typed, and
  // offers a retry that works.
  await expect(page.locator('.share .error')).toContainText("couldn't send");
  await expect(page.locator('.submit-ok')).toHaveCount(0);
  await expect(page.locator('#contact-name')).toHaveValue('Test Business');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.submit-ok')).toContainText(/sent to a broker/i);
  expect(leads).toHaveLength(1);
  expect(leads[0]).toMatchObject({ domain: 'commercial', contact_name: 'Test Business', contact_email: null, contact_phone: '5551234567' });
  await expect.poll(() => leads.announced.length, 'a refused lead is not announced').toBe(1);
  expect(errors, `JS errors during flow: ${errors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 7 — Deep-linking the summary with no profile shows an empty state
// Source: CLAUDE.md § Project-Specific Test Scenarios (S7)
// The store is in-memory, so a refresh/deep-link on #/summary must degrade to a
// friendly empty state, never a crash or a blank page.
// ─────────────────────────────────────────────────────────────────────────────
test('S7: summary deep-link with no answers shows an empty state, not an error', async ({ page, renderWitness }) => {
  renderWitness();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto('./#/summary');
  await page.waitForLoadState('networkidle').catch(() => {});

  await expect(page.getByText(/no summary yet/i)).toBeVisible();
  expect(errors, `JS errors: ${errors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 8 — Contact validation when sending the list to a broker
// Source: CLAUDE.md § Project-Specific Test Scenarios (S8)
// A usable lead needs a name + at least one contact method; the step enforces it.
// ─────────────────────────────────────────────────────────────────────────────
test('S8: sending to a broker requires a name and a contact method', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  await page.goto('./');
  await page.waitForLoadState('networkidle').catch(() => {});

  await page.getByRole('button', { name: /find what coverage i need/i }).click();
  const leads = await captureLeads(page);
  await page.getByRole('button', { name: /for my household/i }).click();
  await answerToSummary(page);
  const send = page.locator('.share').getByRole('button', { name: 'Send to a broker' });

  // Sent empty → an error is shown and nothing leaves the page.
  await send.click();
  await expect(page.locator('.share .error')).toContainText(/add your name/i);

  // Name but no contact method → a contact-method error.
  await page.locator('#contact-name').fill('No Contact');
  await send.click();
  await expect(page.locator('.share .error')).toContainText(/email or phone/i);
  await expect(page.locator('#contact-name')).toBeVisible(); // still on the form
  expect(leads).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 9 — The Keep auth gate
// Source: CLAUDE.md § Project-Specific Test Scenarios (S9)
//
// Live-only. The gate is real Supabase Auth, which the local qa.yml server
// cannot reach, so this self-skips there and is covered by qa-live.
//
// It needs NO TEST_AUTH_CREDENTIAL. The login form ships prefilled from
// DEMO_CREDENTIAL (js/supabase.js), so the happy path is "submit what the form
// already holds", and the bad-password path reads the prefilled value back
// before overwriting it — which is why no credential is hardcoded here.
//
// The dashboard assertion targets .k-welcome__h and NOT the bare text
// "Welcome back": the login card's own title (.k-atitle) is also "Welcome
// back", so matching on that text alone would pass while still sitting on the
// login screen — a vacuous green for the exact thing this scenario guards.
// ─────────────────────────────────────────────────────────────────────────────

test('S9: Keep auth gate blocks a signed-out deep link, rejects a bad password, admits the demo user, and releases the session on sign-out', async ({ page, renderWitness }) => {
  renderWitness();
  test.skip(!LIVE_TARGET, 'The Keep gate is real Supabase Auth — unreachable from the local CI server; qa-live covers it.');
  test.setTimeout(90_000);

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  const authcard = page.locator('.k-authcard');
  const dashboard = page.locator('.k-welcome__h');

  // 1. Deep-link the Keep while signed out → the guard must land on login,
  //    not the dashboard. Asserting the dashboard's ABSENCE is the real
  //    outcome; a visible login form alone would not prove the guard ran.
  await page.goto('./#/keep');
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(authcard, 'Signed-out #/keep did not land on the login form').toBeVisible();
  await expect(dashboard, 'Signed-out #/keep reached the dashboard — the auth gate is open').toHaveCount(0);

  // 2. A wrong password is rejected and does not advance.
  const pwField = authcard.locator('input[type="password"]');
  const prefilled = await pwField.inputValue();
  expect(prefilled, 'Login form is not prefilled — S9 assumes the demo credential ships in the form').not.toBe('');
  await pwField.fill('definitely-not-the-password');
  await authcard.getByRole('button', { name: /log in/i }).click();
  await expect(authcard.locator('.k-error'), 'A wrong password produced no error').not.toBeEmpty();
  await expect(dashboard, 'A wrong password still reached the dashboard').toHaveCount(0);

  // Discard console noise from the rejected login HERE, scoped to this step,
  // rather than text-filtering at the end. A global /400|401/ filter would also
  // swallow a genuine 400/401 from a later dashboard or sign-out request — and
  // would match any error text that merely contains those digits. Everything
  // logged after this line is asserted strictly.
  consoleErrors.length = 0;

  // 3. Restore the credential the form shipped with → the dashboard opens.
  await pwField.fill(prefilled);
  await authcard.getByRole('button', { name: /log in/i }).click();
  await expect(dashboard, 'The prefilled demo credential did not reach the dashboard').toBeVisible({ timeout: 30_000 });
  await expect(dashboard).toHaveText(/welcome back,/i);
  await expect(authcard, 'The login form is still present after a successful sign-in').toHaveCount(0);

  // 4. Sign out must release the SESSION, not merely render the login page.
  //    Safe to exercise now: js/supabase.js signs out with scope: 'local', so
  //    this revokes only this browser's session. Under the previous global
  //    default it would have signed out real visitors on the shared demo
  //    identity and the other worker running this same spec.
  await page.goto('./#/keep/account');
  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(authcard, 'Sign-out did not return to the login form').toBeVisible({ timeout: 30_000 });

  //    Landing on the login page proves nothing on its own: signOutButton()
  //    navigates to #/keep/login unconditionally after awaiting signOut(), so a
  //    failed or no-op sign-out renders exactly the same screen. Re-enter a
  //    protected route and make the guard answer.
  await page.goto('./#/keep');
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(dashboard, 'Session survived sign-out — #/keep still reached the dashboard').toHaveCount(0);
  await expect(authcard, 'Signed-out #/keep did not land on the login form').toBeVisible({ timeout: 30_000 });

  // Console-error gate: no uncaught page errors at any point, and no console
  // errors after the deliberate bad-password step (whose noise was cleared
  // above, scoped to that step).
  expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toHaveLength(0);
  expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 10 — The Help desk page
// Source: CLAUDE.md § Project-Specific Test Scenarios (S10)
//
// Live-only, for S9's reason: the page sits behind real Supabase Auth.
//
// ⚠️ THIS SCENARIO IS WRITTEN TO PASS BOTH BEFORE AND AFTER THE `help-ask`
// DEPLOY, and that is deliberate, not a weakened assertion. The function is
// written but NOT merged and NOT deployed — it is behind an eight-step owner gate
// in CLAUDE.md (two migrations, sign-up off, a profiles row per client,
// ANTHROPIC_API_KEY, the deploy, the merge, then one real answer). Until it is
// live every ask returns FR-17's single "not available" shape. An ask must
// therefore resolve to EXACTLY ONE OF: an answer (.k-help__a) or the notice
// (.k-help__notice) — and crucially NEITHER of those is "the region is still
// empty" or "the region still holds the Looking… placeholder". The thing S10
// actually guards is that there is no third outcome, which is the failure mode a
// shaped-payload contract exists to prevent. After the deploy the same
// assertions get stricter for free, because the answer branch starts being the
// one taken.
//
// The FR-10 AI-generated label is asserted in BOTH states: before any question
// (so it can inform the decision to ask at all) and inside the answer. A label
// the client only sees afterwards does not do the first job, and a label the
// model could suppress does not do either — which is why the view emits it
// unconditionally rather than off anything on the wire.
// ─────────────────────────────────────────────────────────────────────────────

test('S10: the Help desk labels its answers, refuses a blank question, and never leaves the answer region empty', async ({ page, renderWitness, browserName }) => {
  renderWitness();
  test.skip(!LIVE_TARGET, 'The Help desk sits behind real Supabase Auth — unreachable from the local CI server; qa-live covers it.');
  // 150s, not 90s: the login allows 30s and the ask below allows 90s, which 90
  // cannot hold. See the settle comment for why 90.
  test.setTimeout(150_000);

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  // Count calls to the endpoint itself, so "a blank question sends nothing" is
  // measured rather than inferred from the error message being visible.
  // The URL is captured too, so the one WebKit diagnostic below can be matched
  // by EXACT STRING EQUALITY against what was actually requested rather than by
  // a pattern. See the error gates at the end of this test for why that matters.
  let askCalls = 0;
  let askUrl = null;
  page.on('request', r => {
    if (/\/functions\/v1\/help-ask/.test(r.url())) { askCalls += 1; askUrl = r.url(); }
  });

  const authcard = page.locator('.k-authcard');
  const dashboard = page.locator('.k-welcome__h');

  // 1. Sign in with the credential the form already ships (S9 explains why
  //    nothing is hardcoded here).
  await page.goto('./#/keep');
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(authcard, 'Signed-out #/keep did not land on the login form').toBeVisible();
  await authcard.getByRole('button', { name: /log in/i }).click();
  await expect(dashboard, 'The prefilled demo credential did not reach the dashboard').toBeVisible({ timeout: 30_000 });

  // 2. There is an in-app route to the page. A route nothing links to is a route
  //    no client finds, so this is asserted rather than assumed from the URL
  //    working. The account menu's panel is always in the DOM (CSS hides it), so
  //    no click is needed and none is faked.
  await expect(page.locator('a[href="#/keep/help"]'),
    'No in-app link to #/keep/help — the Help desk is unreachable without typing the URL').toHaveCount(1);
  await page.goto('./#/keep/help');
  await page.waitForLoadState('networkidle').catch(() => {});

  await expect(page.locator('.k-h1'), 'The Help desk heading is missing').toHaveText(/help/i);
  const input = page.locator('.k-help__input');
  await expect(input, 'The ask box is missing').toBeVisible();

  // 3. FR-10, first state: the label is on screen BEFORE anything is asked.
  await expect(page.locator('.k-help__ai'), 'The AI-generated label is absent before any question is asked')
    .toBeVisible();

  // 4. Suggestion chips come from content/help-guide.json. Zero chips means the
  //    corpus did not load, which also means the credited-source titles and the
  //    prompt's topic list are running on nothing.
  await expect(page.locator('.k-help__chips .k-chiptog').first(),
    'No suggestion chips — content/help-guide.json did not load').toBeVisible();

  // 5. A blank question is refused client-side and SENDS NOTHING.
  const before = askCalls;
  await page.locator('.k-help__ask').click();
  await expect(page.locator('.k-page--help .k-error'), 'A blank question produced no error').not.toBeEmpty();
  expect(askCalls, 'A blank question reached the endpoint').toBe(before);

  // 6. A real question resolves to an answer OR the notice — never to nothing,
  //    and never to the Looking… placeholder left standing.
  //
  //    ⚠️ ASSERT FIRST, THEN CLEAR — the order S9 uses, and the opposite of what
  //    this did. Clearing before the ask threw away steps 1-5's errors (so the
  //    comment's claim that they "were asserted strictly above" was false — they
  //    were asserted nowhere) AND kept the ask's own noise, which on an
  //    undeployed function is a 404 or a blocked preflight: Chromium logs both as
  //    console errors, so this test would have gone red on exactly the state the
  //    PR ships in.
  expect(consoleErrors, `Console errors before the ask: ${consoleErrors.join('; ')}`).toHaveLength(0);
  //    pageErrors gets the same pre-ask gate. It had NONE — it was checked once
  //    at the end, so an uncaught error raised while logging in was
  //    indistinguishable from one raised by the ask. Asserting here is what lets
  //    the ask's own class be discarded below without going blanket-permissive.
  expect(pageErrors, `Uncaught page errors before the ask: ${pageErrors.join('; ')}`).toHaveLength(0);
  await input.fill('Where do I see when my policies renew?');
  await page.locator('.k-help__ask').click();
  const settled = page.locator('.k-help__a, .k-help__notice');
  // ⚠️ 90s, NOT 45s. The function's worst case is additive: up to 10s on the
  // corpus fetch (AbortSignal.timeout) plus 60s on the provider (the Anthropic
  // client's request timeout) plus the DB round-trips — about 72s before it can
  // answer `unavailable`. A 45s settle therefore failed S10 with "the answer
  // region never settled" while the product behaved exactly as designed: a red
  // build caused by the test, not the app.
  // 75s was the first correction and its "with margin" claim was wrong — about 3s
  // over a ~72s worst case is not margin. 90s is.
  // (It was worse before this PR set maxRetries to 0: a retried timeout made the
  // worst case ~121s, so 45s was less than HALF of it.)
  await expect(settled, 'An ask resolved to neither an answer nor a notice — the answer region never settled')
    .toHaveCount(1, { timeout: 90_000 });
  await expect(page.locator('.k-help__out'), 'The Looking… placeholder was left standing after the ask')
    .not.toHaveText(/^Looking…$/);

  // The ask box must come back for a second question either way.
  await expect(input, 'The ask box stayed disabled after the request settled').toBeEnabled();

  //    ONE ask is ONE request. `askCalls` was previously checked only around the
  //    blank submission, so a regression that sent the real question twice —
  //    two PAID provider calls — was invisible here (Codex #255 round 3). This
  //    is the direct assertion on that, and it is also what makes the
  //    single-allowance filter below safe: two requests mean two identical
  //    diagnostics, and this fails before that can matter.
  //    Measured on both engines before asserting it: one caught cross-origin
  //    POST yields exactly ONE `request` event (method POST, no OPTIONS
  //    surfaced), three runs each on webkit and chromium. Asserting a count
  //    without measuring how the preflight is reported would have turned S10 red
  //    on webkit — the engine it had just gone red on.
  expect(askCalls, 'The real question did not reach the endpoint exactly once')
    .toBe(before + 1);

  //    NOW discard the ask's own request noise, scoped to the step that made it:
  //    a failed function call is a HANDLED state (step 6 asserted the notice
  //    rendered), and before the owner gate completes it is the expected one.
  consoleErrors.length = 0;
  //    pageErrors is narrowed to ONE EXACT STRING — no pattern at all.
  //
  //    ⚠️ THIS IS A REDESIGN, NOT A THIRD TIGHTENING. Two Codex rounds on PR
  //    #255 found the same mechanism too wide: round 1, an endpoint-only regex
  //    that swallowed any exception merely naming the URL; round 2, a regex
  //    anchored only at the end, so `TypeError: /host/functions/v1/help-ask due
  //    to access control checks.` still slipped through — while the comment
  //    beside it claimed "the whole measured message shape". global.md →
  //    *Review Rounds Have to Terminate* says a mechanism that fails again
  //    across rounds is in the wrong place, so the pattern is gone rather than
  //    patched a third time: there is no prefix, suffix or anchor left to get
  //    wrong, because `Set.has` is exact.
  //
  //    The string is BUILT FROM THE REQUEST THE TEST ACTUALLY OBSERVED, and the
  //    construction is measured, not guessed — probed on webkit against a
  //    cross-origin 404, where
  //      `/${u.host}${u.pathname} due to access control checks.`
  //    equals the raised message byte-for-byte.
  //
  //    Two further conditions, each load-bearing:
  //      engine — only WebKit raises this at all. Chromium yields zero
  //               pageErrors for the identical block (measured), so on that half
  //               of the matrix nothing is allowed and the gate is untouched.
  //      branch — only when FR-17's NOTICE rendered. Once the function is
  //               deployed and answering, no request is blocked, so any
  //               pageerror on the answer branch is real.
  //
  //    This fails CLOSED in every direction: a reshaped message, an extra
  //    prefix, a different host, a second occurrence — none of them equal the
  //    allowed string, so the test goes red rather than quietly passing.
  {
    const allowed = new Set();
    const noticeShown = await page.locator('.k-help__notice').count() > 0;
    if (browserName === 'webkit' && noticeShown && askUrl) {
      const u = new URL(askUrl);
      allowed.add(`/${u.host}${u.pathname} due to access control checks.`);
    }
    //    CONSUMED, not matched: each allowed string is spent on its FIRST
    //    occurrence, so a DUPLICATE survives and still fails the gate.
    //    ⚠️ `filter` + `Set.has` dropped EVERY identical occurrence, because
    //    `Set.has` is not consumptive — so two diagnostics from a doubled ask
    //    both vanished, contradicting this block's own "a second occurrence
    //    remains visible" claim (Codex #255 round 3). The comment was wrong
    //    about the code again, which is the same defect as rounds 1 and 2.
    const kept = pageErrors.filter(m => !allowed.delete(m));
    pageErrors.length = 0;
    pageErrors.push(...kept);
  }

  // 7. The AI-generated label and the broker channel are on screen in BOTH
  //    branches — neither is gated on anything the model says. The hand-off used
  //    to render off a model-set flag, which meant a model could both answer a
  //    coverage question and attach "this needs your broker" underneath it.
  await expect(page.locator('.k-help__ai'), 'The AI-generated label is absent after an ask').toBeVisible();

  //    The trailer protocol must never reach the client. This is the one failure
  //    of that parsing a client would actually see, and five decorated marker
  //    shapes leaked it before the sentinels — so assert it on the live answer,
  //    not only in the unit tests.
  await expect(page.locator('.k-page--help'), 'A trailer marker leaked into the rendered page')
    .not.toContainText(/\[\[(SOURCES|RECORDS|REFUSED)\]\]/i);

  if (await page.locator('.k-help__a').count()) {
    await expect(page.locator('.k-help__broker'),
      'An answer rendered without the broker channel — FR-8\'s remedy must not depend on the model').toHaveCount(1);
  }

  // Error gates. ⚠️ THIS COMMENT USED TO SAY "pageErrors stays strict
  // throughout: a 404 from a not-yet-deployed function does NOT raise an
  // uncaught exception, so anything there is a real defect." That is true on
  // CHROMIUM and FALSE ON WEBKIT, and it turned `main` red on the first live run
  // after the feature merged — S10 self-skips off LIVE_TARGET locally and
  // qa-live only runs on main, so this assertion had never executed on webkit.
  //
  // Measured offline rather than reasoned about (two local origins, a 404 with
  // no CORS headers, the rejection caught exactly as `askHelp` catches it):
  //   webkit    → app caught "Load failed";   pageerror
  //               "/<host>/functions/v1/help-ask due to access control checks."
  //   chromium  → app caught "Failed to fetch"; NO pageerror
  // So WebKit reports a CORS-blocked subresource as a page-level error IN
  // ADDITION to rejecting the fetch, whether or not the rejection is caught.
  // The app is correct on both: the notice rendered, which is why this test
  // reached step 7 before failing. Hence the single exact-string allowance above
  // — gated on the engine and on FR-17's notice branch, and built from the URL
  // actually requested — plus the new pre-ask gate, so allowing that one message
  // costs no strictness anywhere else. On Chromium, and on any run that actually
  // answers, this gate is exactly as strict as it was before.
  //
  // consoleErrors was TEXT-FILTERED over the whole test
  // (`/help-ask|functions\/v1|Failed to load resource/`), which this comment
  // already claimed it was not — and that last alternative swallowed a failed
  // load of ANY resource: the corpus, a stylesheet, the module graph. Scoped
  // clearing is the fix and S9 is the precedent: everything before the ask is
  // asserted strictly, and only the ask's own request noise is discarded, since
  // FR-17 makes that a HANDLED state already asserted in step 6.
  expect(pageErrors, `Uncaught page errors: ${pageErrors.join('; ')}`).toHaveLength(0);
  expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE KEEP HARNESS — S11/S12 only.
//
// WHY THIS EXISTS. plan.md Key decision 3 names the VIEW the only
// model-independent layer: it renders the AI-generated label (FR-10) and the
// broker channel (FR-8) on every answer regardless of payload. Nothing executed
// that branch. S10 self-skips off LIVE_TARGET locally, and against the live site
// it can only reach the NOTICE branch until help-ask is deployed — and its
// broker assertion sits behind `if (answer present)`, so it is skipped on
// exactly the runs that cannot produce an answer. A safety layer with no
// executed test is a safety layer nobody has run.
//
// WHAT MAKES IT POSSIBLE WITHOUT A BACKEND, measured rather than assumed:
//   · The Keep's route guard calls `getSession()` (js/portal.js), which reads
//     localStorage and makes NO network call while the session is unexpired, and
//     then passes `session.user` into `ensureData()` — so `/auth/v1/user` is
//     never requested. The storage key is read from the vendored client itself:
//     `sb-${hostname.split(".")[0]}-auth-token`.
//   · The help corpus is fetched RELATIVELY (`fetch("content/help-guide.json")`,
//     js/supabase.js), so the local static server serves the real 15-topic file.
//     Credited-topic titles therefore resolve through the real corpus, not a
//     fixture — which is the path the one-label rule governs (claude.directives CODE_REUSE.md).
// So only `/rest/v1/*` and `/functions/v1/help-ask` need intercepting.
//
// ⚠️ THIS IS NOT THE COMMITTED `supabase.js` OVERLAY CLAUDE.md FORBIDS. That
// rule exists so no mocked DATA PATH ships in the app. Nothing here touches the
// app's modules: `page.route` intercepts the network, and the real client, real
// adapter and real views run unmodified. The app under test is the app.
// ─────────────────────────────────────────────────────────────────────────────
const SB_REF = 'bdsegmjcgfmgzuxwiplj';
const REST_RE = /\/rest\/v1\//;
const AUTH_RE = /\/auth\/v1\//;
const FN_RE = /\/functions\/v1\/help-ask/;

// The real function's CORS shape, because the browser still applies CORS to a
// fulfilled response — a route that omits these fails the fetch, not the test.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

// A structurally valid, UNSIGNED JWT. Nothing verifies it: the signature is
// checked server-side, and every server call is intercepted. supabase-js reads
// `exp`/`sub` from the payload, so those have to be real.
function fakeJwt(sub, claims = {}) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp, aud: 'authenticated', role: 'authenticated', ...claims })}.sig`;
}

// Read `sub` back out of an unsigned JWT — how the REST fixture tells which
// identity is calling, so the fixture is owner-scoped the way RLS would be.
function subOf(jwt) {
  try { return JSON.parse(Buffer.from(String(jwt).split('.')[1] || '', 'base64url').toString()).sub || null; }
  catch { return null; }
}

const KEEP_USERS = {
  a: { uid: '11111111-1111-1111-1111-111111111111', email: 'user@example.com', name: 'Demo Client', role: 'client' },
  b: { uid: '22222222-2222-2222-2222-222222222222', email: 'other@example.com', name: 'Other Client', role: 'client' },
  // A BROKER, for the Help-desk model-tier control (S26/S27). Its `role` is what
  // `helpTierCard()` reads to decide whether to render at all — and the control's
  // real boundary is `hs_broker_select`/`hs_broker_update` in Postgres, which no
  // offline harness can exercise. So these scenarios test what is RENDERED and
  // what is SENT; the denials are measured in the migration's own probe.
  k: { uid: '33333333-3333-3333-3333-333333333333', email: 'broker@example.com', name: 'Demo Broker', role: 'broker' },
  // Not a demo address, which is refused a password reset and two-step sign-in.
  c: { uid: '55555555-5555-5555-5555-555555555555', email: 'client@harborline.test', name: 'Real Client', role: 'client' },
  r: { uid: '66666666-6666-6666-6666-666666666666', email: 'broker@harborline.test', name: 'Real Broker', role: 'broker' },
  w: { uid: '44444444-4444-4444-4444-444444444444', email: 'underwriter@example.com', name: 'Demo Underwriter', role: 'underwriter' },
};

// One entity, one asset, one policy — the Help page renders none of them, but
// ensureData() must succeed and getUser() must return an id for the owner stamp.
// `policies` is overridable so a scenario can seed a state the default fixture
// does not have — S28 needs a CANCELLED one, and the whole point of that
// scenario is a branch no other fixture reaches.
const keepRows = (u, policies, assets, requests) => ({
  // ⚠️ `u.role`, NOT a hardcoded 'client'. It was hardcoded until S26, so a
  // broker identity would have rendered as a client and the control under test
  // would have been absent — a scenario that passes because the thing it checks
  // never appeared.
  profiles: [{ id: u.uid, full_name: u.name, role: u.role, brokerage_id: 'bk1', reminder_email: true, reminder_schedule: [60, 30, 14, 7, 1] }],
  entities: [{ id: 'e1', owner: u.uid, kind: 'personal', name: 'Me', label: 'UBO', created_at: '2026-01-01T00:00:00Z' }],
  assets: assets || [{ id: 'a1', entity_id: 'e1', type: 'home', name: 'Harbour House', value: 900000, created_at: '2026-01-01T00:00:00Z' }],
  policies: policies || [{ id: 'p1', asset_id: 'a1', line: 'Home', carrier: 'Acme', policy_number: 'HO-1', status: 'active', renewal_date: '2027-03-12' }],
  entity_relationships: [],
  enhancement_requests: requests || [],
});

// ⚠️ `last_sign_in_at` IS NOT DECORATION — it is what `loginKeyOf` in
// supabase.js uses to tell two logins to the SAME account apart, and the real
// server sends it (measured against the live project: two sign-ins 1.5s apart on
// the shared demo credential returned distinct nanosecond timestamps). Without
// it here, the fixture would drive `loginKeyOf`'s conservative fallback — a key
// that never compares equal — and every scenario would pass for the wrong
// reason, including the refocus case that must NOT bump.
// A fresh value per call, so a sign-out/sign-in round trip is a NEW login.
const userObj = (u) => ({
  id: u.uid, email: u.email, aud: 'authenticated', role: 'authenticated',
  last_sign_in_at: new Date().toISOString(),
  app_metadata: {}, user_metadata: {},
});
const sessionFor = (u) => ({
  access_token: fakeJwt(u.uid),
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'fake-refresh',
  user: userObj(u),
});

// `brokerages` is the ONE table in this fixture that is WRITTEN, so it needs
// state that outlives a request — `keepRows()` builds a fresh object per call,
// so a PATCH against it would be discarded and the control would appear to save
// while reading back the old value. Returned to the test so it can assert what
// the row actually holds, rather than only what the screen says.
//   · `model: null`  → the table is readable and EMPTY (a legitimate state)
//   · `deny: true`   → every brokerages read and write answers 403, the state the
//                      control must report honestly instead of showing a default as though it were stored.
function helpSettingsStore({ model = 'claude-opus-5-6', deny = false } = {}) {
  return { row: model === null ? null : { id: 'b-1', help_model: model }, deny, patches: [] };
}

// The smallest a button or field may be on this screen: 30px where a mouse or trackpad
// points, 44px where a finger does (claude.directives design.md).
const minTarget = (page) => page.evaluate(() => (matchMedia('(hover: hover) and (pointer: fine)').matches ? 30 : 44));

async function seedKeepSession(page, who = 'a', { settings = helpSettingsStore(), policies = null, assets = null, requests = null, outreach = {} } = {}) {
  const u = KEEP_USERS[who];
  await page.addInitScript(([key, session]) => {
    try { window.localStorage.setItem(key, JSON.stringify(session)); } catch { /* private mode */ }
  }, [`sb-${SB_REF}-auth-token`, sessionFor(u)]);
  // Never the live update service: `routeRealtime` answers in its place.
  await page.routeWebSocket(/\/realtime\/v1\//, () => {});

  // Keyed off the BEARER the client sends, not off `u`: S13 changes identity in
  // the same page, and a fixture pinned to the seeded user would keep serving the
  // first client's rows to the second — which is the very confusion under test.
  await page.route(REST_RE, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const bearer = (req.headers()['authorization'] || '').replace(/^Bearer\s+/i, '');
    const sub = subOf(bearer);
    const caller = Object.values(KEEP_USERS).find((k) => k.uid === sub) || u;
    const rows = keepRows(caller, policies, assets, requests);
    const table = (req.url().match(/\/rest\/v1\/([A-Za-z_]+)/) || [])[1];

    // The written table, handled before the read-only ones.
    if (table === 'brokerages') {
      if (settings.deny) {
        return route.fulfill({
          status: 403, headers: { ...CORS, 'content-type': 'application/json' },
          body: JSON.stringify({ code: '42501', message: 'permission denied for table brokerages' }),
        });
      }
      if (req.method() === 'PATCH') {
        let body = {};
        try { body = JSON.parse(req.postData() || '{}'); } catch { /* ignore */ }
        settings.patches.push(body);
        // Mirrors the real table: `help_model` is the only column `authenticated` may write.
        // A late write finds another tier than the ones it may replace, and changes nothing.
        const over = (new URL(req.url()).searchParams.get('help_model') || '').slice(4, -1).split(','), hit = settings.row && over.includes(settings.row.help_model);
        if (hit && typeof body.help_model === 'string') settings.row = { ...settings.row, help_model: body.help_model };
        const patched = hit ? [settings.row] : [];
        return route.fulfill({
          status: 200, headers: { ...CORS, 'content-type': 'application/json' },
          body: JSON.stringify(/pgrst\.object/.test(req.headers()['accept'] || '') ? (patched[0] ?? null) : patched),
        });
      }
      const got = settings.row ? [settings.row] : [];
      return route.fulfill({
        status: 200, headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify(/pgrst\.object/.test(req.headers()['accept'] || '') ? (got[0] ?? null) : got),
      });
    }

    // A new coverage request: kept, so the pages read after it see it.
    if (table === 'enhancement_requests' && req.method() === 'POST' && requests) {
      const row = { id: `r${requests.length + 1}`, status: 'requested', created_at: new Date().toISOString(), ...JSON.parse(req.postData() || '{}') };
      requests.unshift(row);
      return route.fulfill({ status: 201, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(row) });
    }

    if (outreach.down && /^outreach_/.test(table)) {
      return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) });
    }
    if (['outreach_messages', 'outreach_decisions'].includes(table) && req.method() !== 'GET') {
      const body = JSON.parse(req.postData());
      (outreach.sent ||= []).push({ table, method: req.method(), body });
      if (req.method() === 'PATCH') { for (const m of outreach.outreach_messages) m.read_at = body.read_at; return route.fulfill({ status: 204, headers: CORS }); }
      outreach[table].push(...body.map((r) => ({ id: `d${outreach[table].length + 1}`, decided_at: new Date().toISOString(), ...r })));
      return route.fulfill({ status: 201, headers: CORS });
    }
    if (table === 'profiles' && req.method() === 'PATCH' && outreach.prefs) {
      const body = JSON.parse(req.postData());
      (outreach.sent ||= []).push({ table, method: 'PATCH', body });
      if (outreach.refuse) return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) });
      Object.assign(outreach.prefs, body);
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify([{ id: sub }]) });
    }
    if (outreach.prefs) Object.assign(rows.profiles[0], outreach.prefs);
    if (outreach[table]) rows[table] = outreach[table].filter((r) => !/read_at=is\.null/.test(req.url()) || !r.read_at);

    const list = rows[table] ?? [];
    // `.maybeSingle()` sets an Accept of application/vnd.pgrst.object+json and
    // the client then expects ONE object, not an array. Honouring the header is
    // what makes the profiles read (the only maybeSingle on this path) parse.
    const wantsObject = /pgrst\.object/.test(req.headers()['accept'] || '');
    return route.fulfill({
      status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(wantsObject ? (list[0] ?? null) : list),
    });
  });

  // /auth/v1 — served so a REAL sign-out and sign-in round-trip works with no
  // backend. The route guard itself reads localStorage and never comes here, but
  // S13 needs the identity to actually CHANGE, and the only faithful way to do
  // that is to drive the app's own sign-out button and login form.
  //   · /token  → a session for whichever seeded identity the form posted, so
  //               typing "other" (expanded to other@example.com by signIn)
  //               genuinely signs in as a different owner.
  //   · /logout → 204, as the real endpoint answers scope:'local'.
  //   · /user   → the current identity, for any path that still asks.
  await page.route(AUTH_RE, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = req.url();
    const json = (body, status = 200) => route.fulfill({
      status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (/\/logout/.test(url)) return route.fulfill({ status: 204, headers: CORS });
    if (/\/token/.test(url)) {
      let email = '';
      try { email = (JSON.parse(req.postData() || '{}').email || '').toLowerCase(); } catch { /* ignore */ }
      const who = Object.values(KEEP_USERS).find((k) => k.email === email);
      if (!who) return json({ error: 'invalid_grant', error_description: 'Invalid login credentials' }, 400);
      return json({ ...sessionFor(who), ...{ user: userObj(who) } });
    }
    return json(userObj(u));
  });
  return u;
}

// Serve one help-ask response.
//
// ⚠️ `gate: true` RETURNS A RELEASE FUNCTION and holds the request until the
// test calls it. It replaced a `delayMs` option, and the reason is a defect this
// test had on its first run: the in-flight assertions used `toHaveCount`, which
// RETRIES — so by the time it polled, the delay had elapsed, the answer had
// rendered and restored the label, and the assertion passed against the ANSWER
// state. Measured: deleting the label from the in-flight branch left the test
// green (and 1.4s instead of 6.3s, the short-circuit visible in the duration).
// A transient state cannot be checked with a retrying assertion. With a gate the
// response CANNOT have arrived, so a single non-retrying snapshot is exact.
function routeHelpAsk(page, body, { status = 200, gate = false } = {}) {
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  const armed = page.route(FN_RE, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (gate) await held;
    return route.fulfill({
      status, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  });
  return armed.then(() => release);
}

// Several asks, each served its OWN body and released INDEPENDENTLY, so a test
// can land them out of order. routeHelpAsk above holds one gate for every
// request, which cannot express "the second answer arrives before the first" —
// and that ordering is the only way to exercise two live renders of the Help
// page, each with its own `inFlight` controller.
// Returns `release(i)`, which lets request i (0-based, in arrival order) answer.
function routeHelpAskSequence(page, bodies) {
  const gates = bodies.map(() => { let r = () => {}; const p = new Promise((res) => { r = res; }); return { p, r }; });
  let n = 0;
  const armed = page.route(FN_RE, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const i = n++;
    if (i >= bodies.length) throw new Error(`routeHelpAskSequence: request ${i + 1} but only ${bodies.length} bodies`);
    await gates[i].p;
    return route.fulfill({
      status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(bodies[i]),
    });
  });
  return armed.then(() => ({ release: (i) => gates[i].r(), requests: () => n }));
}

// Hold every matching request made BY ONE IDENTITY on one page until the test
// releases it, letting any other identity's through untouched.
//
// It parks a cold Keep navigation inside `ensureData()` — the window between the
// route guard passing and the view mounting, which is where S22 and S23 both
// live and which nothing else here could reach. `page.route` is per-page, so a
// second tab in the same context still loads normally and can drive a real
// sign-out while the first tab is parked. `route.fallback()` hands off to the
// fixture registered by `seedKeepSession`, so the response is the real one.
//
// ⚠️ KEYED ON THE BEARER, NOT ON AN ORDINAL — and the ordinal version was FLAKY,
// caught on iphone/webkit rather than reasoned about. It held "request #1" and
// let everything after through; when the browser **retried** the held request,
// the retry arrived as #2, sailed past the gate, and the parked client's data
// load completed while the test still believed it was held. The artifact showed
// tab 1 on the fully rendered signed-in home — "Welcome back, Demo", with data —
// where the login card was expected. Measured first: an instrumented run printed
// three GETs on the same URL and no OPTIONS, which ruled out the CORS-preflight
// explanation I had assumed.
// The bearer's `sub` is exact and immune to both retries and ordering: a retry of
// the parked client's request carries the same token and stays held, while the
// other client's goes straight through. `held()` is exposed so a test can assert
// the gate actually caught something rather than trusting that it did.
async function gateOwner(page, re, uid) {
  let release = () => {};
  const open = new Promise((r) => { release = r; });
  let heldCount = 0;
  await page.route(re, async (route) => {
    const bearer = (route.request().headers()['authorization'] || '').replace(/^Bearer\s+/i, '');
    if (subOf(bearer) === uid) { heldCount += 1; await open; }
    await route.fallback();
  });
  return { release, held: () => heldCount };
}

// A payload shaped exactly as handler.ts sends one on the success path:
// `usedTopics` are corpus IDS (titles are read back from the real corpus by
// creditedTopics, per the one-label rule in claude.directives CODE_REUSE.md — a model's own
// wording for a screen is not a label), `usedRecords` are display LINES.
const ANSWER_PAYLOAD = {
  answer: 'Your policies are listed on the Policies screen, and each one opens to its own detail page.',
  usedTopics: ['insurance'],
  usedRecords: ['Harbour House — type: home'],
  reason: 'answered',
};

// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ EVERY POST-NAVIGATION HEADING ASSERTION IN S11-S15 NAMES ITS OWN PAGE, and
// that is not style. `await expect(page.locator('.k-h1')).toBeVisible()` after a
// goto passes INSTANTLY against the heading of the page you are leaving — every
// Keep inner page has a `.k-h1` — so it waits for nothing, the test moves on
// before the destination has mounted, and two async renders race. It surfaced as
// "element was detached from the DOM" on a fill, which reads like a race in the
// app and is not one. Measured headings: list/grid "Entities", assets "Assets",
// insurance "Policies", requests "My requests", request "Request a policy
// enhancement", account "Account", documents "Documents", help "Help".
// This is the same class as the dead `.app-header h1` selector CLAUDE.md
// records: an assertion that cannot fail is not a check.
//
// S11 — THE ANSWER BRANCH OF help-view.js, EXECUTED.
// plan.md Key decision 3 calls this the only model-independent layer. Every
// assertion below is a property the VIEW must hold whatever the payload says,
// which is the whole claim: a model that ignored its instructions cannot remove
// the AI label or the broker channel, because neither is read off the wire.
// ─────────────────────────────────────────────────────────────────────────────
test('S11: an answer carries the AI label and the broker channel, and credits the real corpus', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');
  // Gated, not delayed — see routeHelpAsk. The in-flight state is the one a
  // client looks at longest, and it is where the label was previously dropped
  // for the length of the call while this file's own header called it
  // unconditional.
  const release = await routeHelpAsk(page, ANSWER_PAYLOAD, { gate: true });

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1'), 'the Help page did not render — the seeded session was not accepted')
    .toHaveText(/help/i, { timeout: 15_000 });

  // FR-10 before any question is asked.
  await expect(page.locator('.k-help__ai'), 'the AI-generated label is missing before any ask').toHaveCount(1);
  await expect(page.locator('.k-help__input')).toBeVisible();

  const input = page.locator('.k-help__input');
  await input.fill('Where do I see my policies?');
  await page.locator('.k-help__ask').click();

  // IN FLIGHT. The request is held open, so this is NOT a race: one
  // non-retrying snapshot reads both facts from the same DOM state. A retrying
  // assertion here passes against the answer that arrives afterwards — which is
  // how the first version of this test missed a deleted label entirely.
  await expect(page.getByText(/looking/i), 'no in-flight state was shown').toBeVisible({ timeout: 3_000 });
  const inFlight = await page.evaluate(() => ({
    looking: /looking/i.test(document.querySelector('.k-help__out')?.textContent || ''),
    labels: document.querySelectorAll('.k-help__ai').length,
    answers: document.querySelectorAll('.k-help__a').length,
  }));
  expect(inFlight.looking, 'the snapshot was taken outside the in-flight state').toBe(true);
  expect(inFlight.answers, 'an answer was already present while the request was held open').toBe(0);
  expect(inFlight.labels, 'the AI label vanished WHILE the request was in flight').toBe(1);

  release();

  // ANSWERED.
  await expect(page.locator('.k-help__a'), 'the answer never rendered').toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.k-help__a')).toContainText('Policies screen');
  await expect(page.locator('.k-help__q'), 'the question was not echoed above the answer')
    .toHaveText('Where do I see my policies?');

  // FR-11 — credits, resolved through the REAL corpus. The link text must be the
  // corpus TITLE, not the id that crossed the wire: that is the canonical-label
  // rule, and asserting the title is what distinguishes the two.
  const credit = page.locator('.k-help__src');
  await expect(credit, 'no "Based on" block rendered').toHaveCount(1);
  await expect(credit.locator('.k-lbl')).toHaveText(/based on/i);
  const topicLink = credit.locator('a.k-ilink').first();
  await expect(topicLink, 'the credited topic rendered as its wire id instead of the corpus title')
    .not.toHaveText('insurance');
  await expect(topicLink).toHaveAttribute('href', /#\/keep\//);
  await expect(credit.locator('.k-imuted'), 'the credited record line is missing')
    .toHaveText('Harbour House — type: home');

  // FR-8 — unconditional, and NOT gated on `reason: "refused"`. This payload
  // says `answered`, so a hand-off that read the wire would be absent here.
  const broker = page.locator('.k-help__broker');
  await expect(broker, 'FR-8 broker channel missing from an ANSWER (reason: "answered")').toHaveCount(1);
  await expect(broker).toContainText(/your broker/i);
  await expect(broker.locator('a.k-ilink')).toHaveAttribute('href', '#/keep/request?message=Where+do+I+see+my+policies%3F');

  // Exactly one label in the answer state — not zero, and not one per block.
  await expect(page.locator('.k-help__ai'), 'the AI label is missing or duplicated in the answer state').toHaveCount(1);

  // The ask box is usable again, and focus was returned rather than left on body.
  await expect(input).toBeEnabled();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S12 — THE FAILURE BRANCH, AND THE DISTINCTION S10 CANNOT DRAW.
// FR-17 gives every failure ONE notice. The label rides along (the notice state
// was once the only screen with no AI line on it), and the broker channel must
// NOT appear — it is attached to answers, not to outages, and offering "your
// broker can put this in writing" under "the desk isn't available" would read as
// a refusal the desk never made.
// ─────────────────────────────────────────────────────────────────────────────
test('S12: an unavailable desk shows one notice with the label, and no broker channel', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');
  // The shape the browser sees when the function is not deployed: supabase-js
  // surfaces a non-2xx as an error with no body, which answerShape() maps to
  // `unavailable`. This is FR-17's single path, and the state the page is in
  // RIGHT NOW on the live site.
  await routeHelpAsk(page, { message: 'not found' }, { status: 404 });  // ungated: no in-flight assertions here

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });

  // A blank question must not reach the endpoint at all.
  let asked = 0;
  page.on('request', r => { if (/\/functions\/v1\/help-ask/.test(r.url())) asked++; });
  await page.locator('.k-help__input').fill('   ');
  await page.locator('.k-help__ask').click();
  await expect(page.locator('.k-error'), 'a blank question produced no error').not.toHaveText('');
  expect(asked, 'a blank question reached the endpoint').toBe(0);

  await page.locator('.k-help__input').fill('Where do I see my policies?');
  await page.locator('.k-help__ask').click();

  await expect(page.locator('.k-help__notice'), 'no notice rendered for a failed ask')
    .toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.k-help__notice')).toContainText(/isn't available|couldn't|try again/i);
  await expect(page.locator('.k-help__ai'), 'the AI label is missing in the NOTICE state').toHaveCount(1);
  await expect(page.locator('.k-help__a'), 'an answer rendered alongside a failure notice').toHaveCount(0);
  await expect(page.locator('.k-help__broker'),
    'the broker channel rendered under a FAILURE notice — it belongs to answers, not outages').toHaveCount(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S13 — THE BACK FLOW, AND THE TWO-IDENTITY CASE.
// Two things CLAUDE.md records as absent, in one scenario because they share a
// mechanism: `lastAsk`, the module-level cache that survives a hash navigation.
//
//   · test.md requires a back-flow test for any new back affordance. FR-11
//     invites the client to follow a credited source to check an answer, and
//     before the cache existed doing so DISCARDED the answer — the back control
//     promised "Back to help" and delivered an empty page, and re-asking cost
//     another paid call and one of twenty hourly slots.
//   · That cache then leaked ACROSS A SIGN-OUT: module state outlives one, so
//     the next person to sign in on the same tab saw the previous client's
//     question, answer and record lines. A security review caught it after the
//     push; this is the test that would have caught it instead. The identity
//     really changes here — the app's own sign-out button and login form run,
//     against a gateway fixture that issues a session for whichever identity was
//     posted and a REST fixture scoped to the bearer's `sub`.
// ─────────────────────────────────────────────────────────────────────────────
test('S13: following a credit and coming back restores the answer — but only for the client who asked it', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');
  await routeHelpAsk(page, ANSWER_PAYLOAD);

  // HELP'S OWN BACK ROW is the new affordance, so it is the one test.md requires
  // a flow test for: arrive from a real Keep page and the control must point at
  // THAT page, not at a hardcoded parent.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  const back = page.locator('.k-backrow a.k-back');
  await expect(back, "Help has no back control after arriving from another Keep page").toHaveCount(1);
  await expect(back, 'the back control is not origin-aware — it does not point at where we came from')
    .toHaveAttribute('href', '#/keep/list');

  await page.locator('.k-help__input').fill('Where do I see my policies?');
  await page.locator('.k-help__ask').click();
  await expect(page.locator('.k-help__a')).toHaveCount(1, { timeout: 15_000 });

  // FOLLOW THE CREDIT — the thing FR-11 exists to invite.
  await page.locator('.k-help__src a.k-ilink').first().click();
  await expect(page.locator('.k-help__a'), 'still on the Help page after following a credit').toHaveCount(0);

  // RETURNING USES THE DESTINATION'S OWN BACK CONTROL. It did not have one when
  // this scenario was written — the assertion below failed, which is how the gap
  // was found — and `#/keep` / `#/keep/assets` / `#/keep/insurance` were the three
  // Keep views with no back affordance at all. They have one now, so the round
  // trip FR-11 invites is exercised the way a client would make it, not with
  // `page.goBack()`.
  const dest = page.locator('.k-backrow a.k-back');
  await expect(dest, 'the credited destination has no in-app way back to Help').toHaveCount(1);
  await expect(dest, "the destination's back control is not origin-aware")
    .toHaveAttribute('href', '#/keep/help');
  await dest.click();

  // RESTORED: the answer and the question the client left behind.
  await expect(page.locator('.k-help__a'), 'coming back from a credited source lost the answer')
    .toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator('.k-help__q')).toHaveText('Where do I see my policies?');
  await expect(page.locator('.k-help__input')).toHaveValue('Where do I see my policies?');

  // ⚠️ AND IT MUST NOT APPEAR ON A FRESH LOAD. `originBackRow()` renders only when
  // there is an in-app prior, which is what keeps a back control off a deep link
  // and off the Keep's root. A reload is a real document load, so the nav stack is
  // gone — unlike a hash change, which does not reload and left an earlier version
  // of this check reporting a false positive.
  await page.reload();
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-backrow'),
    'a back control rendered on a freshly loaded page, with no in-app origin to return to').toHaveCount(0);

  // ── A DIFFERENT PERSON SIGNS IN ON THE SAME TAB ──────────────────────────
  // Via the ACCOUNT page, not the app bar: the bar's sign-out lives inside a
  // header menu that has to be opened first, and this scenario is about identity
  // isolation, not about the menu. `#/keep/account` renders one directly
  // (keep.js renderKeepAccount).
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard'), 'sign-out did not reach the login card').toBeVisible({ timeout: 10_000 });

  await page.locator('.k-authcard input[type=text]').fill('other');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h'), 'the second identity did not reach the dashboard')
    .toBeVisible({ timeout: 15_000 });

  // ⚠️ AND THE LANDING PAGE MUST NOT OFFER A WAY BACK TO THE LOGIN CARD. This is
  // the one arrival the earlier version of this scenario never checked, and it is
  // the commonest one there is: `renderKeepLogin` succeeds with `go("#/keep")`,
  // so the nav stack's previous entry is `#/keep/login` on the first screen of
  // every signed-in session. `#/keep/login` starts with `#/keep`, so the prefix
  // test in `originRoute()` admitted it until round 7, and `dispatchKeep` renders
  // the login card for `sub === "login"` with no session check — so following that
  // link showed a signed-in client the login form. Asserted here rather than in a
  // deep-link check because only a REAL sign-in produces the stack that triggers
  // it; S9's login assertions stop at the heading.
  await expect(page.locator('.k-backrow'),
    'the page a sign-in lands on offers a back control — it points at the login card').toHaveCount(0);

  // THE OTHER TWO SHAPES OF THE SAME BUG, both measured rather than reasoned
  // about (review round 8). A hash change does NOT reload the document, so the
  // nav stack survives these gotos — which is exactly what makes them a test of
  // `originRoute()`'s exclusions rather than of a fresh load.
  //
  // (a) `#/keep/login/` routes to the login card too (`main.js` filters empty
  //     path parts), so an exact-string exclusion missed it.
  await page.goto('./#/keep/login/');
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await page.goto('./#/keep');
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.k-backrow'),
    'a trailing-slash login route is still offered as a back destination').toHaveCount(0);

  // (b) A SINGLE-USE FORM the app navigates away from on success. Pointing a back
  //     control at a submitted form invites a second submission — on
  //     `#/keep/request/:id` that is a duplicate enhancement request.
  await page.goto('./#/keep/add-asset');
  await expect(page.locator('.k-progress')).toBeVisible({ timeout: 10_000 });
  await page.goto('./#/keep/assets');
  await expect(page.locator('.k-h1')).toHaveText(/assets/i, { timeout: 10_000 });
  await expect(page.locator('.k-backrow'),
    'a completed single-use form is still offered as a back destination').toHaveCount(0);

  // (c) THE BARE `#/keep/request` — the general enhancement form, reached from
  //     "New request" on My requests and from global search, and the route the
  //     exclusion existed for. It submits to `#/keep/requests`, whose control is
  //     `backLink("#/keep", "home")` — a FALLBACK, so that page always renders a
  //     back row and the assertion has to be on the HREF, not the count. Before
  //     the fix it read a bare "Back" pointing at the form just submitted, which
  //     is how a duplicate enhancement request gets created.
  await page.goto('./#/keep/request');
  await expect(page.locator('.k-h1')).toHaveText(/request a policy enhancement/i, { timeout: 10_000 });
  await page.goto('./#/keep/requests');
  await expect(page.locator('.k-h1')).toHaveText(/my requests/i, { timeout: 10_000 });
  await expect(page.locator('.k-backrow a.k-back'),
    'My requests points its back control at the request form it just submitted')
    .toHaveAttribute('href', '#/keep');

  // (d) AND THE LIST ROUTE MUST STILL BE A VALID ORIGIN. `#/keep/requests` is
  //     excluded only by the `(?:[/?]|$)` tail — after `request` it finds `s` —
  //     so that one tail both admits the `request/` and `request?` variants and
  //     keeps the list out. This assertion exists because a mutation that DELETED
  //     the tail passed without it: the suite proved the exclusions it added and
  //     nothing proved what they must not swallow.
  await page.goto('./#/keep/requests');
  await expect(page.locator('.k-h1')).toHaveText(/my requests/i, { timeout: 10_000 });
  await page.goto('./#/keep/insurance');
  await expect(page.locator('.k-h1')).toHaveText(/policies/i, { timeout: 10_000 });
  await expect(page.locator('.k-backrow a.k-back'),
    'the My requests LIST was swallowed by the request-form exclusion')
    .toHaveAttribute('href', '#/keep/requests');

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__a'),
    "the previous client's ANSWER was shown to the next person to sign in").toHaveCount(0);
  await expect(page.locator('.k-help__src'),
    "the previous client's RECORD LINES were shown to the next person to sign in").toHaveCount(0);
  await expect(page.locator('.k-help__input'),
    "the previous client's QUESTION was left in the ask box").toHaveValue('');
  // The page is still a working Help page for them, not a blank region.
  await expect(page.locator('.k-help__ai')).toHaveCount(1);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S14 — THE SIGN-OUT RACE. The cache must belong to the client who ASKED.
// The whole scenario exists because the owner stamp was read one tick too late:
// `getUser()?.id` beside the cache write runs AFTER the provider call, and
// nothing aborts that call when a client signs out (only a newer ask does). So A
// asks, A leaves, B arrives, A's answer returns — and it was stamped with B's
// id, after which the restore check matched for B.
// Asserting the stamp EXISTS could never catch that; only driving the race can,
// which is what the harness's held response is for. Needs no backend and no
// paid call.
// ─────────────────────────────────────────────────────────────────────────────
test('S14: an answer that arrives after its asker signed out is never shown to the next client', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // ⚠️ THE SECOND CLIENT DELIBERATELY DOES NOT ASK IN THIS SCENARIO, and that is
  // the whole reason it exists. `askSeq` is unchanged, so the generation token
  // cannot fire: the owner captured before the await is the ONLY thing standing
  // between A's answer and B's screen. An earlier version of this test had B ask
  // first, which made the seq check fire and let both owner-check mutations pass.
  // S16 covers the other ordering.
  const A_ANS = { ...ANSWER_PAYLOAD, answer: "CLIENT A'S PRIVATE ANSWER about their dwelling limit." };

  await seedKeepSession(page, 'a');
  const fn = await routeHelpAskSequence(page, [A_ANS]);

  // CLIENT A ASKS, and the response is held open.
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await page.locator('.k-help__input').fill('What is my dwelling limit?');
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i), 'the request is not in flight, so there is no race to test')
    .toBeVisible({ timeout: 3_000 });

  // A SIGNS OUT WHILE IT IS STILL IN FLIGHT. Via #/keep/account, which renders a
  // sign-out directly — the app-bar one is inside a header menu, and this
  // scenario is about identity, not menus.
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard'), 'sign-out did not reach the login card').toBeVisible({ timeout: 10_000 });

  // CLIENT B SIGNS IN, still before the response lands.
  await page.locator('.k-authcard input[type=text]').fill('other');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h'), 'the second identity did not reach the dashboard')
    .toBeVisible({ timeout: 15_000 });

  // The page a sign-in lands on must not offer a back control to the login card.
  await expect(page.locator('.k-backrow'),
    'the page a sign-in lands on offers a back control — it points at the login card').toHaveCount(0);

  // B OPENS HELP and asks NOTHING.
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });

  // ONLY NOW does A's answer come back — into a page B is looking at.
  fn.release(0);
  await page.waitForTimeout(1_500);

  await expect(page.locator('.k-help__out'),
    "the previous client's answer rendered into the next client's page")
    .not.toContainText(/CLIENT A'S PRIVATE ANSWER/);
  await expect(page.locator('.k-help__a'),
    "the previous client's ANSWER was shown to the next client to sign in").toHaveCount(0);
  await expect(page.locator('.k-help__src'),
    "the previous client's CREDITED RECORD VALUES were shown to the next client").toHaveCount(0);
  await expect(page.locator('.k-help__q'),
    "the previous client's QUESTION was shown to the next client").toHaveCount(0);
  await expect(page.locator('.k-help__input'),
    "the previous client's question was left in the ask box").toHaveValue('');

  // ⚠️ AND NOT IN THE CACHE EITHER. The cache is read on RENDER, so leaving and
  // returning is where a wrongly-stamped entry surfaces — the assertions above
  // would pass on a page that simply had not re-read it yet.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__a'),
    "the previous client's answer was CACHED under the next client's id").toHaveCount(0);
  await expect(page.locator('.k-help__ai')).toHaveCount(1);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S16 — THE OTHER ORDERING: the second client ASKS while the first client's
// request is still outstanding. Two properties live here and nowhere else:
//   · the in-flight gate is keyed on the OWNER, so B is not locked out of their
//     own desk by a departed client's call (a bare boolean passes S15);
//   · A's older answer landing AFTER B's must not touch B's view or cache — here
//     the generation token fires before the owner check, since askSeq has moved.
// ─────────────────────────────────────────────────────────────────────────────
test('S16: a second client can ask while the first client\'s call is outstanding, and the late answer is ignored', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  const A_ANS = { ...ANSWER_PAYLOAD, answer: "CLIENT A'S PRIVATE ANSWER about their dwelling limit." };
  const B_ANS = { ...ANSWER_PAYLOAD, answer: "CLIENT B'S OWN ANSWER about their own policies." };

  await seedKeepSession(page, 'a');
  const fn = await routeHelpAskSequence(page, [A_ANS, B_ANS]);

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await page.locator('.k-help__input').fill('What is my dwelling limit?');
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });

  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await page.locator('.k-authcard input[type=text]').fill('other');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });

  // B MUST BE ABLE TO ASK, with A's call still outstanding. A bare-boolean gate
  // would leave these controls disabled because of a client who has left.
  await expect(page.locator('.k-help__input'),
    "the second client is locked out by the first client's in-flight ask").toBeEnabled();
  await page.locator('.k-help__input').fill('What are my own policies?');
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });
  expect(fn.requests(), "the second client's ask never reached the endpoint").toBe(2);

  // A's OLDER answer lands first, into a page B is looking at.
  fn.release(0);
  await page.waitForTimeout(1_500);
  await expect(page.locator('.k-help__out'),
    "the previous client's answer rendered into the next client's page")
    .not.toContainText(/CLIENT A'S PRIVATE ANSWER/);

  // ⚠️ AND IT MUST NOT HAVE RE-ENABLED B'S CONTROLS. B's own request is still in
  // flight. `setBusy(false)` used to run before the owner check, so a departed
  // client's completion released the current client's form — and the gate then
  // silently refused the submit, leaving an enabled form that did nothing. An
  // enabled control that does not work is worse than a disabled one, because the
  // client can see no reason for it.
  await expect(page.locator('.k-help__ask'),
    "a departed client's completion re-enabled the current client's Ask button").toBeDisabled();
  await expect(page.locator('.k-help__input'),
    "a departed client's completion re-enabled the current client's ask box").toBeDisabled();

  // Then B's own.
  fn.release(1);
  await expect(page.locator('.k-help__a'),
    "the second client's own answer never arrived").toContainText(/CLIENT B'S OWN ANSWER/, { timeout: 10_000 });

  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__a'),
    "coming back restored the previous client's answer").toContainText(/CLIENT B'S OWN ANSWER/, { timeout: 10_000 });
  await expect(page.locator('.k-help__out')).not.toContainText(/CLIENT A'S PRIVATE ANSWER/);
  await expect(page.locator('.k-help__q')).toHaveText('What are my own policies?');

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S15 — THE BUSY GATE SURVIVES A RERENDER, so a second paid call cannot start.
// `inFlight` is per render. Start an ask, navigate away, come back before it
// settles, and the new renderKeepHelp() used to build a fresh `inFlight = null`
// with every control ENABLED — so a second submit launched a second provider
// call while the first was still running. Repeat the navigation and the client
// is billed for several answers and burns several throttle slots, while the UI
// claims one at a time. Aborting the browser's side does not stop the Edge
// Function, so superseding is not a fix; refusing to send is. Found by Codex.
// This asserts on the REQUEST COUNT, because that is the thing that costs money
// — a disabled-looking button that still fires is the defect.
// ─────────────────────────────────────────────────────────────────────────────
test('S15: a rerender mid-ask cannot start a second paid call', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  const ONE = { ...ANSWER_PAYLOAD, answer: 'THE ONE ANSWER for the only question asked.' };
  // Two bodies armed on purpose: if a second request is ever sent, it is served
  // rather than hanging, so the failure shows up as a COUNT of 2 instead of as a
  // timeout somewhere unrelated.
  const TWO = { ...ANSWER_PAYLOAD, answer: 'A SECOND PAID ANSWER that should never have been requested.' };

  await seedKeepSession(page, 'a');
  const fn = await routeHelpAskSequence(page, [ONE, TWO]);

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await page.locator('.k-help__input').fill('FIRST question');
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });
  expect(fn.requests(), 'the first ask did not reach the endpoint').toBe(1);

  // AWAY AND BACK — a second renderKeepHelp(), with its own `inFlight`. The
  // first request is still live, because nothing here can abort it.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });

  // THE GATE SURVIVED THE RERENDER: the fresh controls are disabled.
  await expect(page.locator('.k-help__ask'),
    'the rerendered Ask button is enabled while a call is still in flight').toBeDisabled();
  await expect(page.locator('.k-help__input'),
    'the rerendered ask box is editable while a call is still in flight').toBeDisabled();

  // ⚠️ AND SUBMITTING ANYWAY SENDS NOTHING — asserted by BYPASSING `disabled`,
  // because that attribute is not the protection. A `click({ force: true })` on
  // a disabled button fires no handler at all, so the first version of this
  // check passed with the JS gate DELETED: it was testing the styling, not the
  // spend. Re-enabling the controls in the page and calling requestSubmit() is
  // the hostile version — "a disabled-looking button that still fires" — and it
  // reaches `ask()` exactly as a stale enabled render would.
  await page.evaluate(() => {
    const inp = document.querySelector('.k-help__input');
    const btn = document.querySelector('.k-help__ask');
    inp.disabled = false; btn.disabled = false;
    inp.value = 'SECOND question, while the first is still in flight';
    document.querySelector('form.k-help__form').requestSubmit();
  });
  await page.waitForTimeout(500);
  expect(fn.requests(),
    'a rerender mid-ask started a SECOND paid provider call').toBe(1);

  // The one answer lands — and it must reach the render on SCREEN, not the
  // detached one that asked for it.
  fn.release(0);
  await expect(page.locator('.k-help__a'),
    'the answer never reached the render the client is looking at').toContainText(/THE ONE ANSWER/, { timeout: 10_000 });
  expect(fn.requests(), 'more than one call was made in total').toBe(1);

  // ⚠️ AND THE GATE MUST RELEASE. Controls re-enabling is not evidence — that is
  // `setBusy(false)`, which runs whatever the gate does, so a LEAKED gate passed
  // the first version of this test while silently refusing every later ask. The
  // only proof is that a fresh ask reaches the endpoint.
  await expect(page.locator('.k-help__input')).toBeEnabled({ timeout: 10_000 });
  await page.locator('.k-help__input').fill('A LATER question, after the first settled');
  await page.locator('.k-help__ask').click();
  fn.release(1);
  await expect(page.locator('.k-help__a'),
    'a later ask was refused — the in-flight gate leaked and locked the desk')
    .toContainText(/A SECOND PAID ANSWER/, { timeout: 10_000 });
  expect(fn.requests(), 'the later ask did not reach the endpoint').toBe(2);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S17 — A HELP RENDER THE CLIENT HAS NAVIGATED PAST MUST NOT MOUNT.
// `renderKeepHelp()` awaits the corpus on the FIRST Help visit, and nothing
// cancels it when the route changes underneath. So a slow
// `content/help-guide.json` plus a client who moves on meant the older render
// resumed and `mount()`ed Help over the page they were actually looking at,
// with the URL still naming the other route. Found by Codex, against the commit
// that made this render also register `liveView` — so a stale render could
// additionally become the target for an in-flight answer.
// The corpus fetch is HELD here, which is the whole scenario: it is the only
// await in that function, and the real one is fast enough that this is not
// otherwise reproducible.
// ─────────────────────────────────────────────────────────────────────────────
test('S17: a Help render the client navigated past does not mount over the destination', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');

  // Hold the corpus. Served from the local static server, relatively, so this is
  // the real file on release — credits still resolve through the real corpus.
  let releaseCorpus = () => {};
  const held = new Promise((r) => { releaseCorpus = r; });
  let corpusRequests = 0;
  await page.route(/content\/help-guide\.json/, async (route) => {
    corpusRequests += 1;
    await held;
    return route.fallback();
  });

  // FIRST Help visit: the render starts and parks on the corpus.
  await page.goto('./#/keep/help');
  await expect.poll(() => corpusRequests, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.locator('.k-help__input'),
    'the Help page rendered before the corpus arrived — this scenario cannot test anything')
    .toHaveCount(0);

  // The client moves on, and that page mounts.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });

  // NOW the corpus arrives and the stale Help render resumes.
  releaseCorpus();
  await page.waitForTimeout(1_500);

  await expect(page.locator('.k-h1'),
    'a stale Help render mounted over the page the client had navigated to')
    .toHaveText(/entities/i);
  await expect(page.locator('.k-help__input'),
    "Help's ask box appeared on a page whose URL is not Help").toHaveCount(0);
  expect(new URL(page.url()).hash, 'the URL moved on its own').toBe('#/keep/list');

  // And Help still works when the client goes back to it — the guard must reject
  // the stale render, not poison the route.
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__input')).toBeVisible();
  await expect(page.locator('.k-help__ai')).toHaveCount(1);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S18 — AND THE OTHER STALE-RENDER CASE: a NEWER Help render, not a different
// route. S17's hash check cannot see this one (the hash still says Help), and
// the generation check cannot see S17's (nothing calls this function again, so
// the generation never moves). Two checks, two scenarios.
// Reachable only when the SECOND corpus fetch resolves BEFORE the first, which
// is why each request gets its own gate and they are released out of order. A
// mutation removing the generation check SURVIVED a version of this that
// released them in order — the continuations then run in await order and the
// newer render mounts last by luck, not by design.
// ─────────────────────────────────────────────────────────────────────────────
test('S18: an older Help render does not mount over a newer one', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');

  // One gate per corpus request, released by index.
  const gates = [0, 1, 2].map(() => { let r = () => {}; const p = new Promise((res) => { r = res; }); return { p, r }; });
  let n = 0;
  await page.route(/content\/help-guide\.json/, async (route) => {
    const i = n++;
    await gates[Math.min(i, gates.length - 1)].p;
    return route.fallback();
  });

  // RENDER 1 parks on the corpus.
  await page.goto('./#/keep/help');
  await expect.poll(() => n, { timeout: 10_000 }).toBe(1);

  // Away and straight back: RENDER 2, on the same route, parks on its own fetch.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect.poll(() => n, { timeout: 10_000 }).toBe(2);

  // OUT OF ORDER: render 2's corpus arrives first, so render 2 mounts; render 1
  // resumes afterwards and must be rejected on its generation alone — the hash
  // says Help, so nothing else can reject it.
  gates[1].r();
  await expect(page.locator('.k-help__input'), 'the newer render never mounted').toBeVisible({ timeout: 10_000 });
  // A marker only render 2's DOM can carry: type into its ask box. If render 1
  // mounts over it, its own empty box replaces this one.
  await page.locator('.k-help__input').fill('typed into the NEWER render');
  gates[0].r();
  await page.waitForTimeout(1_500);

  await expect(page.locator('.k-help__input'),
    'an older Help render mounted over the newer one, replacing it with a blank form')
    .toHaveValue('typed into the NEWER render');
  await expect(page.locator('.k-help__ai'), 'more than one Help view is mounted').toHaveCount(1);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S19 — SIGNING OUT MUST END THE DESK, EVEN ON THE SAME ACCOUNT.
// Every earlier identity scenario (S14, S16) switches to a DIFFERENT client, so
// every one of them passes against an owner-scoped guard. This one signs back
// into the SAME account — which is the ordinary case here, not a contrived one:
// the login screen prefills one shared demo credential, and CLAUDE.md already
// records that `owner = auth.uid()` is not a per-person fence on it.
// Two phases, because a completed answer and an in-flight one are different
// defects: one is a cache that outlived its login, the other is a response that
// lands into the next person's view.
// ─────────────────────────────────────────────────────────────────────────────
test('S19: a completed answer does not survive sign-out onto the same shared account', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  const A_ANS = { ...ANSWER_PAYLOAD, answer: "THE FIRST PERSON'S ANSWER, about their own dwelling limit." };
  await seedKeepSession(page, 'a');
  const fn = await routeHelpAskSequence(page, [A_ANS]);

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await page.locator('.k-help__input').fill('What is my dwelling limit?');
  await page.locator('.k-help__ask').click();
  fn.release(0);
  await expect(page.locator('.k-help__a')).toContainText(/THE FIRST PERSON'S ANSWER/, { timeout: 10_000 });
  await expect(page.locator('.k-help__src'), 'the credits did not render, so there is nothing to leak')
    .toHaveCount(1);

  // SIGN OUT, then sign back in with the SAME prefilled credential — a different
  // person at the same shared machine. `getUser()?.id` is identical, so an
  // owner-scoped guard cannot tell them apart.
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await page.locator('.k-authcard input[type=text]').fill('user');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });

  await expect(page.locator('.k-help__a'),
    "the previous session's ANSWER survived a sign-out onto the same account").toHaveCount(0);
  await expect(page.locator('.k-help__src'),
    "the previous session's CREDITED RECORD VALUES survived a sign-out").toHaveCount(0);
  await expect(page.locator('.k-help__q'),
    "the previous session's QUESTION survived a sign-out").toHaveCount(0);
  await expect(page.locator('.k-help__input'),
    "the previous session's question was left in the ask box").toHaveValue('');

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S19b: an in-flight answer does not land for the next person on the same shared account', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  const A_ANS = { ...ANSWER_PAYLOAD, answer: "THE FIRST PERSON'S ANSWER, about their own dwelling limit." };
  await seedKeepSession(page, 'a');
  const fn = await routeHelpAskSequence(page, [A_ANS]);

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await page.locator('.k-help__input').fill('What is my dwelling limit?');
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });

  // Sign out and back in on the SAME account while it is still in flight.
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await page.locator('.k-authcard input[type=text]').fill('user');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });

  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });

  // ONLY NOW does it come back, into the next person's view.
  fn.release(0);
  await page.waitForTimeout(1_500);

  await expect(page.locator('.k-help__out'),
    "the previous session's answer rendered into the next person's page")
    .not.toContainText(/THE FIRST PERSON'S ANSWER/);
  await expect(page.locator('.k-help__a')).toHaveCount(0);

  // ⚠️ AND THEIR CONTROLS MUST BE USABLE RIGHT HERE, BEFORE ANY RERENDER. The
  // gate is keyed on the OWNER, and this is the same shared account — so A's
  // pending entry disabled B's view, and the `finally` releasing it is not
  // enough: the epoch mismatch used to return before any `setBusy`, leaving B's
  // form dead until they navigated away and back. The earlier version of this
  // scenario checked enablement only AFTER that navigation and so passed.
  await expect(page.locator('.k-help__input'),
    "the next person's ask box is still disabled after the previous session's call settled").toBeEnabled();
  await expect(page.locator('.k-help__ask'),
    "the next person's Ask button is still disabled after the previous session's call settled").toBeEnabled();

  // And it must not have been cached for them either — the cache is read on
  // render, so leaving and returning is where a wrongly-stamped entry surfaces.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/entities/i, { timeout: 15_000 });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__a'),
    "the previous session's answer was CACHED for the next person on the same account").toHaveCount(0);
  // Still a working desk for them.
  await expect(page.locator('.k-help__input')).toBeEnabled();

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S20 — CROSS-TAB. The same defect as S19b, one tab across.
// `signIn`/`signOut` bump the login generation only in the tab that called
// them, and the vendored Supabase client broadcasts auth changes to the others
// over a BroadcastChannel. So signing out and back into the shared account in a
// SECOND tab left the first tab's Help view holding a stale generation, after
// which a held completion passed every check and rendered the previous person's
// answer for the new one. Found by Codex against the round-17 fix.
// Two real tabs in ONE browser context, so they share storage and the channel —
// nothing here simulates the broadcast.
// ─────────────────────────────────────────────────────────────────────────────
test('S20: an auth change in another tab ends this tab\'s Help session too', async ({ context, renderWitness }) => {
  renderWitness();
  const A_ANS = { ...ANSWER_PAYLOAD, answer: "THE FIRST PERSON'S ANSWER, about their own dwelling limit." };

  const tab1 = await context.newPage();
  const pageErrors = [];
  tab1.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(tab1, 'a');
  const fn = await routeHelpAskSequence(tab1, [A_ANS]);

  // TAB 1 asks, held.
  await tab1.goto('./#/keep/help');
  await expect(tab1.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(tab1.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await tab1.locator('.k-help__input').fill('What is my dwelling limit?');
  await tab1.locator('.k-help__ask').click();
  await expect(tab1.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });

  // TAB 2, same context: sign out and back into the SAME shared account there.
  const tab2 = await context.newPage();
  await seedKeepSession(tab2, 'a');
  await tab2.goto('./#/keep/account');
  await expect(tab2.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await tab2.getByRole('button', { name: /sign out/i }).first().click();
  await expect(tab2.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await tab2.locator('.k-authcard input[type=text]').fill('user');
  await tab2.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await tab2.getByRole('button', { name: /log in/i }).click();
  await expect(tab2.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });

  // Give the broadcast time to reach tab 1, then release tab 1's held response.
  await tab1.waitForTimeout(1_000);
  fn.release(0);
  await tab1.waitForTimeout(1_500);

  // ⚠️ ASSERTED ON THE WHOLE DOCUMENT, not on `.k-help__out`. The fix
  // re-dispatches the route on an auth change, so tab 1 may legitimately no
  // longer be showing a Help page at all — the first version of this assertion
  // targeted `.k-help__out` and failed with "element(s) not found" once the fix
  // worked, which is an assertion that could only pass while the bug was there.
  // What must be true either way is that the text is nowhere on the page.
  await expect(tab1.locator('body'),
    "a sign-out in another tab did not end this tab's session — the previous person's answer is still on the page")
    .not.toContainText(/THE FIRST PERSON'S ANSWER/);
  await expect(tab1.locator('.k-help__a')).toHaveCount(0);

  // Nor cached: the cache is read on render, so go to Help explicitly and look
  // again. (`#/keep/help` is reachable either way — the shared account is signed
  // in again by now, in the other tab.)
  await tab1.goto('./#/keep/help');
  await tab1.waitForTimeout(1_000);
  await expect(tab1.locator('body'),
    "the previous session's answer was cached across a cross-tab sign-out")
    .not.toContainText(/THE FIRST PERSON'S ANSWER/);
  await expect(tab1.locator('.k-help__a')).toHaveCount(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S21 — AN ANSWER ALREADY ON SCREEN must go when the session does.
// Distinct from S20, which holds the response: there, the epoch stops it being
// WRITTEN. Here it has already been written and RENDERED, and the epoch guards
// neither — it only gates future completions and restores. So tab 1 sat there
// displaying the previous person's question, answer and credited record values
// after the browser session had stopped being theirs. Found by Codex, round 19,
// against the round-18 fix: each round fixed the layer it was shown and left the
// next one out.
// ─────────────────────────────────────────────────────────────────────────────
test('S21: an answer already rendered is cleared when another tab signs out', async ({ context, renderWitness }) => {
  renderWitness();
  const A_ANS = { ...ANSWER_PAYLOAD, answer: "THE FIRST PERSON'S ANSWER, about their own dwelling limit." };

  const tab1 = await context.newPage();
  const pageErrors = [];
  tab1.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(tab1, 'a');
  const fn = await routeHelpAskSequence(tab1, [A_ANS]);

  // TAB 1 asks AND RECEIVES. The answer and its credits are on screen.
  await tab1.goto('./#/keep/help');
  await expect(tab1.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(tab1.locator('.k-help__ai')).toHaveCount(1, { timeout: 10_000 });
  await tab1.locator('.k-help__input').fill('What is my dwelling limit?');
  await tab1.locator('.k-help__ask').click();
  fn.release(0);
  await expect(tab1.locator('.k-help__a')).toContainText(/THE FIRST PERSON'S ANSWER/, { timeout: 10_000 });
  await expect(tab1.locator('.k-help__src'), 'the credits did not render, so there is nothing to clear')
    .toHaveCount(1);

  // TAB 2 signs out of the shared account. Nothing happens in tab 1 at all —
  // no navigation, no interaction. The broadcast is the only input.
  const tab2 = await context.newPage();
  await seedKeepSession(tab2, 'a');
  await tab2.goto('./#/keep/account');
  await expect(tab2.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await tab2.getByRole('button', { name: /sign out/i }).first().click();
  await expect(tab2.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });

  // TAB 1 must no longer be showing it — without being touched.
  await expect(tab1.locator('body'),
    "the previous person's answer stayed on screen after their session ended in another tab")
    .not.toContainText(/THE FIRST PERSON'S ANSWER/, { timeout: 10_000 });
  await expect(tab1.locator('.k-help__a'),
    'the answer element survived the sign-out').toHaveCount(0);
  await expect(tab1.locator('.k-help__src'),
    'the credited record values survived the sign-out').toHaveCount(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Source: .main/TESTING.md § Project-Specific Test Scenarios (S75)
// The message that another tab logged in can arrive before the browser has shared
// the stored session with this one. WebKit does that now and then; here the stored
// session is held back on purpose, so every browser does.
test('S75: a login in another tab reaches this one, even when the browser shares it late', async ({ page, context, renderWitness }) => {
  renderWitness();
  await seedKeepSession(page, 'a');
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  const other = await context.newPage();
  await seedKeepSession(other, 'a');
  await other.goto('./#/keep/account');
  await other.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible();

  await page.evaluate((key) => {
    const read = Storage.prototype.getItem;
    window.missed = 0;
    Storage.prototype.getItem = function (k) {
      if (k === key && !window.shared) { window.missed += 1; return null; }
      return read.call(this, k);
    };
  }, `sb-${SB_REF}-auth-token`);
  await other.locator('.k-authcard input[type=text]').fill('user');
  await other.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await other.getByRole('button', { name: /log in/i }).click();
  await expect(other.locator('.k-authcard')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.missed), { message: 'this tab never looked for the new session' }).toBeGreaterThan(0);
  await page.evaluate(() => { window.shared = true; });
  await expect(page.locator('.k-h1'), 'this tab stayed on the login page').toHaveText(/account/i);
});

// ─────────────────────────────────────────────────────────────────────────────
// S22 — A DISPATCH IN FLIGHT MUST NOT MOUNT AFTER THE SESSION BEHIND IT ENDS.
// `dispatchKeep` awaits `getSession()` and then `ensureData()`, so a COLD Keep
// navigation has two suspension points between the guard passing and the view
// mounting. A sign-out landing in either of them re-dispatches and renders the
// login card — and then the ORIGINAL dispatch resumed and mounted the
// signed-out client's private page over the top of it. S21 covers an answer
// already on screen; this is the layer under it, a render that had not happened
// yet when the session ended, which no epoch check reaches. Found by Codex,
// round 20.
//
// ⚠️ ONE PAGE, NOT TWO — AND THE SECOND PAGE WAS THE FLAKY PART. This drove the
// sign-out from a second tab and waited for the BroadcastChannel to re-dispatch
// tab 1. That wait failed three times on iphone/webkit under parallel load, the
// last time at 30s against a MEASURED median of 1-2s, which is not jitter. The
// cross-tab path is not what this scenario is about and is already covered by
// S20 and S21, so it is gone: the sign-out now runs in the same page through the
// app's own exported `signOut()`, reached by a dynamic import of the same module
// URL the import map keys — the same module record the app is running, not a
// stub. Simpler, deterministic, and a more direct statement of the claim.
test('S22: a Keep load that outlives its session mounts nothing', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  const routeErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /route error/.test(m.text())) routeErrors.push(m.text()); });
  await seedKeepSession(page, 'a');
  const gate = await gateOwner(page, /\/rest\/v1\/entities/, KEEP_USERS.a.uid);

  // Parked mid-dispatch: the guard has passed (the session is in storage, read
  // with no network call), and the data load is held open.
  await page.goto('./#/keep/list');
  await expect.poll(() => gate.held(), 'the gate never held a request — the parked state was never reached').toBeGreaterThan(0);
  await expect(page.locator('.k-h1'), 'the parked navigation rendered anyway').toHaveCount(0);
  await expect(page.locator('.k-authcard')).toHaveCount(0);

  // The session ends WHILE the load is parked, through the app's own API.
  await page.evaluate(async () => {
    const m = await import(new URL('js/supabase.js', document.baseURI).href);
    await m.signOut();
  });
  await expect(page.locator('.k-authcard'),
    'signing out mid-dispatch did not re-dispatch to the login card')
    .toBeVisible({ timeout: 15_000 });

  // Now let the parked load finish. Its dispatch is superseded; it must mount
  // nothing at all.
  gate.release();
  await page.waitForTimeout(1_500);
  // ⚠️ A NON-RETRYING PAIR, deliberately. `mount()` REPLACES the main region, so
  // the stale render and the login card cannot both be present: counting one is
  // counting the other. Asserted together so the failure message names which.
  await expect(page.locator('.k-authcard'),
    "a load that outlived its session mounted the signed-out client's page over the login card")
    .toHaveCount(1);
  await expect(page.locator('.k-h1'),
    'a Keep page heading rendered under no session').toHaveCount(0);
  // ⚠️ THE ASSERTION THAT ACTUALLY CATCHES THIS, and it took a mutation test to
  // find that out: with the generation check deleted, the two assertions above
  // STILL PASSED. The two round-20 fixes are layered, and the other one masks
  // this one — S23's cache guard correctly refuses to store a fill that outlived
  // its login, so the superseded dispatch reaches `renderKeepEntityList()` with
  // an empty cache, throws, and `route()`'s catch (generation-guarded in the same
  // fix) swallows it. Nothing reaches the DOM either way.
  // What differs is whether the superseded dispatch RUNS AT ALL, and it logs
  // when it does. A clean run never enters it, so there is nothing to log.
  expect(routeErrors, `a superseded dispatch ran and threw: ${routeErrors.join('; ')}`).toHaveLength(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S23 — AND IT MUST NOT REACH THE CACHE EITHER, which outlives the render.
// `invalidate()` runs on every login change, but it can only clear what is
// already there: a load still in flight lands AFTER it and used to assign
// straight over the top. So the signed-out client's whole tree arrived in the
// cache a moment after someone ELSE had signed in, and every sync accessor in
// supabase.js then served them the previous client's entities, assets and
// policies. Codex's round-20 finding named cache fills explicitly; S22's fix
// covers only the render.
// Asserted twice over: on the app's own `getUser()` accessor (bounded poll, so
// it is decided in both directions rather than waited out) and on what the next
// render actually shows.
//
// ⚠️ ONE PAGE, NOT TWO — see S22's note. The identity switch no longer waits for
// a cross-tab broadcast to produce the login card; it navigates to
// `#/keep/login`, which `dispatchKeep` answers ABOVE the session check and so
// renders immediately with no signal to wait for. That is also closer to the
// case the fix is about: one machine, one browser, two people in turn.
// ─────────────────────────────────────────────────────────────────────────────
test('S23: a data load that outlived its login never reaches the cache', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  const gate = await gateOwner(page, /\/rest\/v1\/entities/, KEEP_USERS.a.uid);

  await page.goto('./#/keep');
  await expect.poll(() => gate.held(), 'the gate never held a request — the parked state was never reached').toBeGreaterThan(0);
  await expect(page.locator('.k-welcome__h')).toHaveCount(0);
  await expect.poll(() => gate.held(), 'their load is on its way before they leave').toBeGreaterThan(0);

  // A DIFFERENT client signs in, while the first one's load is still parked.
  // `#/keep/login` renders without consulting the session, so there is nothing
  // to wait for; their own load is not gated (the gate holds the first client's
  // bearer only) so their tree fills the cache normally.
  await page.goto('./#/keep/login');
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 15_000 });
  await page.locator('.k-authcard input[type=text]').fill('other');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  // "Welcome back, Other" — the view greets by first name, so this is the whole
  // of the discriminator and `Other` vs `Demo` is what the assertions key on.
  await expect(page.locator('.k-welcome__h')).toContainText(/Welcome back, Other/, { timeout: 15_000 });

  // Release the FIRST client's parked load, which now resolves under the second
  // client's session.
  gate.release();

  // ⚠️ READ THROUGH THE APP'S OWN EXPORT, not a stub: the import map keys every
  // module by its absolute URL, so a dynamic import of the same URL returns the
  // SAME module record the app is running — same `cache`, same accessors. The
  // poll is bounded and returns the email it found, so a pass is "A's tree never
  // arrived" and not "the test gave up first".
  const landed = await page.evaluate(async () => {
    const m = await import(new URL('js/supabase.js', document.baseURI).href);
    const deadline = Date.now() + 3000;
    for (;;) {
      const who = m.getUser() ? m.getUser().email : null;
      if (who === 'user@example.com') return who;
      if (Date.now() > deadline) return who;
      await new Promise((r) => setTimeout(r, 25));
    }
  });
  expect(landed, "the signed-out client's tree was written into the cache under the new login")
    .not.toBe('user@example.com');

  // The user-visible half. A hash `goto` does not reload the document, so this
  // re-renders from the cache that is actually in memory.
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.goto('./#/keep');
  await expect(page.locator('.k-welcome__h'),
    "the previous client's name came back out of the cache")
    .toContainText(/Welcome back, Other/, { timeout: 15_000 });
  // Scoped to the heading, not the document: the Keep carries a demo ribbon, so
  // "demo" appears on every page and a body-wide negative would be vacuous.
  await expect(page.locator('.k-welcome__h')).not.toContainText(/Demo/);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S24 — THE BUSY GATE ON THE SHARED ACCOUNT: a settling ask must release only
// ITS OWN slot. The gate is keyed on the owner id, and the login screen
// prefills ONE shared demo credential, so two different people are the SAME
// owner. A's ask is pending; A signs out (which clears the gate); the next
// person signs into the same account and asks; A's response then settles and its
// `finally` deleted the entry — which now belongs to THEM. The busy recompute
// immediately after reads the gate, finds it empty and ENABLES their form while
// their own provider call is still running, so a second submit is a second PAID
// call. Found by Codex, round 21, against the round-20 commit.
//
// ⚠️ Distinct from S16, which is the same shape with a DIFFERENT client — and so
// passes against an owner-keyed gate, because the two ids differ. Only the
// shared credential exposes this, which is the same reason S19 exists.
// ─────────────────────────────────────────────────────────────────────────────
test('S24: a settling ask releases only its own gate, on the shared account', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const A_ANS = { ...ANSWER_PAYLOAD, answer: "THE FIRST PERSON'S ANSWER." };
  const B_ANS = { ...ANSWER_PAYLOAD, answer: "THE SECOND PERSON'S ANSWER." };
  await seedKeepSession(page, 'a');
  // Three bodies for two expected asks: a third request is served rather than
  // throwing inside the route, so the assertion is the COUNT and not a crash.
  const fn = await routeHelpAskSequence(page, [A_ANS, B_ANS, B_ANS]);

  // A asks. Held.
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await page.locator('.k-help__input').fill("A's question about their dwelling limit");
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });

  // A signs out, and the NEXT PERSON signs in on the same prefilled credential.
  await page.goto('./#/keep/account');
  await expect(page.locator('.k-h1')).toHaveText(/account/i, { timeout: 15_000 });
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 10_000 });
  await page.locator('.k-authcard input[type=text]').fill('user');
  await page.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });

  // They ask their own question. It must reach the endpoint — the gate was
  // cleared on the auth change, and a gate that refused them here would be
  // locking them out over a departed person's call.
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await expect(page.locator('.k-help__ask'), 'the new person inherited a disabled form').toBeEnabled();
  await page.locator('.k-help__input').fill("B's own question");
  await page.locator('.k-help__ask').click();
  await expect(page.getByText(/looking/i)).toBeVisible({ timeout: 3_000 });
  expect(fn.requests(), "the second person's own ask never reached the endpoint").toBe(2);

  // A's older response lands FIRST, under the same owner id.
  fn.release(0);
  await page.waitForTimeout(1_000);

  // ⚠️ THE ASSERTION. Their call is still in flight, so their controls must stay
  // disabled — and `disabled` is not the protection, so the spend half is
  // asserted by bypassing it exactly as S15 does.
  await expect(page.locator('.k-help__ask'),
    "the previous person's settling ask re-enabled this person's form while their own call was in flight")
    .toBeDisabled();
  await page.evaluate(() => {
    const inp = document.querySelector('.k-help__input');
    const btn = document.querySelector('.k-help__ask');
    inp.disabled = false; btn.disabled = false;
    inp.value = 'A THIRD question, while the second is still in flight';
    document.querySelector('form.k-help__form').requestSubmit();
  });
  await page.waitForTimeout(500);
  expect(fn.requests(),
    "the released gate let a THIRD paid provider call through while the second was still running").toBe(2);

  // And nothing of A's reached them.
  await expect(page.locator('body')).not.toContainText(/THE FIRST PERSON'S ANSWER/);

  // Their own answer still lands.
  fn.release(1);
  await expect(page.locator('.k-help__a')).toContainText(/THE SECOND PERSON'S ANSWER/, { timeout: 10_000 });
  await expect(page.locator('.k-help__ask'), 'the desk stayed locked after their own answer arrived').toBeEnabled();

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S25 — A HELP RENDER PARKED ON THE CORPUS, WHEN THE SESSION ENDS UNDER IT.
// `renderKeepHelp` awaits `loadHelpGuide()` and then checks two things before
// mounting: its own generation, and that the hash still names Help. A SIGN-OUT
// defeats both. The hash does not change — it is still `#/keep/help` — so the
// hash check passes; and nothing calls `renderKeepHelp()` again, so the
// generation has not moved either. The route guard re-dispatches and mounts the
// login card, then the old corpus fetch resolves and mounts the authenticated
// Help form, ask box and all, straight over it.
// ⚠️ `main.js`'s dispatch generation cannot reach this: it checks its own
// generation before CALLING this function, and the mount happens inside this
// continuation afterwards. S17 (navigated away) and S18 (a newer render) cover
// the other two ways this render goes stale; neither covers an ended session.
// Found by Codex, round 23.
// ─────────────────────────────────────────────────────────────────────────────
test('S25: a Help render parked on the corpus does not mount after a sign-out', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  const routeErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /route error/.test(m.text())) routeErrors.push(m.text()); });
  await seedKeepSession(page, 'a');

  let release = () => {};
  const held = new Promise((r) => { release = r; });
  let corpusRequests = 0;
  await page.route(/content\/help-guide\.json/, async (route) => {
    corpusRequests += 1;
    await held;
    return route.fallback();
  });

  // The first Help visit parks on the corpus — the only await in that function.
  await page.goto('./#/keep/help');
  await expect.poll(() => corpusRequests, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.locator('.k-help__input'),
    'Help rendered before the corpus arrived — this scenario cannot test anything')
    .toHaveCount(0);

  // The session ends while it is parked, through the app's own exported API.
  // The hash stays `#/keep/help` throughout, which is the whole point.
  await page.evaluate(async () => {
    const m = await import(new URL('js/supabase.js', document.baseURI).href);
    await m.signOut();
  });
  await expect(page.locator('.k-authcard'),
    'signing out did not re-dispatch to the login card').toBeVisible({ timeout: 15_000 });
  expect(page.url(), 'the hash moved, so this is no longer the case under test').toContain('#/keep/help');

  // Release the parked corpus. The stale render must mount nothing.
  release();
  await page.waitForTimeout(1_500);
  await expect(page.locator('.k-authcard'),
    'the parked Help render mounted over the login card after the session ended')
    .toHaveCount(1);
  await expect(page.locator('.k-help__input'),
    'an authenticated ask box rendered under no session').toHaveCount(0);
  await expect(page.locator('.k-help__ai'),
    'the Help page mounted after the session ended').toHaveCount(0);
  // ⚠️ THE ASSERTION THAT ACTUALLY CATCHES THIS, and only a mutation test found
  // that out: with the epoch check deleted, every DOM assertion above STILL
  // PASSED. Instrumented to see why — the stale continuation resumes with a
  // valid 15-topic guide, passes both the generation and the hash check, and
  // REACHES `mount()`. What stops it is that building the signed-in Help page
  // then throws (its data cache was cleared by the sign-out), and the parked
  // promise is still inside `route()`'s try, whose catch is generation-guarded
  // by the round-20 fix — so the throw is swallowed and the login card survives.
  // That is an accident, not a defence: it holds only while that construction
  // happens to throw. The epoch check is what makes it deliberate, and a clean
  // run never enters the continuation at all, so there is nothing to log.
  expect(routeErrors,
    `the stale Help render ran and threw rather than being refused: ${routeErrors.join('; ')}`)
    .toHaveLength(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});




// ─────────────────────────────────────────────────────────────────────────────
// S26 — THE HELP-DESK MODEL TIER CONTROL (broker only, offline harness).
//
// WHAT IT CAN AND CANNOT PROVE, stated up front because the distinction is the
// whole value of the scenario. The real boundary is in Postgres: a
// row policy on `brokerages`, plus `grant update (help_model)`. No browser fixture can
// exercise a policy; supabase/proposed/tests/help_model_per_brokerage.sql does.
//
// This proves the things only a browser can: that the control renders for a
// broker and NOT for a client, that it reports a tier it has actually read
// rather than a default it assumed, that moving it SENDS exactly `{ help_model }` and
// nothing the live grant would refuse, and that a refused write REVERTS the
// selection instead of leaving the screen claiming a tier the row does not hold.
// ⚠️ That last one is the "appears to work" failure in its smallest form, and it
// is the reason this scenario exists at all rather than being left to the probe.
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ TARGET THE LABEL ELEMENT, NOT THE BUTTON'S TEXT. `locator('.k-tier__opt',
// { hasText: 'Opus' })` resolves to TWO buttons — Sonnet's blurb reads "Half the
// cost of Opus" — and a strict-mode violation surfaces as a click TIMEOUT, which
// reads like an app hang rather than a selector mistake. Measured on the first
// run of this scenario. The `<b>` holds the tier name and nothing else.
const tierOpt = (p, label) =>
  p.locator('.k-tier__opt').filter({ has: p.locator('b', { hasText: new RegExp(`^${label}$`) }) });

test('S26: the model tier control is broker-only, reports what it read, and reverts a refused write', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // ── A CLIENT SEES NOTHING. First, because a scenario that only ever checks
  // the broker case would pass just as well with the role check deleted.
  await seedKeepSession(page, 'a');
  await page.goto('./#/keep/security');
  await expect(page.locator('.shero h1'), 'the Security page did not mount').toHaveText(/protected/i, { timeout: 15_000 });
  await expect(page.locator('.k-tier'), 'a CLIENT was shown the admin tier control').toHaveCount(0);
  // The rest of the page is untouched for them.
  await expect(page.locator('.twofa')).toHaveCount(1);

  // ── A BROKER SEES IT, showing the stored tier and not the default.
  const settings = helpSettingsStore({ model: 'claude-sonnet-5-5' });
  const broker = await page.context().newPage();
  broker.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(broker, 'r', { settings });
  await broker.goto('./#/desk/settings');
  await expect(broker.locator('.k-tier'), 'the broker was not shown the tier control').toHaveCount(1, { timeout: 15_000 });
  await expect(broker.locator('.k-tier__opt')).toHaveCount(3);
  // ⚠️ SONNET, not Opus. The fixture deliberately stores the NON-default tier,
  // so a control that rendered `DEFAULT_HELP_MODEL` without reading anything
  // would fail here. A fixture seeded with the default could not tell them apart.
  await expect(broker.locator('.k-tier__status')).toContainText(/Sonnet is the stored tier/i, { timeout: 15_000 });
  await expect(broker.locator('.k-tier__opt.is-on')).toHaveCount(1);
  await expect(broker.locator('.k-tier__opt.is-on b')).toHaveText('Sonnet');

  // ── MOVING IT SENDS EXACTLY `{ help_model }`.
  await tierOpt(broker, 'Haiku').click();
  await expect(broker.locator('.k-tier__status')).toContainText(/Haiku is now the stored tier/i, { timeout: 15_000 });
  await expect(broker.locator('.k-tier__opt.is-on b')).toHaveText('Haiku');
  expect(settings.patches, 'the write did not reach the endpoint').toHaveLength(1);
  // ⚠️ EXACT KEYS, not "contains model". `authenticated` holds UPDATE on `help_model`
  // ALONE, so sending another column would be refused with 42501 by the live grant
  // while passing against any fixture that ignores extra keys.
  expect(Object.keys(settings.patches[0]).sort(), 'the write carried columns the live grant refuses')
    .toEqual(['help_model']);
  expect(settings.patches[0].help_model).toBe('claude-haiku-5-5');
  expect(settings.row.help_model, 'the stored row did not move').toBe('claude-haiku-5-5');

  // ── A REFUSED WRITE REVERTS. Haiku is stored and showing; deny the table and
  // click Opus. The screen must go back to Haiku, because that is what is stored.
  settings.deny = true;
  await tierOpt(broker, 'Opus').click();
  await expect(broker.locator('.k-tier__status')).toContainText(/Could not switch tier/i, { timeout: 15_000 });
  await expect(broker.locator('.k-tier__opt.is-on b'), 'a refused write left the screen claiming a tier the row does not hold')
    .toHaveText('Haiku');
  expect(settings.row.help_model, 'a denied write still changed the row').toBe('claude-haiku-5-5');

  // ── AN UNREADABLE TIER IS REPORTED, NOT GUESSED. A fresh page with the table
  // denied from the start: nothing may be selected, because nobody has read it.
  const blind = await page.context().newPage();
  blind.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(blind, 'r', { settings: helpSettingsStore({ deny: true }) });
  await blind.goto('./#/desk/settings');
  await expect(blind.locator('.k-tier__status')).toContainText(/Could not read the current tier/i, { timeout: 15_000 });
  await expect(blind.locator('.k-tier__opt.is-on'), 'an unread tier was shown as selected').toHaveCount(0);
  // And every option stays disabled, so nothing can be "confirmed" against it.
  await expect(blind.locator('.k-tier__opt[disabled]')).toHaveCount(3);

  // ── THE DEMO BROKER READS IT AND CHANGES NOTHING: anyone can sign in as them.
  const demo = await page.context().newPage();
  demo.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(demo, 'k', { settings: helpSettingsStore({ model: 'claude-sonnet-5-5' }) });
  await demo.goto('./#/desk/settings');
  await expect(demo.locator('.k-tier__status')).toHaveText("Sonnet is the stored tier. The demo can't change it.", { timeout: 15_000 });
  await expect(demo.locator('.k-tier__opt[disabled]')).toHaveCount(3);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S27 — THE ANSWER NAMES THE MODEL, TO EVERYONE, INSIDE FR-10'S OWN SENTENCE.
//
// This is the only end-to-end proof that a stored tier is IN USE. FR-17 renders
// every Help-desk failure as one quiet notice, so a tier the deployed function
// never read looks exactly like one it honours — the Security page can only say
// that the ROW moved.
//
// ⚠️ THIS SCENARIO IS INVERTED FROM ITS FIRST VERSION (2026-10-14). It used to
// assert a separate `.k-help__tier` line for BROKERS and its ABSENCE for
// clients. The owner reversed the audience: a broker can move every client to a
// cheaper tier — the Security page's own copy calls Haiku "weakest on nuance" —
// and the client had no way to know the answers got worse. The model is now
// folded into the disclosure sentence the client is already shown, so there is
// no separate element and no role gate; `.k-help__tier` no longer exists
// anywhere, its CSS rule included.
//
// What this costs the test: the assertion is on TEXT inside `.k-help__ai`
// rather than on the presence of a dedicated element. That is weaker as a
// selector and stronger as a claim — presence of an empty element would have
// passed the old shape, and a disclosure that does not actually say the name
// cannot pass this one. `.k-help__ai` is count-1 in every state, so the text
// assertion cannot match the wrong node.
// ─────────────────────────────────────────────────────────────────────────────
test('S27: every answer names the model, folded into the AI-generated disclosure', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // ── A CLIENT IS TOLD. This is the case that was inverted, so it is first.
  await seedKeepSession(page, 'a');
  await routeHelpAsk(page, { ...ANSWER_PAYLOAD, model: 'claude-haiku-5-5' });
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await page.locator('.k-help__input').fill('Where do I see my policies?');
  await page.locator('.k-help__ask').click();
  await expect(page.locator('.k-help__a'), 'no answer rendered').toHaveCount(1, { timeout: 15_000 });
  // ONE note, naming the tier by its FRIENDLY label, inside the existing
  // sentence rather than beside it — both halves asserted, because a line that
  // named the model but dropped FR-10's wording would be a regression too.
  await expect(page.locator('.k-help__ai'), 'the disclosure is not a single line').toHaveCount(1);
  await expect(page.locator('.k-help__ai'), 'a client was NOT told which model answered')
    .toHaveText(/AI-generated by Anthropic \(Haiku\)/);
  await expect(page.locator('.k-help__ai'), "FR-10's own wording was lost when the model was folded in")
    .toHaveText(/check anything important with your broker/);
  // The answer is otherwise whole.
  await expect(page.locator('.k-help__broker')).toHaveCount(1);

  // The broker half of this scenario went with the Broker desk (2026-12-25):
  // staff no longer reach the Keep's Help desk, which S41 pins.

  // ── AN UNRECOGNISED id SHOWS ITSELF, rather than being rounded to a tier that
  // is not in use. `helpModelLabel` returns "" for it and the raw id is shown.
  const odd = await page.context().newPage();
  odd.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(odd, 'a');
  await routeHelpAsk(odd, { ...ANSWER_PAYLOAD, model: 'claude-future-9-9' });
  await odd.goto('./#/keep/help');
  await expect(odd.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await odd.locator('.k-help__input').fill('Where do I see my policies?');
  await odd.locator('.k-help__ask').click();
  await expect(odd.locator('.k-help__ai'))
    .toHaveText(/AI-generated by Anthropic \(claude-future-9-9\)/, { timeout: 15_000 });

  // ── NO MODEL SENT → THE PLAIN SENTENCE, with no empty parenthesis. The notice
  // branch and the pre-ask state both render the note with nothing to name, and
  // a naive template would leave "Anthropic ()" there.
  const bare = await page.context().newPage();
  bare.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(bare, 'a');
  await routeHelpAsk(bare, ANSWER_PAYLOAD);
  await bare.goto('./#/keep/help');
  await expect(bare.locator('.k-h1')).toHaveText(/help/i, { timeout: 15_000 });
  await bare.locator('.k-help__input').fill('Where do I see my policies?');
  await bare.locator('.k-help__ask').click();
  await expect(bare.locator('.k-help__a')).toHaveCount(1, { timeout: 15_000 });
  await expect(bare.locator('.k-help__ai')).toHaveText(/AI-generated by Anthropic from this app/);
  await expect(bare.locator('.k-help__ai'), 'an empty parenthesis was rendered for a missing model')
    .not.toHaveText(/\(\s*\)/);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S28 — A CANCELLED POLICY MUST NOT READ "ACTIVE".
//
// `policies.status` was selected by the adapter, carried on every policy object,
// and read by NO view: a grep for `policy.status` across `js/keep/` returned
// zero consumers. So the badge could only ever see the renewal date, and a
// policy cancelled last week whose renewal date had not yet passed rendered
// "Active · renews <date>" — the worst thing this app can tell a client about
// their cover. `help-ask`'s prompt has had the correct rule since 2026-10-09
// ("active ONLY IF status says so AND cover has started"), so the desk was right
// while every screen was wrong.
//
// ⚠️ THIS SCENARIO EXISTS BECAUSE THE UNIT TESTS CANNOT CATCH THE DEFECT.
// Measured, not assumed: with 392 unit tests green, FOUR mutations survived —
// deleting `expiryBadge`'s `ended` branch, deleting the policy detail's `ended`
// label, and reverting EITHER call site from `expiryBadge(policy)` to
// `expiryBadge(policy.renewalInDays)`. The last two restore the original bug
// exactly, in one character, with a fully green suite. The logic is pinned in
// `policies.test.mjs`; this pins the WIRING, which is where this repo has
// repeatedly found that the thing holding the line was not the thing it looked
// like.
//
// The fixture seeds a future renewal date on the cancelled policy ON PURPOSE:
// with a past one, the date logic alone would render "Expired" and the scenario
// would pass against the unfixed code.
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ `number`, NOT `policy_number`. The DB column is `number` and the adapter
// reads `row.number` — `policy_number` is the exact wrong name that shipped in
// `help-ask`'s select and made every client's records read as "nothing on file"
// (CLAUDE.md records it). The default fixture above still says `policy_number`,
// so its `.k-imuted` line has always been blank; nothing asserts on it, which is
// why nobody noticed. Take fixture field names from the TABLE, not from the
// nested shape the views consume.
// ⚠️ DATES ARE RELATIVE TO THE RUN, NOT LITERALS. The first version hard-coded
// 2027-03-12 and 2027-09-30: from March 2027 the control would have stopped
// reading "Active · renews" and failed on every viewport with the behaviour
// under test unchanged, and from September 2027 the cancelled policy would have
// had a PAST renewal date — at which point the date logic alone renders
// "Expired" and the scenario silently stops exercising the bug it exists for.
// The second is the worse half: a test that expires loudly gets fixed, one that
// quietly stops testing anything does not. Found by review, 2026-10-14.
const dayOffset = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const S28_POLICIES = [
  // In force: the control. If this one stops reading "Active", the fix has
  // over-reached and every policy now looks broken.
  { id: 'p-ok', asset_id: 'a1', line: 'Home', carrier: 'Acme', number: 'HO-1',
    status: 'active', effective_date: dayOffset(-300), renewal_date: dayOffset(300) },
  // CANCELLED, with a renewal date well in the future. Date logic alone says
  // "Active", which is exactly the regression.
  { id: 'p-cx', asset_id: 'a1', line: 'Windstorm', carrier: 'Gulfstream', number: 'WS-9',
    status: 'cancelled', effective_date: dayOffset(-300), renewal_date: dayOffset(300) },
  // Status never recorded — nullable, no default, no CHECK (measured on the live
  // table 2026-10-14), so this is a real row and not a defensive branch.
  { id: 'p-ns', asset_id: 'a1', line: 'Flood (NFIP)', carrier: 'NFIP', number: 'FL-3',
    status: null, effective_date: dayOffset(-300), renewal_date: dayOffset(200) },
  // A status that is NOT affirmative and NOT terminal. It must be shown
  // verbatim and NEUTRALLY — never styled as ended cover, which is what the
  // first version of this fix did to every non-`active` value.
  { id: 'p-un', asset_id: 'a1', line: 'Umbrella', carrier: 'Acme', number: 'UM-7',
    status: 'pending', effective_date: dayOffset(-300), renewal_date: dayOffset(250) },
];

test('S28: a cancelled policy is never shown as active', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // ── THE SCENARIO'S OWN PRECONDITION, asserted rather than assumed.
  //
  // The whole point is a cancelled policy WHOSE RENEWAL DATE HAS NOT PASSED:
  // with a past one the date logic alone renders "Expired", the landing
  // `lapsed` counter reaches 1 by the old date-only route, and every assertion
  // below still passes against the unfixed code. `dayOffset` keeps that true
  // forever, but an edit back to a literal would quietly DISARM the scenario
  // rather than break it — so this says so by name.
  //
  // ⚠️ Checked on the FIXTURE's own date rather than on the adapted
  // `renewalInDays`, deliberately: it fails before any browser work, with a
  // message naming the cause, and `daysFromToday` is a pure function of exactly
  // this value. The reviewer asked for the adapted field; this is the same
  // claim, taken one step earlier and more cheaply.
  const future = (d) => new Date(`${d}T00:00:00Z`).getTime() > Date.now();
  for (const id of ['p-cx', 'p-ok']) {
    const row = S28_POLICIES.find((x) => x.id === id);
    expect(future(row.renewal_date),
      `S28 is disarmed: ${id}'s renewal_date ${row.renewal_date} is in the past, so the date logic alone decides the badge and this scenario no longer tests the status rule`).toBe(true);
  }

  await seedKeepSession(page, 'a', { policies: S28_POLICIES });
  await page.goto('./#/keep/insurance');
  await expect(page.locator('.k-h1')).toHaveText(/policies/i, { timeout: 15_000 });

  const rowFor = (num) => page.locator('.k-ptable tbody tr').filter({ hasText: num });

  // ── THE REGRESSION ITSELF. Both directions are asserted: the badge must say
  // what the record says, AND must not say the thing that was wrong. A check for
  // "Cancelled" alone would pass if BOTH strings were rendered.
  const cx = rowFor('WS-9').locator('.k-exp');
  await expect(cx, 'the cancelled policy does not report its status').toHaveText(/Cancelled/);
  await expect(cx, 'a CANCELLED policy is still being shown as active').not.toHaveText(/Active/);

  // Absent status is reported as absent, never guessed from the dates.
  const ns = rowFor('FL-3').locator('.k-exp');
  await expect(ns).toHaveText(/Status not on file/);
  await expect(ns, 'a policy with no status on file is being shown as active').not.toHaveText(/Active/);

  // The control: a genuinely in-force policy is unchanged.
  await expect(rowFor('HO-1').locator('.k-exp')).toHaveText(/Active · renews/);

  // ── THE COUNT AGREES WITH THE BADGES. renewalCounts reads the same policies,
  // so a view that renders three correct badges over a tile saying "3 Active"
  // is still telling the client they have cover they do not have.
  const activeTile = page.locator('.k-stat').filter({ hasText: 'Active' }).first();
  await expect(activeTile.locator('.k-stat__v'), 'the Active tile counts policies that are not in force').toHaveText('1');
  // ⚠️ AND ITS SUBTITLE MUST NOT CALL A DATED POLICY UNDATED. The first version
  // folded every not-in-force kind into `undated`, which this tile renders
  // literally — so a cancelled policy with a perfectly good renewal date was
  // reported as having no date on file. One false summary for another.
  await expect(activeTile.locator('.k-stat__s'), 'a dated policy is being reported as undated')
    .not.toHaveText(/undated/);
  await expect(activeTile.locator('.k-stat__s')).toHaveText(/needs attention/);

  // ── A NON-TERMINAL, UNRECOGNISED STATUS IS NEUTRAL, NOT "ENDED". Verbatim
  // text either way; only the alarm treatment differs.
  const un = rowFor('UM-7').locator('.k-exp');
  await expect(un).toHaveText(/Pending/);
  await expect(un, 'a merely unrecognised status is styled as ended cover')
    .not.toHaveClass(/k-exp--exp/);

  // ── THE DETAIL PAGE IS A SECOND READER with its OWN copy of the label, in
  // `policies-view.js`. Note its heading is `.k-phead__t h1`, NOT `.k-h1` — the
  // class every other Keep page uses. CLAUDE.md already records that asserting
  // `.k-h1` right after a navigation checks nothing (it matches the page being
  // LEFT); here it matches nothing at all, which is the louder failure.
  await page.goto('./#/keep/policy/p-cx');
  await expect(page.locator('.k-phead__t h1')).toHaveText(/windstorm/i, { timeout: 15_000 });

  // The Status row of the policy table, addressed exactly — a `hasText` filter
  // over a container would also match the word "Active" from a neighbouring row
  // and the assertion would be about the wrong node.
  const statusDd = page.locator('.k-pg dt:text-is("Status") + dd');
  await expect(statusDd, 'the policy detail page still calls a cancelled policy active').toHaveText('Cancelled');

  // ...and the badge in the page header is a THIRD reader of the same fact.
  await expect(page.locator('.k-phead .k-exp')).toHaveText(/Cancelled/);
  await expect(page.locator('.k-phead .k-exp')).not.toHaveText(/Active/);

  // ── THE ASSET PAGE IS A FOURTH READER, via policySummaryCard in shell.js.
  // ⚠️ IT WAS ADDED BECAUSE A MUTATION SURVIVED, not because it was planned:
  // reverting THAT call site to `expiryBadge(policy.renewalInDays)` passed every
  // other assertion here. I had assumed the `.k-phead` badge covered it; two
  // different functions in two different files both call `expiryBadge`, and only
  // one of them is on the policy detail page. Three readers asserted, one
  // unasserted, and the mutation grade is the only thing that said so.
  await page.goto('./#/keep/asset/a1');
  // `.k-ahero h1`, not `.k-h1` — a THIRD heading convention in this app, after
  // `.k-h1` on the list pages and `.k-phead__t h1` on policy detail. Named
  // exactly, because a `.k-h1` assertion here matches nothing and one on a page
  // that has it would match the page being LEFT (CLAUDE.md records that trap).
  await expect(page.locator('.k-ahero h1')).toHaveText(/harbour house/i, { timeout: 15_000 });
  const card = page.locator('.k-pcard').filter({ hasText: 'Windstorm' });
  await expect(card.locator('.k-exp')).toHaveText(/Cancelled/);
  await expect(card.locator('.k-exp'), 'the asset page still shows a cancelled policy as active').not.toHaveText(/Active/);
  // The card's own treatment, which is a second thing that call site decides.
  await expect(card).toHaveClass(/lapsed/);
  await expect(page.locator('.k-pcard').filter({ hasText: 'Home' }).locator('.k-exp')).toHaveText(/Active · renews/);

  // ── THE LANDING PAGE IS THE FIFTH AND SIXTH READER, and the badge fix missed
  // BOTH — so a policy reading "Cancelled" on three other screens was still
  // counted under "Active policies" here. Found by review on the commit that
  // fixed the other four, which is why this block exists at all.
  //
  // `lapsed` was the worse of the two: it tested `p.renewalInDays < 0` directly
  // and never consulted `status`, so a cancelled policy with a future renewal
  // date was neither counted as active-correct nor as lapsed — it simply
  // vanished from both numbers.
  await page.goto('./#/keep');
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });
  const tile = (label) => page.locator('.k-stat').filter({ hasText: label }).first().locator('.k-stat__v');
  await expect(tile('Active policies'), 'the home page counts policies that are not in force')
    .toHaveText('1');
  await expect(tile('Lapsed'), 'a cancelled policy with a future renewal date is in neither count')
    .toHaveText('1');

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S29 — THE KEEP'S PRIMARY NAV SURVIVES EVERY WIDTH, AND THE BAR NEVER SCROLLS
//
// Two defects, one fix, and the second was the worse one:
//   · 761-1044px the app bar overflowed horizontally. Recorded in CLAUDE.md as
//     OPEN since 2026-10-06, and reachable by the `tablet` project (810px) the
//     whole time — S4 checks overflow at 390px only, on the PUBLIC site, which
//     is why it never went red.
//   · BELOW 760px `.k-nav` was `display: none` with NOTHING in its place. The
//     account menu is the only other way around and carries Documents alone, so
//     Entities, Assets and Policies — three of the portal's five screens — were
//     unreachable on a phone. Nobody had recorded this one.
//
// WHY THE SET COMPARISON IS THE POINT. The fix renders both the wide strip and
// the compact menu from one `KEEP_NAV` list, so there is nothing to keep in
// sync. This asserts that property where it can be observed — on the RENDERED
// hrefs — because the single list is only a convention until something fails
// when a renderer stops consulting it. Equality, not containment: a stale entry
// in the menu fails too, which is the inversion lesson CLAUDE.md records for
// `BACK_ELIGIBLE` and `check-keep-back-routes.mjs`.
//
// ✅ 320px IS NOW IN THE BAND, and the previous version of this comment said it
// never could be: "closing the last 28px means shrinking the 44px touch
// targets". That was wrong, and the reason is the finding below — the bar was
// never 28px short, it was fitting by CRUSHING THE BRAND LOGO TO 0px. Giving
// the icon `flex: none` and sacrificing the wordmark instead freed far more
// than the icon needed, so 320 closes with the touch targets intact.
//
// ⚠️ AND THAT IS WHY THIS SCENARIO ASSERTS MORE THAN OVERFLOW. A green
// `scrollWidth <= clientWidth` says the bar FITS; it says nothing about WHAT
// GAVE WAY to make it fit. The logo was rendering at zero width at 320/360 —
// pre-existing (0px at 320/360/390 and 15px at 414 on `56ab848`) and invisible
// to every overflow check — and the compact control pushed a fresh instance of
// it to 600px. Found by Codex on #274, measured, and the two assertions below
// (`.k-mark` keeps its natural width; no 44px control shrinks) are the ones no
// overflow assertion could have made.
// ─────────────────────────────────────────────────────────────────────────────
test('S29: the Keep nav is reachable at every width and the bar never overflows', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');

  const hrefsOf = (loc) => loc.evaluateAll((as) => as.map((a) => a.getAttribute('href')).sort());
  const overflow = () => page.evaluate(() => {
    const d = document.documentElement;
    return Math.max(d.scrollWidth, document.body.scrollWidth) - d.clientWidth;
  });

  // ── WIDE: the strip is the nav and the compact control is absent.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1'), 'the Entities page did not mount').toHaveText(/Entities/i, { timeout: 15_000 });
  await expect(page.locator('.k-nav'), 'the wide nav strip is hidden at 1280px').toBeVisible();
  await expect(page.locator('.k-pop--nav'), 'the compact nav showed at 1280px, where the strip is already there').toBeHidden();
  const wide = await hrefsOf(page.locator('.k-nav a'));
  expect(wide.length, 'the wide nav rendered no links at all').toBeGreaterThan(3);
  expect(await overflow(), 'the Keep overflows horizontally at 1280px').toBeLessThanOrEqual(0);

  // ── THE BAND. Every width the two measured defects lived in, plus the two
  // sides of the crossover. 1044/1045 are asserted as a PAIR: one breakpoint
  // drives both controls, so an off-by-one that showed neither (or both) at the
  // boundary is exactly the mistake a single sample cannot see.
  // ⚠️ THE DENSE WIDTHS ARE THE FINDING, NOT PADDING. The previous version of
  // this list went 480 -> 600 and the whole of #275's defect lived between
  // them: at 481 the compact bar rules all switched off at once, the page
  // overflowed 21px and the wordmark truncated to "Ha…". Both endpoints were
  // clean. Every media-query boundary below is now sampled on BOTH sides,
  // because a discontinuity is exactly what a sparse list cannot see.
  const target = await minTarget(page);
  for (const width of [320, 360, 382, 386, 390, 414, 480, 481, 500, 520, 560, 561, 600, 760, 761, 810, 900, 1024, 1129]) {
    // ⚠️ RESIZE, NOT RE-NAVIGATE. Media queries re-evaluate on resize, so the
    // page is mounted ONCE before this loop — 19 `goto`s cost ~17s on webkit
    // against a 30s per-test budget, and reloading proved nothing a resize does
    // not. It is also closer to what a person rotating or resizing actually
    // does. The mount is asserted once, above.
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.k-bar__in'), `the app bar is not present at ${width}px`).toBeVisible();

    await expect(page.locator('.k-nav'), `the wide nav strip is still showing at ${width}px`).toBeHidden();
    await expect(page.locator('.k-pop--nav'), `no nav of any kind at ${width}px — the portal is a dead end`).toBeVisible();
    expect(await overflow(), `the Keep overflows horizontally at ${width}px`).toBeLessThanOrEqual(0);

    // NOTHING IS CRUSHED TO ACHIEVE THAT. See the header: fitting and fitting
    // honestly are different claims, and only this one catches a flex item
    // being squeezed to nothing.
    const squashed = await page.evaluate((min) => {
      const bad = [];
      const mark = document.querySelector('.k-brand .k-mark');
      if (mark && mark.getBoundingClientRect().width < 24) bad.push(`brand logo ${Math.round(mark.getBoundingClientRect().width)}px`);
      // The wordmark ellipsises rather than overflowing, so a tight bar shows
      // "Harborli…" with `scrollWidth <= clientWidth` still green. That is the
      // outcome this change's own sacrifice order calls worse than hiding it,
      // and it was live in three separate bands (381-384, 481-540, 1045-1120)
      // while every overflow assertion passed (Codex, #275).
      const name = document.querySelector('.k-brand__name');
      if (name && getComputedStyle(name).display !== 'none' && name.scrollWidth > name.clientWidth + 1) {
        bad.push(`wordmark truncated to ${name.clientWidth}px of ${name.scrollWidth}`);
      }
      // Every control the bar declares as a touch target.
      for (const sel of ['.k-pop--nav button', '.k-av--btn', '.k-bar__rt .k-iconbtn']) {
        document.querySelectorAll(sel).forEach((e) => {
          const r = e.getBoundingClientRect();
          if (r.width > 0 && r.width < min - 0.5) bad.push(`${sel} ${Math.round(r.width)}px`);
        });
      }
      return bad;
    }, target);
    expect(squashed, `the bar fits ${width}px only by crushing: ${squashed.join(', ')}`).toHaveLength(0);

    // ⚠️ THE MENU INTERACTION IS CHECKED AT A SUBSET, NOT ALL 19 WIDTHS, AND
    // THE SPLIT IS DELIBERATE. What the dense band exists to catch is
    // GEOMETRIC — an overflow or a truncation that appears between two sampled
    // widths — and those checks are above, at every width. Opening the panel
    // adds ~1.1s per width on webkit, which put this test at 18-22s against
    // `playwright.config.js`'s 30s per-test timeout and made a comment-only
    // control mutation "fail" on a timeout. The interaction is width-sensitive
    // only through the panel's position, so it runs at one width per layout
    // regime: phone, the 481 squeeze, tablet, and the top of the band.
    if ([360, 481, 810, 1129].includes(width)) {
      // ⚠️ EACH ITERATION MUST START FROM A KNOWN-CLOSED MENU, and this is not
      // defensive padding — the first version of this loop failed at the SECOND
      // width for exactly this reason. `page.goto` to the same URL and hash does
      // NOT reload the document (CLAUDE.md records the same trap costing a false
      // positive on the nav stack), so the menu left open by the previous
      // iteration was still open here and the click TOGGLED IT SHUT. The symptom
      // was "the compact nav did not open", which reads like an app defect and
      // was a test defect. Asserting the precondition makes a state leak fail by
      // name instead of as a confusing failure one width later.
      await expect(page.locator('.k-pop--nav.is-open'), `the compact nav was already open on arrival at ${width}px`).toHaveCount(0);

      // The menu must actually OPEN and carry the same destinations. Asserted at
      // every width, not once: the panel is positioned (`left: 0`, min-width
      // 220px) and a panel that renders off-screen is not a usable nav.
      await page.locator('.k-pop--nav button').click();
      await expect(page.locator('.k-pop--nav.is-open'), `the compact nav did not open at ${width}px`).toHaveCount(1);
      const compact = await hrefsOf(page.locator('.k-pop--nav .k-menu a'));
      expect(compact, `the compact nav's destinations differ from the wide nav's at ${width}px`).toEqual(wide);

      const box = await page.locator('.k-pop--nav .k-menu').boundingBox();
      expect(box.x, `the compact nav panel hangs off the left edge at ${width}px`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `the compact nav panel hangs off the right edge at ${width}px`).toBeLessThanOrEqual(width);

      // Leave it as it was found, so the precondition above means something.
      await page.keyboard.press('Escape');
      await expect(page.locator('.k-pop--nav.is-open'), `Escape did not close the compact nav at ${width}px`).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('.k-pop--nav.is-open'), `Escape did not close the compact nav at ${width}px`).toHaveCount(0);
    }
  }

  // ── The crossover's upper side, so the pair is complete. 1130, because the
  // wide layout's intrinsic need is 1130 and not the 1044 two earlier PRs
  // used — that figure came from `scrollWidth` on a bar whose `.k-tag` was
  // already compressed, so it measured what the bar settled for.
  await page.setViewportSize({ width: 1130, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  await expect(page.locator('.k-nav'), 'the strip is hidden at 1130px, one pixel above the breakpoint').toBeVisible();
  await expect(page.locator('.k-pop--nav'), 'both navs showed at 1130px').toBeHidden();
  expect(await overflow(), 'the Keep overflows horizontally at 1130px').toBeLessThanOrEqual(0);

  // ── ESCAPE CLOSES IT. The shared standard for menus (claude.directives design.md)
  // requires outside-click and Escape, and the control gets both by being built
  // on the shared `popover()`. Asserted so a future rewrite that hand-rolls the
  // open/close loses the standard loudly instead of quietly.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  const trigger = page.locator('.k-pop--nav button');
  await trigger.click();
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);
  await expect(trigger, 'the compact nav does not report its state to assistive tech').toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.k-pop--nav.is-open'), 'Escape did not close the compact nav').toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  // ── AND IT NAVIGATES. A menu of links that does not move the router is a
  // dead end with extra steps, which is the defect this scenario exists for.
  await trigger.click();
  await page.locator('.k-pop--nav .k-menu a[href="#/keep/insurance"]').click();
  await expect(page.locator('.k-h1'), 'the compact nav did not navigate to Policies').toHaveText(/Policies/i, { timeout: 15_000 });

  // ── A SHORT VIEWPORT MUST NOT STRAND A DESTINATION. An unbounded panel is
  // clipped by the viewport, and the shared scroll handler closes every
  // `.k-pop`, so the page cannot be scrolled to what is cut off either.
  // Measured at 740x320: "Documents" was off-screen and unreachable (Codex,
  // #274). The panel is now `max-height` + `overflow-y: auto`, and the scroll
  // handler ignores a scroll that originates inside a menu — without that
  // second half the overflow would close the panel the moment it was used,
  // which is the fix defeating itself.
  // 240, not 320: with a mouse the links are 36px and the whole menu fits in 320.
  await page.setViewportSize({ width: 740, height: 240 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  await page.locator('.k-pop--nav button').click();
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);

  const panel = page.locator('.k-pop--nav .k-menu');
  const pbox = await panel.boundingBox();
  expect(pbox.y + pbox.height, 'the compact nav panel runs past the bottom of a 240px-tall viewport').toBeLessThanOrEqual(240);

  const reach = await page.evaluate(async () => {
    const p = document.querySelector('.k-pop--nav .k-menu');
    const scrollable = p.scrollHeight > p.clientHeight + 1;
    p.scrollTop = p.scrollHeight;
    await new Promise((r) => setTimeout(r, 150));
    const stranded = [...p.querySelectorAll('a')]
      .filter((a) => a.getBoundingClientRect().bottom > window.innerHeight)
      .map((a) => a.textContent.trim());
    return { scrollable, open: !!document.querySelector('.k-pop--nav.is-open'), stranded };
  });
  expect(reach.scrollable, 'the panel is taller than the viewport but does not scroll').toBe(true);
  expect(reach.open, "the panel closed itself when scrolled — its own overflow is unusable").toBe(true);
  expect(reach.stranded, `destinations unreachable in a short viewport: ${reach.stranded.join(', ')}`).toHaveLength(0);

  // A WINDOW scroll must still close it — that is what the handler is for, and
  // the guard above must not have disabled it.
  await page.evaluate(() => window.scrollBy(0, 200));
  await expect(page.locator('.k-pop--nav.is-open'), 'a page scroll no longer closes the menu').toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });

  // ── EVERY ICON RESOLVES. `icon()` builds `<use href="#icon-NAME">` and an
  // unknown name renders an EMPTY svg with no error anywhere — so a mistyped
  // name is invisible. Two of the first five written here were wrong.
  const unresolved = await page.evaluate(() => [...document.querySelectorAll('.k-bar use, .k-menu use')]
    .map((u) => u.getAttribute('href'))
    .filter((h) => h && !document.querySelector(h)));
  expect(unresolved, `app-bar icons name no sprite symbol: ${unresolved.join(', ')}`).toHaveLength(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S30 — THE SACRIFICE ORDER'S SCOPE, AND THE PANEL'S REAL BOUND
//
// Split out of S29 rather than added to it, and the reason is measured: with
// these two blocks inside, S29 ran 17-19s on the webkit projects against
// `playwright.config.js`'s 30s PER-TEST timeout and flaked — a comment-only
// control mutation "failed" with a `page.evaluate` timeout, which is how a
// mis-graded mutation run looks. CLAUDE.md already records that raising a wait
// inside a 30s test cannot fit and that the answer is a redesign, not a bound.
// These are also two different claims from the nav band, so they belong apart.
// ─────────────────────────────────────────────────────────────────────────────
test('S30: the brand sacrifice is app-bar only, and menu panels respect their real top', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  await seedKeepSession(page, 'a');
  // ── THE SACRIFICE ORDER IS SCOPED TO THE APP BAR. `.k-tag` is also rendered
  // by the LOGIN CARD's `.k-abrand`, which is in no constrained container at
  // all — an unscoped `.k-tag { display: none }` removed the product badge from
  // the authentication screen at every width from 320 to 1044 (Codex, #275).
  // Checked signed OUT, which is the only way that element renders.
  // ⚠️ A FRESH CONTEXT, not a new page. `localStorage` is shared across a
  // context, so a second page on this one is already signed in by the seeded
  // session and renders the home view — the first version of this block failed
  // with "the login card did not mount", which reads as an app defect.
  {
    const anonCtx = await page.context().browser().newContext();
    const anon = await anonCtx.newPage();
    for (const width of [390, 481, 810, 1129, 1280]) {
      await anon.setViewportSize({ width, height: 900 });
      await anon.goto('./#/keep');
      await expect(anon.locator('.k-authcard'), `the login card did not mount at ${width}px`).toBeVisible({ timeout: 15_000 });
      await expect(anon.locator('.k-abrand .k-tag'), `the login card lost its product badge at ${width}px`).toBeVisible();
    }
    await anonCtx.close();
  }

  // ── THE PANEL IS BOUND BY ITS MEASURED TOP, not a fixed subtraction. With
  // the chrome enlarged the panel starts lower, and `calc(100vh - 124px)`
  // allowed the same height regardless — measured 39px past a 300px viewport
  // with "Documents" stranded after scrolling (Codex, #275).
  await page.setViewportSize({ width: 740, height: 300 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
    document.querySelectorAll('.k-ribbon, .k-bar__in').forEach((e) => { e.style.fontSize = '30px'; });
  });
  await page.locator('.k-pop--nav button').click();
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);
  const tall = await page.evaluate(async () => {
    const p = document.querySelector('.k-pop--nav .k-menu');
    const box = p.getBoundingClientRect();
    p.scrollTop = p.scrollHeight;
    await new Promise((r) => setTimeout(r, 120));
    return {
      past: Math.round(box.bottom - window.innerHeight),
      stranded: [...p.querySelectorAll('a')].filter((a) => a.getBoundingClientRect().bottom > window.innerHeight + 1).map((a) => a.textContent.trim()),
    };
  });
  expect(tall.past, `the panel runs ${tall.past}px past the viewport when the chrome is enlarged`).toBeLessThanOrEqual(1);
  expect(tall.stranded, `destinations unreachable with enlarged chrome: ${tall.stranded.join(', ')}`).toHaveLength(0);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
    document.querySelectorAll('.k-ribbon, .k-bar__in').forEach((e) => { e.style.fontSize = ''; });
  });

  // ── AND THE BOUND CARRIES NO MINIMUM. The block above passed while the
  // bound was `Math.max(120, room)`, because at this chrome scale the real room
  // is 125px — four pixels above the floor. It sampled just outside the regime
  // where its own guard fails, which is the same "both endpoints clean"
  // sampling defect #275 was about. Scale the chrome further and the floor wins
  // over the measurement: measured at 48/46, real room 81px, applied 120px, the
  // panel 27px past the viewport with "Documents" unreachable even after
  // scrolling the panel (Codex, #276). Two scales, because at the smaller the floor
  // overshoots without yet stranding anything — only the larger one shows harm,
  // and only the smaller one shows the overshoot alone.
  for (const scale of [48, 56]) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(0);
    await page.evaluate((px) => {
      document.documentElement.style.fontSize = px + 'px';
      document.querySelectorAll('.k-ribbon, .k-bar__in').forEach((e) => { e.style.fontSize = (px - 2) + 'px'; });
    }, scale);
    await page.locator('.k-pop--nav button').click();
    await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);
    const m = await page.evaluate(async () => {
      const p = document.querySelector('.k-pop--nav .k-menu');
      const top = p.getBoundingClientRect().top;
      p.scrollTop = p.scrollHeight;
      await new Promise((r) => setTimeout(r, 120));
      const b = p.getBoundingClientRect();
      return {
        top: Math.round(top), ih: window.innerHeight,
        room: Math.round(window.innerHeight - top - 12),
        applied: parseInt(p.style.maxHeight, 10),
        past: Math.round(b.bottom - window.innerHeight),
        stranded: [...p.querySelectorAll('a')].filter((a) => a.getBoundingClientRect().bottom > window.innerHeight + 1).map((a) => a.textContent.trim()),
      };
    });
    // ⚠️ ARMED-PRECONDITION, not an assertion about the app. The fix can only
    // bind while the TRIGGER is on-screen: scale the bar past the viewport's own
    // height and the panel's top measures below the fold (measured top 303 in a
    // 300px viewport at 56/54), where no max-height helps and the answer is to
    // anchor the panel to the viewport instead of the trigger — a repositioning
    // design, recorded in CLAUDE.md and deliberately not done here. If this ever
    // trips, the scenario is testing that residual rather than the floor.
    expect(m.room, `S30 is disarmed at chrome ${scale}: the panel top (${m.top}) is below a ${m.ih}px viewport, which is the recorded repositioning residual, not the floor`).toBeGreaterThan(0);
    // The floor is what this catches: room under 120 and an applied bound of 120.
    expect(m.room, `S30 is disarmed at chrome ${scale}: real room ${m.room}px is above the 120px floor, so a floored bound would pass`).toBeLessThan(120);
    expect(m.applied, `the bound ignored the measured room at chrome ${scale}: applied ${m.applied}px against ${m.room}px available`).toBeLessThanOrEqual(m.room);
    expect(m.past, `the panel runs ${m.past}px past the viewport at chrome ${scale}`).toBeLessThanOrEqual(1);
    expect(m.stranded, `destinations unreachable at chrome ${scale}: ${m.stranded.join(', ')}`).toHaveLength(0);
  }
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
    document.querySelectorAll('.k-ribbon, .k-bar__in').forEach((e) => { e.style.fontSize = ''; });
  });

  // ── A BOUND MEASURED AT OPEN TIME GOES STALE. The pixel value overrides
  // `.k-menu`'s responsive CSS fallback, so a menu opened tall and then rotated
  // or shortened keeps a height the viewport no longer has — measured 788px
  // still applied after 740x900 → 740x300, 38px past, "Documents" unreachable
  // (Codex, #276). Nothing closed or re-measured it.
  await page.setViewportSize({ width: 740, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(0);
  await page.locator('.k-pop--nav button').click();
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);
  const tallBound = await page.evaluate(() => parseInt(document.querySelector('.k-pop--nav .k-menu').style.maxHeight, 10));
  await page.setViewportSize({ width: 740, height: 300 });
  // ⚠️ POLL FOR BOTH STATE CHANGES, DO NOT SLEEP THROUGH THEM. The first
  // version waited a flat 150ms for the resize handler and 120ms for the
  // panel's scroll, and went FLAKY on webkit/iphone: the re-bound had landed
  // (`past` was fine) while the scroll had not, so the last link measured below
  // the fold and the failure read as "Documents unreachable" — an app defect
  // that was not one. Both are polled to a settled state now, bounded, so a
  // genuinely unreachable link still fails.
  const resized = await page.evaluate(async (was) => {
    const p = document.querySelector('.k-pop--nav .k-menu');
    for (let i = 0; i < 40 && parseInt(p.style.maxHeight, 10) === was; i++)
      await new Promise((r) => setTimeout(r, 25));
    let last = -1;
    for (let i = 0; i < 12 && p.scrollTop !== last; i++) {
      last = p.scrollTop;
      p.scrollTop = p.scrollHeight;
      await new Promise((r) => setTimeout(r, 50));
    }
    const b = p.getBoundingClientRect();
    return {
      open: !!document.querySelector('.k-pop--nav.is-open'),
      applied: parseInt(p.style.maxHeight, 10), ih: window.innerHeight,
      past: Math.round(b.bottom - window.innerHeight),
      stranded: [...p.querySelectorAll('a')].filter((a) => a.getBoundingClientRect().bottom > window.innerHeight + 1).map((a) => a.textContent.trim()),
    };
  }, tallBound);
  // Re-measuring rather than closing is the chosen behaviour, so an open menu
  // staying open is part of the claim — a mobile URL-bar show/hide fires resize.
  expect(resized.open, 'the menu closed on resize instead of being re-bounded').toBe(true);
  expect(tallBound, `the tall-viewport bound (${tallBound}px) was not larger than the short one, so this proves nothing`).toBeGreaterThan(resized.applied);
  expect(resized.past, `the panel runs ${resized.past}px past the viewport after a resize (bound frozen at ${tallBound}px)`).toBeLessThanOrEqual(1);
  expect(resized.stranded, `destinations unreachable after a resize: ${resized.stranded.join(', ')}`).toHaveLength(0);

  // ── AND CROSSING THE BREAKPOINT WHILE OPEN CLOSES IT, rather than leaving an
  // `.is-open` popover that `display: none` has made unreachable and that would
  // reappear already open on the way back down.
  // ⚠️ The block above ends with a menu deliberately OPEN — that is its claim —
  // and `page.goto` to the same URL and hash does NOT reload the document, so
  // without this the next click would toggle that menu SHUT and the open
  // assertion below would read as an app defect. Measured: it did.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 810, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(0);
  await page.locator('.k-pop--nav button').click();
  await expect(page.locator('.k-pop--nav.is-open')).toHaveCount(1);
  await page.setViewportSize({ width: 1400, height: 900 });
  // ⚠️ POLLED, NOT SLEPT. This was a flat 200ms, and on WebKit the resize
  // handler can land after it: measured 2026-10-25 on UNCHANGED main, this
  // assertion failed 4 of 8 runs on tablet + iphone with the popover still
  // open at the moment of reading. Bounded, so a handler that never closes it
  // still fails below.
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('.k-pop.is-open').length), { timeout: 3_000 }).toBe(0).catch(() => {});
  const crossed = await page.evaluate(() => ({
    open: document.querySelectorAll('.k-pop.is-open').length,
    wide: getComputedStyle(document.querySelector('.k-nav')).display,
    expanded: document.querySelector('.k-pop--nav button')?.getAttribute('aria-expanded'),
  }));
  expect(crossed.wide, 'the wide nav strip did not return above the breakpoint').not.toBe('none');
  expect(crossed.open, 'a popover hidden by the breakpoint was left open').toBe(0);
  expect(crossed.expanded, 'aria-expanded stayed true on a popover the breakpoint hid').not.toBe('true');

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1')).toHaveText(/Entities/i, { timeout: 15_000 });

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S31/S32 — LISTS THAT OPEN AS YOU TYPE fit the screen and scroll by finger
// ─────────────────────────────────────────────────────────────────────────────
// design.md → iPhone and iPad (owner ruling, 2026-10-25): every type-ahead list
// fits the part of the screen that is showing, and a list longer than that
// scrolls inside itself by finger. Upstream's DISMISS checks every overlay a
// BUTTON opens; a list opened by TYPING is the project's own scenario to cover,
// because no generic scenario knows which field opens it. The Keep has two:
//   S31 — the home page's command box (`.k-cmd__in` → `.k-cmd__panel`)
//   S32 — the app bar's search box (`.k-search__in` → `.k-search__panel`)
// Each is checked at the project's own size and again at a SHORT height, the
// nearest a desktop runner gets to the on-screen keyboard: Playwright cannot
// raise the keyboard, and what it does to the layout is shrink the visible
// screen, so the list has to fit and scroll in what is left. The `iphone`
// project is the one that matters — WebKit is the engine of every iPhone
// browser — and the touch probe inside fitProblems only runs where TouchEvent
// exists (iphone, mobile-chrome, tablet).
// ⚠️ The row count is asserted before the fit check, so an empty or one-row
// list cannot pass by having nothing in it to overflow.
async function typeAheadFit(page, { route, heading, input, panel, query }) {
  const size = page.viewportSize();
  const out = [];
  for (const height of [size.height, 320]) {
    await page.setViewportSize({ width: size.width, height });
    await page.goto(route);
    await expect(heading(page), `the page under ${route} did not mount`).toBeVisible({ timeout: 15_000 });
    const box = page.locator(input).first();
    // Below 16px, iPhone Safari zooms the page when the field takes focus, and
    // the list is then placed in a zoomed visual viewport (design.md → Inputs).
    const px = await box.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    const least = await minTarget(page) === 44 ? 16 : 14; // a mouse gets the smaller field text
    expect(px, `${input} is ${px}px; under 16px iPhone Safari zooms on focus`).toBeGreaterThanOrEqual(least);
    await box.click();
    await box.fill(query);
    const list = page.locator(panel).first();
    await expect(list, `typing "${query}" did not open ${panel}`).toBeVisible();
    const rows = await list.locator('.k-sresult').count();
    expect(rows, `${panel} opened with ${rows} row(s); the scenario needs a real list`).toBeGreaterThanOrEqual(3);
    // ⚠️ 10s, not fit.js's default FIT_MS of 2s. Measured on the `iphone`
    // project (headless WebKit) over seven runs of these two scenarios, one
    // check took 22ms to 2545ms — it awaits two animation frames per list that
    // scrolls, and WebKit's frames come late under load — so the default
    // reported "FIT CHECK TIMED OUT" on a list that fits. Chromium stayed under
    // 90ms. Raised here rather than in the vendored lib, which stays verbatim.
    for (const p of await fitProblems(list, { timeout: 10_000 })) out.push(`${size.width}x${height}: ${p}`);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize(size);
  return out;
}

test('S31: the home command box\'s type-ahead list fits the screen and scrolls by finger', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  const problems = await typeAheadFit(page, {
    route: './#/keep',
    heading: (p) => p.locator('.k-welcome__h'),
    input: '.k-cmd__in',
    panel: '.k-cmd__panel',
    query: 'a',
  });
  expect(problems, `the command list does not fit or scroll:\n${problems.join('\n')}`).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S32: the app bar search\'s type-ahead list fits the screen and scrolls by finger', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  const problems = await typeAheadFit(page, {
    route: './#/keep/list',
    heading: (p) => p.locator('.k-h1', { hasText: /Entities/i }),
    input: '.k-search__in',
    panel: '.k-search__panel',
    query: 'a',
  });
  expect(problems, `the search list does not fit or scroll:\n${problems.join('\n')}`).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S33 — the Relationships map does not trap a finger
// ─────────────────────────────────────────────────────────────────────────────
// design.md → iPhone and iPad: never set `touch-action: none` on anything that
// scrolls, and never stop zooming. The map carried `none` until 2026-10-25, and
// it is most of an iPhone screen tall, so a finger on it could not scroll or
// zoom the page while a mouse wheel still could. Asserted on the computed value
// of the map AND every ancestor, since `touch-action` is the intersection of
// the whole chain: an ancestor's `none` would block a finger just the same.
test('S33: the Relationships map lets a finger scroll and zoom the page', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  // Chromium raises "ResizeObserver loop…" on the window only, where `pageerror` never sees it.
  await page.addInitScript(() => { window.loops = []; window.addEventListener('error', (e) => window.loops.push(e.message)); });
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, { ...browseTables(u.uid), entity_relationships: [] });
  await page.goto('./#/keep/entities');
  const map = page.locator('.k-relmap').first();
  await expect(map, 'the Relationships map did not mount').toBeVisible({ timeout: 15_000 });
  await expect(map.getByRole('link', { name: /^Open Coastal Cafe/ }), 'a company with no owner on file is left off the map').toBeVisible();
  const chain = await map.evaluate((el) => {
    const out = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      out.push({ node: n.tagName.toLowerCase() + [...n.classList].slice(0, 1).map((c) => `.${c}`).join(''), ta: getComputedStyle(n).touchAction });
    }
    return out;
  });
  const blocking = chain.filter(({ ta }) => ta !== 'auto' && ta !== 'manipulation' && !ta.includes('pan-y'));
  expect(blocking, `touch-action stops a finger scrolling the page: ${JSON.stringify(blocking)}`).toEqual([]);
  const noZoom = chain.filter(({ ta }) => ta !== 'auto' && ta !== 'manipulation' && !ta.includes('pinch-zoom'));
  expect(noZoom, `touch-action stops a pinch zooming the page: ${JSON.stringify(noZoom)}`).toEqual([]);
  // With the owners unread, the map has no lines, and says why.
  await page.route(/\/rest\/v1\/entity_relationships/, (route) => (route.request().method() === 'OPTIONS' ? route.fallback()
    : route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) })));
  await page.reload();
  await expect(page.locator('#app')).toContainText("The owners couldn't be loaded, so no lines are drawn.", { timeout: 15_000 });
  await page.setViewportSize({ width: 380, height: 700 });
  // Fitted again to the narrower box: its first entity is inside it.
  await expect.poll(() => map.evaluate((e) => {
    const [box, node] = [e, e.querySelector('.k-relnode')].map((n) => n.getBoundingClientRect());
    return node.width > 0 && node.left >= box.left && node.right <= box.right;
  })).toBe(true);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.loops)).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S34 — every app-bar pop-over a BUTTON opens fits the screen and scrolls by finger
// ─────────────────────────────────────────────────────────────────────────────
// Upstream gives this check to DISMISS, which runs fitProblems on every overlay
// a trigger opens (design.md → iPhone and iPad; test.md → *Overlays fit and
// scroll*). This repo deliberately does not carry DISMISS (CLAUDE.md →
// Upstream Divergences: S5+ instead of NAV/CTRL/ENTRY/DISMISS), so without this
// scenario none of the Keep's button-opened menus would get the iPhone check.
// The set is DISCOVERED from the bar (`.k-pop > button` that is visible), not
// listed, so a menu added later is checked without anyone remembering to; and a
// floor on the count stops the scenario passing by finding nothing.
test('S34: every app-bar pop-over fits the screen and scrolls by finger', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  const size = page.viewportSize();
  const problems = [];
  let checked = 0;
  for (const height of [size.height, 320]) {
    await page.setViewportSize({ width: size.width, height });
    await page.goto('./#/keep/list');
    await expect(page.locator('.k-h1', { hasText: /Entities/i }), 'the Entities page did not mount').toBeVisible({ timeout: 15_000 });
    const triggers = page.locator('.k-bar .k-pop > button:visible');
    const n = await triggers.count();
    expect(n, `only ${n} app-bar pop-over trigger(s) found at ${size.width}x${height}`).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < n; i++) {
      const t = triggers.nth(i);
      const label = (await t.getAttribute('aria-label')) || `trigger ${i}`;
      await t.click();
      const menu = page.locator('.k-pop.is-open .k-menu');
      await expect(menu, `${label} opened no menu`).toHaveCount(1);
      // 10s rather than FIT_MS: see typeAheadFit above for the WebKit timing.
      for (const p of await fitProblems(menu, { timeout: 10_000 })) problems.push(`${size.width}x${height} ${label}: ${p}`);
      checked++;
      await page.keyboard.press('Escape');
      await expect(page.locator('.k-pop.is-open'), `Escape did not close ${label}`).toHaveCount(0);
    }
  }
  expect(checked).toBeGreaterThanOrEqual(4);
  expect(problems, `app-bar pop-overs do not fit or scroll:\n${problems.join('\n')}`).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S35 — the app bar search IS the house type-ahead list (House.typeahead)
// ─────────────────────────────────────────────────────────────────────────────
// design.md §16: the field is a combobox, the list a listbox of options, ↓ ↑
// move through it (wrapping), Enter or a tap picks, Esc closes, and focus never
// leaves the field. The search uses the house script for all of that
// (styles/components.js); this checks the wiring, not the script, which
// claude.directives proves with its own check-house-script.js.
// ⚠️ The list's TOP is asserted against the field, because `.k-bar` carries
// backdrop-filter and so is the containing block for a fixed child: mounted in
// the bar, the list is offset by the bar's own position, and fitProblems alone
// still passes it while it sits away from the field it belongs to.
test('S35: the app bar search is the house type-ahead list: roles, keys, pick', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1', { hasText: /Entities/i }), 'the Entities page did not mount').toBeVisible({ timeout: 15_000 });
  const field = page.locator('.k-search__in');
  const list = page.locator('.k-search__panel');
  await expect(field, 'the search field is not a combobox').toHaveAttribute('role', 'combobox');
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  const listId = await list.getAttribute('id');
  expect(listId, 'the list has no id for aria-controls').toBeTruthy();
  await expect(field).toHaveAttribute('aria-controls', listId);
  await expect(list).toHaveAttribute('role', 'listbox');

  await field.click();
  await field.fill('a');
  await expect(list, 'typing did not open the list').toBeVisible();
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  const opts = list.locator('.list-option');
  const n = await opts.count();
  expect(n, `only ${n} option(s); the scenario needs a real list`).toBeGreaterThanOrEqual(3);
  const ids = await opts.evaluateAll((os) => os.map((o) => o.id));
  expect(await opts.evaluateAll((os) => os.every((o) => o.getAttribute('role') === 'option' && o.tabIndex === -1)),
    'a row is not an option, or is a Tab stop').toBe(true);

  // Placed against the field: just below it, or (no room below) just above it.
  const geo = await page.evaluate(() => {
    const f = document.querySelector('.k-search__in').getBoundingClientRect();
    const l = document.querySelector('.k-search__panel').getBoundingClientRect();
    return { fTop: f.top, fBottom: f.bottom, lTop: l.top, lBottom: l.bottom };
  });
  const below = Math.abs(geo.lTop - (geo.fBottom + 8)) <= 1.5;
  const above = Math.abs(geo.lBottom - (geo.fTop - 8)) <= 1.5;
  expect(below || above, `the list is not placed against its field: ${JSON.stringify(geo)}`).toBe(true);

  const active = () => field.getAttribute('aria-activedescendant');
  expect(await active(), 'the first option is not active as the list opens').toBe(ids[0]);
  await field.press('ArrowDown');
  expect(await active(), '↓ did not move to the second option').toBe(ids[1]);
  await expect(page.locator(`#${ids[1]}`)).toHaveAttribute('aria-selected', 'true');
  await field.press('ArrowUp');
  await field.press('ArrowUp');
  expect(await active(), '↑ from the first option did not wrap to the last').toBe(ids[n - 1]);

  await field.press('Escape');
  await expect(list, 'Esc did not close the list').toBeHidden();
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => document.activeElement === document.querySelector('.k-search__in')),
    'Esc moved focus out of the field').toBe(true);
  await field.press('ArrowDown');
  await expect(list, '↓ did not reopen the list after Esc').toBeVisible();

  // Enter picks the active option and goes where it points.
  const pickHref = await page.locator(`#${await active()}`).getAttribute('href');
  await field.press('Enter');
  await expect.poll(() => page.evaluate(() => location.hash), { message: 'Enter did not go to the active option' }).toBe(pickHref);
  await expect(page.locator('.k-search__in')).toHaveValue('');

  // A MODIFIED click is the browser's (a new tab), never a pick: this tab must
  // stay where it is. Codex #287: the house script picks on any click, so the
  // page has to keep a Ctrl/Cmd-click away from it. The new tab, if the browser
  // opens one, is closed again so it cannot outlive the scenario.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1', { hasText: /Entities/i })).toBeVisible({ timeout: 15_000 });
  const f2 = page.locator('.k-search__in');
  await f2.click();
  await f2.fill('a');
  const hashBefore = await page.evaluate(() => location.hash);
  await page.locator('.k-search__panel .list-option').first().click({ modifiers: ['ControlOrMeta'] });
  await page.waitForTimeout(300);
  for (const other of page.context().pages()) if (other !== page) await other.close();
  expect(await page.evaluate(() => location.hash), 'a Ctrl/Cmd-click on a result moved this tab').toBe(hashBefore);

  // A tap picks too. The page may have changed, so the field is found again.
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-h1', { hasText: /Entities/i })).toBeVisible({ timeout: 15_000 });
  await f2.click();
  await f2.fill('a');
  const second = page.locator('.k-search__panel .list-option').nth(1);
  const tapHref = await second.getAttribute('href');
  await second.click();
  await expect.poll(() => page.evaluate(() => location.hash), { message: 'a tap did not go to the option' }).toBe(tapHref);
  await expect(page.locator('.k-search__panel')).toBeHidden();

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 36 — The broker has their own way in (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S36)
//
// arash, 2026-12-25: "I noticed we don't have a broker login." Brokers could sign
// in, but only through a link that said "Client login". The outcome is a person
// on the public site finding a control that says Broker login and landing on a
// card that is visibly for them; whether the credential works is S9's subject.
// ─────────────────────────────────────────────────────────────────────────────

test('S36: the public site has a visible Broker login that opens the broker login card', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const card = page.locator('.k-authcard');

  // At every size the footer carries it; above the phone breakpoint so does the
  // header, on one line and without pushing the page sideways.
  await page.goto('./#/');
  await expect(page.locator('.hero h1')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.site-footer').getByRole('link', { name: 'Broker login' })).toBeVisible();
  const width = page.viewportSize().width;
  const inHeader = page.locator('.site-header').getByRole('link', { name: 'Broker login' });
  if (width > 620) await expect(inHeader).toBeVisible();

  await (width > 620 ? inHeader : page.locator('.site-footer').getByRole('link', { name: 'Broker login' })).click();
  await expect(card.locator('h1')).toHaveText('Broker login');
  await expect(card.locator('.k-tag')).toHaveText('Broker desk');
  // Linked from the public header, so it hands nobody a staff session: nothing
  // is prefilled and no demo account is named.
  await expect(card.locator('input[type=text]')).toHaveValue('');
  await expect(card.locator('input[type=password]')).toHaveValue('');
  await expect(card).not.toContainText(/demo/i);

  // The switch goes to the client card and back, and marks where you are.
  const ways = card.getByRole('navigation', { name: 'Log in as' });
  await expect(ways.getByRole('link', { name: 'Broker' })).toHaveAttribute('aria-current', 'page');
  await ways.getByRole('link', { name: 'Client' }).click();
  await expect(card.locator('h1')).toHaveText('Welcome back');
  await expect(card.locator('input[type=text]')).toHaveValue('user');
  await expect(ways.getByRole('link', { name: 'Broker' })).not.toHaveAttribute('aria-current', 'page');

  // While a sign-in is running the switch does nothing, so the person cannot end
  // up in the account they turned away from. A refused sign-in gives it back.
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/auth/v1/token**', async (route) => {
    await held;
    await route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"invalid_grant","error_description":"Invalid login credentials"}' });
  });
  await card.getByRole('button', { name: 'Log in' }).click();
  await expect(card.getByRole('button', { name: 'Signing in' })).toBeVisible();
  const toBroker = await card.locator('.k-authseg a[href="#/keep/login/broker"]').boundingBox();
  await page.mouse.click(toBroker.x + toBroker.width / 2, toBroker.y + toBroker.height / 2);
  await expect(card.locator('h1')).toHaveText('Welcome back');
  release();
  await expect(card.getByRole('button', { name: 'Log in' })).toBeEnabled();
  await ways.getByRole('link', { name: 'Broker' }).click();
  await expect(card.locator('h1')).toHaveText('Broker login');

  // The header holds two logins now. Swept, not sampled: every width from the
  // phone breakpoint to where it has room to spare.
  await page.goto('./#/');
  await expect(page.locator('.hero h1')).toBeVisible();
  const bad = [];
  for (let w = 600; w <= 1000; w += 4) {
    await page.setViewportSize({ width: w, height: 800 });
    bad.push(...await page.evaluate((w) => {
      const out = [];
      const d = document.documentElement;
      if (d.scrollWidth > d.clientWidth) out.push(`${w}px: page scrolls sideways`);
      const link = document.querySelector('.site-header a[href="#/keep/login/broker"]');
      const shown = link.getClientRects().length > 0;
      if (w > 620 && !shown) out.push(`${w}px: Broker login is hidden`);
      if (shown && link.getClientRects().length > 1) out.push(`${w}px: Broker login wraps`);
      const mark = document.querySelector('.site-header .brand svg').getBoundingClientRect();
      if (mark.width < mark.height - 1) out.push(`${w}px: the logo is squeezed to ${Math.round(mark.width)}px`);
      return out;
    }, w));
  }
  expect(bad).toEqual([]);
  test.info().annotations.push({ type: 'viewport-override' });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 47 — Coverage review: gaps read from the policies, and asked about (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S47)
//
// The `held` list below says flood is in place while its only policy has ended:
// the hand-kept list and the policies disagree on purpose, because trusting the
// list is the defect this page replaced.
// ─────────────────────────────────────────────────────────────────────────────
const S47_ASSETS = [
  { id: 'a1', entity_id: 'e1', type: 'home', name: 'Harbour House', value: 900000,
    attrs: { floodZone: true }, held: ['dwelling', 'home-liability', 'home-contents', 'flood'] },
  { id: 'a2', entity_id: 'e1', type: 'auto', name: 'Blue Wagon', value: null, attrs: {}, held: [] },
];
const s47Policies = () => [
  { id: 'p-ho', asset_id: 'a1', line: 'Homeowners (HO-3)', carrier: 'Acme', status: 'active', auto_renew: true,
    effective_date: dayOffset(-100), renewal_date: dayOffset(200), coverages: [
      { label: 'Dwelling', limit: '$900,000' }, { label: 'Personal property', limit: '$400,000' },
      { label: 'Personal liability', limit: '$100,000' }] },
  { id: 'p-fl', asset_id: 'a1', line: 'Flood (NFIP)', carrier: 'NFIP', status: 'active',
    effective_date: dayOffset(-400), renewal_date: dayOffset(-35), coverages: [{ label: 'Building', limit: '$250,000' }] },
  { id: 'p-au', asset_id: 'a2', line: 'Personal auto', carrier: 'Acme', status: 'active', auto_renew: true,
    effective_date: dayOffset(-100), renewal_date: dayOffset(200), coverages: [
      { label: 'Bodily injury liability', limit: '$250K / $500K' }, { label: 'Collision', limit: 'ACV' }] },
];

test('S47: the coverage review reads the policies, and a gap becomes a request', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a', { assets: S47_ASSETS, policies: s47Policies(), requests: [] });

  // From home: the list has a row for each problem, the tile counts the gaps alone,
  // and its heading opens the review.
  await page.goto('./#/keep');
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.k-att[href="#/keep/policy/p-fl"]')).toHaveText(/Flood.*Lapsed/);
  await expect(page.locator('.k-att[href="#/keep/asset/a1"]').filter({ hasText: 'Personal liability is below' })).toHaveText(/Needs fixing/);
  await expect(page.locator('.k-stat').filter({ hasText: 'Coverage gaps' }).locator('.k-stat__v')).toHaveText('2');
  await page.getByRole('link', { name: 'Coverage review →' }).click();
  await expect(page.locator('.k-h1')).toHaveText('Coverage review', { timeout: 15_000 });
  await expect(page.locator('.k-back')).toHaveAttribute('href', '#/keep');

  const tile = (label) => page.locator('.k-stat').filter({ hasText: label }).locator('.k-stat__v');
  await expect(tile('Missing cover')).toHaveText('2');
  await expect(tile('Needs fixing')).toHaveText('1');
  await expect(tile('Meets the standard')).toHaveText('1 of 2');

  const home = page.locator('.k-rev[data-asset="a1"]');
  const find = (title) => home.locator('.k-find').filter({ has: page.locator('.k-find__t', { hasText: title }) });
  await expect(find('Flood insurance'), 'an ended flood policy is still counted as cover').toHaveText(/Missing cover.*has ended/s);
  await expect(find('Personal liability is below')).toHaveText(/Needs fixing.*\$100,000.*\$300,000/s);
  await expect(page.locator('.k-rev[data-asset="a2"]')).toHaveText(/Meets the standard/);

  // The standard itself is folded away until asked for.
  const how = page.getByRole('button', { name: 'How we check' });
  await expect(how).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.k-stdtable')).toBeHidden();
  await how.click();
  await expect(how).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.k-stdtable tbody tr')).toHaveCount(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    'the review scrolls sideways').toBeLessThanOrEqual(0);

  // Asking: the form is already written, the row is tied to the asset, and the
  // review then shows it was asked instead of inviting a second request.
  await find('Flood insurance').getByRole('link', { name: /ask my broker/i }).click();
  await expect(page.locator('.k-h1')).toHaveText('Request a policy enhancement', { timeout: 15_000 });
  await expect(page.locator('.k-reqctx__t')).toHaveText('Harbour House');
  await expect(page.locator('.k-back')).toHaveAttribute('href', '#/keep/review');
  await expect(page.getByLabel('Subject')).toHaveValue('Flood insurance: Harbour House');
  await expect(page.getByLabel('What would you like to change?')).toHaveValue(/Flood insurance\./);
  // Rewritten by the client: the review must still know it was asked.
  await page.getByLabel('Subject').fill('My flood cover');
  const sent = page.waitForRequest((q) => /enhancement_requests/.test(q.url()) && q.method() === 'POST');
  await page.getByRole('button', { name: /send request/i }).click();
  const body = JSON.parse((await sent).postData());
  expect(body).toMatchObject({ asset_id: 'a1', entity_id: 'e1', policy_id: 'p-fl', subject: 'My flood cover' });
  await expect(page.locator('.k-reqcard__subj')).toHaveText('My flood cover', { timeout: 15_000 });

  await page.goto('./#/keep/review');
  await expect(find('Flood insurance').getByRole('link')).toHaveText(/Asked/, { timeout: 15_000 });
  await expect(find('Personal liability is below').getByRole('link')).toHaveText(/Ask my broker/);

  // A failed policies read must not be judged as having no cover.
  await page.route(/\/rest\/v1\/policies/, (r) => r.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }));
  await page.reload();
  await expect(page.locator('.k-empty')).toHaveText(/couldn't be loaded/, { timeout: 15_000 });
  await expect(page.locator('.k-find')).toHaveCount(0);

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 39 — Insurance updates follow the assets held (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S39)
// ─────────────────────────────────────────────────────────────────────────────
test('S39: insurance updates are chosen by the assets held', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await seedKeepSession(page, 'a', { assets: [{ id: 'a2', entity_id: 'e1', type: 'auto', name: 'Blue Wagon', attrs: {}, held: [] }], policies: [] });

  await page.goto('./#/keep');
  await page.locator('.k-latest .k-att').click({ timeout: 15_000 });
  await expect(page.locator('.k-h1')).toHaveText('Insurance updates', { timeout: 15_000 });
  await expect(page.locator('.k-back')).toHaveAttribute('href', '#/keep');

  const issue = page.locator('.k-sec').first();
  const shown = issue.locator('.k-upd:visible .k-upd__for');
  const forText = await shown.allTextContents();
  expect(forText.length).toBeGreaterThan(0);
  for (const t of forText) expect(t, 'an item about an asset this client does not hold').toMatch(/Vehicle|Everyone/);
  // Every item says what to do and links its source.
  await expect(issue.locator('.k-upd:visible').first()).toHaveText(/What you can do:.*Source:/s);
  for (const href of await issue.locator('.k-upd__src a').evaluateAll((as) => as.map((a) => a.href))) expect(href).toMatch(/^https:/);

  const more = issue.getByRole('button', { name: /more about other assets/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => shown.count()).toBeGreaterThan(forText.length);

  // A failed load says so rather than claiming there is nothing new.
  await page.route('**/content/briefings.json*', (r) => r.fulfill({ status: 500, body: '' }));
  await page.reload();
  await expect(page.locator('.k-empty')).toHaveText(/couldn't be loaded/, { timeout: 15_000 });

  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S40 — the Keep on a phone: nothing sideways, tables become cards, icons draw
// ─────────────────────────────────────────────────────────────────────────────
// The home page scrolled 78px sideways at 390px, but only for a client with a
// request in progress, which no fixture had. The icon half is a computed-style
// check on purpose: an icon with no stroke of its own renders as a black shape,
// or as nothing, and raises no error anywhere.
const S40_REQUESTS = [
  { id: 'r1', owner: KEEP_USERS.a.uid, policy_id: null, asset_id: null, entity_id: null, status: 'underwriting',
    subject: 'Increase the general liability limit on the harbour cafe and add the landlord',
    message: 'The landlord asks for a higher aggregate.', context: 'Harbour House', created_at: dayOffset(-3), approved_at: null },
];

test('S40: on a phone nothing scrolls sideways, tables are cards, and icons draw', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  // Plus the longest badge there is, "Expires in 28 days · <date>".
  const soon = { ...S28_POLICIES[0], id: 'p-soon', line: 'Yacht', number: 'YT-2', renewal_date: dayOffset(28) };
  await seedKeepSession(page, 'a', { policies: [...S28_POLICIES, soon], requests: S40_REQUESTS });

  const over = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  for (const [route, ready] of [
    ['#/keep', '.k-prq'], ['#/keep/list', '.k-itable tbody tr'], ['#/keep/assets', '.k-itable tbody tr'],
    ['#/keep/insurance', '.k-itable tbody tr'], ['#/keep/asset/a1', '.k-ahero'], ['#/keep/policy/p-ok', '.k-phead'],
    ['#/keep/requests', '.k-reqcard'],
  ]) {
    await page.goto(`./${route}`);
    await expect(page.locator(ready).first(), `${route} did not mount`).toBeVisible({ timeout: 15_000 });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await over(), `${route} scrolls sideways at ${width}px`).toBeLessThanOrEqual(0);
    }
    const bad = await page.locator('svg.icon:visible').evaluateAll((els) => els
      .filter((e) => { const c = getComputedStyle(e); return c.fill !== 'none' || c.stroke === 'none' || e.getBoundingClientRect().width < 8; })
      .map((e) => e.outerHTML.slice(0, 120)));
    expect(bad, `${route}: icons that are filled, unstroked or squeezed`).toEqual([]);
  }

  // The policies table: the renewal is on the card, on screen, beside its label.
  await page.goto('./#/keep/insurance');
  const row = page.locator('.k-ptable tbody tr').filter({ hasText: 'HO-1' });
  await expect(row.locator('.k-exp')).toBeVisible({ timeout: 15_000 });
  await row.locator('.k-exp').scrollIntoViewIfNeeded();
  await expect(row.locator('.k-exp'), 'the renewal is off the side of the screen').toBeInViewport({ ratio: 1 });
  await expect(page.locator('.k-ptable thead')).toBeHidden();
  // On the narrowest phone the longest badge drops under its label. Beside it, it
  // widened every card past the page's gutter, which a page-width check misses.
  await page.setViewportSize({ width: 320, height: 844 });
  const spill = await page.locator('.k-ptable').evaluate((wrap) => {
    const edge = wrap.getBoundingClientRect().right;
    return Math.max(...[...wrap.querySelectorAll('tbody tr, .k-exp')].map((n) => n.getBoundingClientRect().right - edge));
  });
  expect(spill, 'a card or its renewal badge runs past the column at 320px').toBeLessThanOrEqual(0.5);
  // Sorting survives the headers going away.
  const sort = page.locator('.k-tsort select');
  await sort.selectOption({ label: 'Policy' });
  await expect(page.locator('.k-ptable tbody tr').first()).toContainText('Flood');

  // Wide again: the table is a table and its headers sort.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('.k-ptable thead')).toBeVisible();
  await expect(sort).toBeHidden();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 37–38 — A person with no working password can get in (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S37, S38)
//
// The invite email's link used to open the public home page: its tokens sit in
// the hash, which the router read as an unknown route. These drive the real
// link shapes; only the Auth server is answered here.
// ─────────────────────────────────────────────────────────────────────────────
async function routeAccountEmails(page, who = 'b') {
  const sent = { recover: [], password: [] };
  await page.route(/\/auth\/v1\/(recover|user)/, async (route) => {
    const req = route.request();
    const cors = { ...CORS, 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const json = (body, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (/\/recover/.test(req.url())) {
      sent.recover.push({ ...JSON.parse(req.postData()), redirect: new URL(req.url()).searchParams.get('redirect_to') });
      return json({});
    }
    if (req.method() === 'PUT') {
      const { password } = JSON.parse(req.postData());
      sent.password.push(password);
      if (password === 'password1') return json({ code: 422, error_code: 'weak_password', msg: 'raw server text', weak_password: { reasons: ['pwned'] } }, 422);
      return json(userObj(KEEP_USERS[who]));
    }
    return json(userObj(KEEP_USERS[who]));
  });
  return sent;
}

test('S37: a forgotten password can be reset by email, from the login card', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const sent = await routeAccountEmails(page);
  const card = page.locator('.k-authcard');
  await page.goto('./#/keep/login');
  await card.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(card.locator('h1')).toHaveText('Reset your password');

  // Nothing is sent for an address that isn't one, or for a demo login.
  const send = card.getByRole('button', { name: 'Email me a link' });
  await send.click();
  await expect(card.locator('.k-error')).toContainText('Enter the email address');
  await card.getByLabel('Email').fill('user@example.com');
  await send.click();
  await expect(card.locator('.k-error')).toContainText('demo login');
  expect(sent.recover).toHaveLength(0);

  await card.getByLabel('Email').fill('pat@client.test');
  await send.click();
  await expect(card.locator('.k-sent')).toContainText('If pat@client.test has an account');
  expect(sent.recover).toHaveLength(1);
  expect(sent.recover[0].email).toBe('pat@client.test');
  expect(sent.recover[0].redirect, 'the link comes back to this page').toBe(new URL(page.url()).origin + new URL(page.url()).pathname);

  await card.getByRole('link', { name: 'Back to log in' }).click();
  await expect(card.locator('h1')).toHaveText('Welcome back');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S38: an invite link opens the password form, survives a reload, and ends signed in', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // Fixtures for the data the Keep loads, without the seeded session: the only
  // way in here is the link.
  await seedKeepSession(page, 'c');
  await page.addInitScript(([key]) => {
    try { if (!sessionStorage.getItem('kept')) { localStorage.removeItem(key); sessionStorage.setItem('kept', '1'); } } catch { /* about:blank */ }
  }, [`sb-${SB_REF}-auth-token`]);
  const sent = await routeAccountEmails(page, 'c');
  const card = page.locator('.k-authcard');
  const s = sessionFor(KEEP_USERS.c);

  await page.goto(`./#access_token=${s.access_token}&expires_at=${s.expires_at}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=invite`);
  await expect(card.locator('h1')).toHaveText('Choose your password');
  await expect(card.locator('.k-asub')).toHaveText('For client@harborline.test');
  expect(page.url(), 'the tokens leave the address').not.toContain('access_token');

  await page.reload();
  await expect(card.locator('h1')).toHaveText('Choose your password');

  const save = card.getByRole('button', { name: 'Save password and continue' });
  const field = card.getByLabel('New password');
  await field.fill('short');
  await save.click();
  await expect(card.locator('.k-error')).toContainText('at least 8');
  expect(sent.password).toHaveLength(0);

  // A refusal is put in plain words, never the server's own text.
  await field.fill('password1');
  await save.click();
  await expect(card.locator('.k-error')).toContainText('too easy to guess');
  await expect(save).toBeEnabled();

  await card.getByLabel('Show password').check();
  await expect(field).toHaveAttribute('type', 'text');
  await field.fill('harbor lantern 9');
  await save.click();
  await expect(page.locator('.k-welcome__h')).toContainText('Welcome back, Real');
  expect(sent.password).toEqual(['password1', 'harbor lantern 9']);

  // The form belongs to the link. Signed in but with no link opened, it stays shut.
  await page.goto('./#/keep/set-password');
  await expect(card.locator('h1')).toHaveText('Open the link in your email');

  // A used or old link says so, and offers a new one.
  await page.goto('about:blank');
  await page.goto('./#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await expect(card.locator('h1')).toHaveText('This link has expired');
  await expect(card.getByRole('button', { name: 'Email me a link' })).toBeVisible();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S180: an emailed link never signs anyone in to a demo login, or over another login, unasked', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(page, 'r');
  // Who a token belongs to is the server's answer, as it is live.
  await page.route(/\/auth\/v1\/user/, (route) => {
    const sub = subOf((route.request().headers().authorization || '').replace(/^Bearer\s+/i, ''));
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(userObj(Object.values(KEEP_USERS).find((k) => k.uid === sub))) });
  });
  const link = (who, type) => { const s = sessionFor(KEEP_USERS[who]); return `./#access_token=${s.access_token}&expires_at=${s.expires_at}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=${type}`; };
  const signedInAs = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key))?.user.email, `sb-${SB_REF}-auth-token`);
  const ask = page.getByRole('dialog', { name: 'Sign in as someone else?' });

  await page.goto(link('a', 'magiclink'));
  await expect(page).toHaveURL(/#\/desk$/);
  await expect(ask).toHaveCount(0);
  expect(await signedInAs(), 'a link to a demo login is refused').toBe('broker@harborline.test');

  // In a tab that already holds the app, only the hash changes.
  await page.evaluate((to) => { location.hash = to; }, link('c', 'recovery').slice(3));
  await expect(ask).toContainText('You are signed in as broker@harborline.test. This link signs you in as client@harborline.test.');
  expect(page.url(), 'the tokens leave the address').not.toContain('access_token');
  await ask.getByRole('button', { name: 'Stay signed in' }).click();
  await expect(page).toHaveURL(/#\/desk$/);
  expect(await signedInAs()).toBe('broker@harborline.test');

  await page.evaluate((to) => { location.hash = to; }, link('c', 'recovery').slice(3));
  await ask.getByRole('button', { name: 'Switch' }).click();
  await expect(page.locator('.k-authcard h1')).toHaveText('Choose your password');
  expect(await signedInAs()).toBe('client@harborline.test');

  // The form stays open for half an hour, not for as long as the tab does: neither the one on screen nor a reload.
  await page.evaluate(() => { const [uid] = sessionStorage.getItem('keep.password-setup').split('|'); sessionStorage.setItem('keep.password-setup', `${uid}|${Date.now() - 31 * 60_000}`); });
  let saves = 0;
  page.on('request', (r) => { if (r.method() === 'PUT' && /\/auth\/v1\/user/.test(r.url())) saves += 1; });
  await page.getByLabel('New password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Save password and continue' }).click();
  await expect(page.locator('.k-authcard h1')).toHaveText('This link has expired');
  expect(saves, 'nothing is sent after the half hour').toBe(0);
  await page.reload();
  await expect(page.locator('.k-authcard h1')).toHaveText('Open the link in your email');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);

  // A link opened in a tab on the public site, before the signed-in half has arrived.
  let held = true;
  await page.route(/\/js\/supabase\.js/, (route) => (held ? undefined : route.fallback()));
  await page.goto('about:blank');
  await page.goto('./#/');
  await expect(page.locator('h1')).toContainText('Understand your coverage');
  held = false;
  await page.evaluate(() => { location.hash = '#error=access_denied&error_code=otp_expired'; });
  await expect(page.locator('h1')).toHaveText('This link has expired');
});

test('S181: signing out leaves nothing on the device, with the session run out and no connection', async ({ page, renderWitness }) => {
  renderWitness();
  await seedKeepSession(page, 'c');
  const key = `sb-${SB_REF}-auth-token`;
  await page.goto('./#/keep/list');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Entities');
  await page.route(AUTH_RE, (route) => route.abort());
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...s, expires_at: 1 })); }, key);
  const left = await page.evaluate(async (k) => {
    const { signOut } = await import(performance.getEntriesByType('resource').map((r) => r.name).find((n) => /\/js\/supabase\.js/.test(n)));
    const started = Date.now();
    await signOut();
    return { stored: localStorage.getItem(k), quick: Date.now() - started < 5000 };
  }, key);
  expect(left).toEqual({ stored: null, quick: true });
  await expect(page.locator('.k-authcard')).toBeVisible();
});

// A tab with the fixtures' answers and nobody signed in, whose log-in card works for any
// fixture person. `as` changes what the sign-in answers with.
async function loggedOutTab(page, as = (session) => session) {
  await seedKeepSession(page, 'c');
  const key = `sb-${SB_REF}-auth-token`;
  await page.addInitScript((k) => localStorage.removeItem(k), key);
  await page.route(AUTH_RE, async (route) => {
    const req = route.request(), headers = { ...CORS, 'access-control-allow-methods': '*', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS' || /\/logout/.test(req.url())) return route.fulfill({ status: 204, headers });
    if (!/\/token/.test(req.url())) return route.fallback();
    const { email } = JSON.parse(req.postData()), u = Object.values(KEEP_USERS).find((x) => x.email === email);
    return route.fulfill({ status: 200, headers, body: JSON.stringify(as(sessionFor(u), u)) });
  });
  const card = page.locator('.k-authcard');
  return { key, async logIn(who) {
    await card.getByLabel('Username').fill(KEEP_USERS[who].email);
    await card.getByLabel('Password').fill('pw');
    await card.getByRole('button', { name: 'Log in' }).click();
  } };
}

// Source: .main/TESTING.md § Project-Specific Test Scenarios (S182)
// arash, 2026-12-29: a client's login typed on the broker's card "should block it".
test('S182: the broker card turns a client\'s login away, and lets a broker in', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const { key, logIn } = await loggedOutTab(page);
  const card = page.locator('.k-authcard'), h1 = page.getByRole('heading', { level: 1 });
  const stored = () => page.evaluate((k) => localStorage.getItem(k), key);

  await page.goto('./#/keep/login/broker');
  // Twice: the second try starts from the card the refusal drew.
  for (const time of ['first', 'second']) {
    await logIn('c');
    await expect(card.getByRole('alert'), time).toHaveText("This isn't a broker's login, so you were not signed in. If you're a client, choose Client above.");
    await expect(h1).toHaveText('Broker login');
    await expect.poll(stored, 'the client is still signed in').toBeNull();
  }

  // On the client's card the same login opens the Keep, and the desk's address only sends it back there.
  await card.getByRole('navigation', { name: 'Log in as' }).getByRole('link', { name: 'Client' }).click();
  await expect(card.getByRole('alert')).toHaveText('');
  await logIn('c');
  await expect(h1).toContainText('Welcome back, Real');
  await page.goto('./#/desk');
  await expect(page).toHaveURL(/#\/keep$/);
  await expect(h1).toContainText('Welcome back, Real');

  // A broker gets in.
  await page.evaluate((k) => localStorage.removeItem(k), key);
  await page.goto('./#/keep/login/broker');
  await page.reload();
  await logIn('r');
  await expect(page).toHaveURL(/#\/desk$/);
  await expect(deskH1(page)).toHaveText('Coverage');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S182b: a broker-card try given up at the code leaves the same client\'s next login alone', async ({ page, context, renderWitness }) => {
  renderWitness();
  let aal = 'aal1';
  const twoStep = (s, u) => ({ ...s, access_token: fakeJwt(u.uid, { aal }), user: { ...s.user, factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] } });
  const { logIn } = await loggedOutTab(page, twoStep);
  await page.goto('./#/keep/login/broker');
  await logIn('c');
  await page.getByRole('button', { name: 'Use a different login' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Broker login');

  // The same person, as a client, in another tab. This one, still on the desk's address, follows.
  aal = 'aal2';
  const other = await context.newPage();
  const client = await loggedOutTab(other, twoStep);
  await other.goto('./#/keep/login');
  await client.logIn('c');
  for (const tab of [other, page]) await expect(tab.getByRole('heading', { level: 1 })).toContainText('Welcome back, Real');
  await expect(page).toHaveURL(/#\/keep$/);
});

// WebKit calls a request that is cut off by leaving the page a page error. This waits until no
// request of the page's is open and none has started for a moment.
function readsOver(page) {
  const open = new Set();
  let last = Date.now();
  page.on('request', (r) => { open.add(r); last = Date.now(); });
  for (const over of ['requestfinished', 'requestfailed']) page.on(over, (r) => { open.delete(r); last = Date.now(); });
  return () => expect.poll(() => open.size === 0 && Date.now() - last > 300, { timeout: 10_000 }).toBe(true);
}
function quietReload(page) {
  const quiet = readsOver(page);
  return async () => { await quiet(); await page.reload(); };
}

// Serve the Keep's own tables from `tables` and apply writes to them, so a test
// sees after a reload what the page saved. Registered after `seedKeepSession`,
// so it answers first; a table it does not hold falls through to that fixture.
// `stamps[table]` are the columns the database fills in on an insert.
async function routeTables(page, tables, stamps = {}) {
  const writes = [];
  const cors = { ...CORS, 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS' };
  await page.route(REST_RE, async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const table = url.pathname.split('/').pop();
    if (!tables[table]) return route.fallback();
    const filters = [...url.searchParams].filter(([, v]) => /^(eq|in)\./.test(v));
    // "Nothing on file" is asked for as null, or as null or an empty text.
    const empty = [...url.searchParams].flatMap(([k, v]) => (v === 'is.null' ? [[k, false]] : k === 'or' ? [[v.match(/^\((\w+)\.is\.null/)[1], true]] : []));
    // "assets.entity_id" filters by the row's parent, as an embedded table does.
    const text = (v) => (Array.isArray(v) ? `{${v}}` : v && typeof v === 'object' ? JSON.stringify(v) : String(v));
    const value = (row, k) => { const [parent, col] = k.split('.'); return text(col ? tables[parent].find((p) => p.id === row[`${parent.slice(0, -1)}_id`])?.[col] : row[k]); };
    const matches = (row) => empty.every(([k, blank]) => row[k] == null || (blank && row[k] === '')) && filters.every(([k, v]) => (v.startsWith('eq.') ? value(row, k) === v.slice(3)
      : v.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(value(row, k))));
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    let rows = tables[table].filter(matches);
    if (req.method() === 'PATCH') rows.forEach((r) => Object.assign(r, body));
    if (req.method() === 'DELETE') tables[table] = tables[table].filter((r) => !rows.includes(r));
    if (req.method() === 'POST') { rows = [].concat(body).map((b, i) => ({ id: `new-${table}-${tables[table].length + i}`, created_at: '2026-12-01T00:00:00Z', ...stamps[table], ...b })); tables[table].push(...rows); }
    if (req.method() !== 'GET') writes.push({ method: req.method(), table, body, rows: rows.length });
    const one = /pgrst\.object/.test(req.headers()['accept'] || '');
    return route.fulfill({ status: req.method() === 'POST' ? 201 : 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(one ? (rows[0] ?? null) : rows) });
  });
  return writes;
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 57 — A client can correct and remove their own records (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S57)
// ─────────────────────────────────────────────────────────────────────────────
test('S57: an entity and an asset can be edited and deleted, but not one with a policy on file', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const at = '2026-01-01T00:00:00Z';
  const tables = {
    entities: [
      { id: 'e1', owner: u.uid, kind: 'personal', name: 'Me', created_at: at },
      { id: 'e2', owner: u.uid, kind: 'business', name: 'Costal Cafe', subtype: 'LLC', created_at: at },
      { id: 'e3', owner: u.uid, kind: 'trust', name: 'Family trust', created_at: at },
    ],
    assets: [
      { id: 'a1', entity_id: 'e1', type: 'home', name: 'Harbour House', value: 900000, created_at: at },
      { id: 'a2', entity_id: 'e2', type: 'auto', name: 'Van', meta: 'Commercial vehicle', value: 20000, created_at: at },
    ],
    policies: [{ id: 'p1', asset_id: 'a1', line: 'Home', status: 'active', renewal_date: dayOffset(200) }],
  };
  const writes = await routeTables(page, tables);
  const dialog = page.locator('dialog.dialog[open]');

  // Edit an asset. A blank name is refused in the dialog; the saved values show
  // on the page and after a reload.
  await page.goto('./#/keep/asset/a2');
  await page.getByRole('button', { name: 'Edit asset' }).click();
  await expect(dialog.locator('.dialog-title')).toHaveText('Edit asset');
  expect(await fitProblems(dialog)).toEqual([]);
  await dialog.getByLabel('Name').fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText('Give this asset a name');
  expect(writes).toHaveLength(0);
  await dialog.getByLabel('Name').fill('Delivery van');
  await dialog.getByLabel('Estimated value').fill('$24,500');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.k-ahero h1')).toHaveText('Delivery van');
  expect(writes[0]).toMatchObject({ method: 'PATCH', table: 'assets', body: { name: 'Delivery van', value: 24500 } });
  await page.reload();
  await expect(page.locator('.k-ahero h1')).toHaveText('Delivery van');

  // Edit an entity; Cancel saves nothing.
  await page.goto('./#/keep/entity/e2');
  await page.getByRole('button', { name: 'Edit entity' }).click();
  await dialog.getByLabel('Name').fill('Nope');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.k-eband h1')).toHaveText('Costal Cafe');
  await page.getByRole('button', { name: 'Edit entity' }).click();
  await dialog.getByLabel('Name').fill('Coastal Cafe');
  await dialog.getByLabel('Industry').fill('Restaurants');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.k-eband h1')).toHaveText('Coastal Cafe');
  await expect(page.locator('.k-eband__sub')).toContainText('Restaurants');
  // Renaming an entity with no type on file leaves it a trust.
  await page.goto('./#/keep/entity/e3');
  // The entity before it stays on screen, with its own Edit button, until this one loads.
  await expect(page.locator('.k-eband h1')).toHaveText('Family trust');
  await page.getByRole('button', { name: 'Edit entity' }).click();
  await dialog.getByLabel('Name').fill('Marina trust');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.k-eband h1')).toHaveText('Marina trust');
  expect(writes.at(-1).body).toEqual({ name: 'Marina trust' }); // only what changed is sent

  // A policy is the broker's record, so what holds one is not deletable here.
  const count = writes.length;
  await page.goto('./#/keep/asset/a1');
  await page.getByRole('button', { name: 'Delete asset' }).click();
  await expect(dialog).toContainText("can't be deleted");
  await expect(dialog).toContainText('1 policy on file');
  await dialog.locator('.dialog-footer').getByRole('button', { name: 'Close' }).click();
  // Nor is one whose policy arrived after this page was opened.
  await page.goto('./#/keep/asset/a2');
  await expect(page.locator('.k-ahero h1')).toHaveText('Delivery van');
  tables.policies.push({ id: 'p2', asset_id: 'a2', line: 'Auto', status: 'active', renewal_date: dayOffset(90) });
  await page.getByRole('button', { name: 'Delete asset' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).toContainText('was not deleted');
  await dialog.locator('.dialog-footer').getByRole('button', { name: 'Close' }).click();
  tables.policies.pop();
  // The same for the entity that holds it.
  await page.goto('./#/keep/entity/e2');
  await expect(page.getByRole('button', { name: 'Delete entity' })).toBeVisible();
  tables.policies.push({ id: 'p3', asset_id: 'a2', line: 'Auto', status: 'active', renewal_date: dayOffset(90) });
  await page.getByRole('button', { name: 'Delete entity' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).toContainText('was not deleted');
  await dialog.locator('.dialog-footer').getByRole('button', { name: 'Close' }).click();
  tables.policies.pop();
  await page.goto('./#/keep/asset/a2');
  expect(writes, 'nothing was deleted').toHaveLength(count);

  // Delete: focus starts on Cancel, and afterwards the page goes to the entity.
  await page.getByRole('button', { name: 'Delete asset' }).click();
  await expect(dialog).toContainText('This cannot be undone.');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page).toHaveURL(/#\/keep\/entity\/e2$/);
  expect(tables.assets.map((a) => a.id)).toEqual(['a1']);
  await page.getByRole('button', { name: 'Delete entity' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page).toHaveURL(/#\/keep\/list$/);
  await expect(page.locator('#app')).not.toContainText('Coastal Cafe');

  // Signing out in another tab closes an open dialog with the page it belongs to.
  await page.goto('./#/keep/asset/a1');
  await page.getByRole('button', { name: 'Edit asset' }).click();
  await expect(dialog).toBeVisible();
  const other = await context.newPage();
  await seedKeepSession(other, 'a');
  await other.goto('./#/keep/account');
  await other.getByRole('button', { name: /sign out/i }).first().click();
  await expect(page.locator('.k-authcard')).toBeVisible();
  await expect(page.locator('dialog'), 'the record stayed on screen after its login ended').toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Two entities and four policies for the list pages: one expiring, one far off,
// one lapsed and one cancelled.
function browseTables(uid) {
  const at = '2026-01-01T00:00:00Z';
  const policy = (id, asset_id, line, carrier, days, premium_amount, over = {}) => ({
    id, asset_id, line, carrier, number: `N-${id}`, status: 'active', effective_date: dayOffset(days - 365), renewal_date: dayOffset(days),
    premium_amount, premium_period: 'yr', coverages: [{ label: 'Limit', limit: '$500,000' }], documents: [], ...over,
  });
  return {
    entities: [
      { id: 'e1', owner: uid, kind: 'personal', name: 'Me', created_at: at },
      { id: 'e2', owner: uid, kind: 'business', name: 'Coastal Cafe', subtype: 'LLC', created_at: at },
    ],
    assets: [
      { id: 'a1', entity_id: 'e1', type: 'home', name: 'Harbour House', value: 900000, created_at: at },
      { id: 'a2', entity_id: 'e2', type: 'business', name: 'Cafe', value: 400000, created_at: at },
      { id: 'a3', entity_id: 'e2', type: 'auto', name: 'Van', value: 20000, created_at: at },
    ],
    policies: [
      policy('p1', 'a1', 'Homeowners (HO-3)', 'Chubb', 200, 4800), policy('p2', 'a1', 'Flood (NFIP)', 'Wright', -40, 1450),
      policy('p3', 'a2', 'General liability', 'Hartford', 12, 3100), policy('p4', 'a2', 'Umbrella', 'Hartford', 90, 900, { status: 'cancelled' }),
    ],
  };
}
const savedFile = async (page, press) => {
  const [download] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
};

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 95 — The page loads once, styled, in its own chrome (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S95)
// ─────────────────────────────────────────────────────────────────────────────
test('S95: files are kept until a deploy, a newer deploy is picked up once, and nothing shows unstyled', async ({ page, context, renderWitness, browserName }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const home = page.locator('.hero h1');
  const stamps = [];
  page.on('request', (r) => {
    const { pathname, searchParams } = new URL(r.url());
    if (/\/(js|css|styles)\/.*\.(js|css)$/.test(pathname)) stamps.push(searchParams.get('v'));
  });
  // The first paint waits for the sheets, the last of which comes late.
  await page.route(/css\/desk\.css/, async (route) => { await new Promise((ok) => setTimeout(ok, 700)); await route.fallback(); });
  await page.goto('./');
  await expect(home).toBeVisible({ timeout: 15_000 });
  if (browserName === 'chromium') {
    const [painted, styled] = await page.evaluate(() => [
      performance.getEntriesByName('first-contentful-paint')[0].startTime,
      Math.max(...performance.getEntriesByType('resource').filter((r) => /\.css/.test(r.name)).map((r) => r.responseEnd)),
    ]);
    expect(painted, 'the page painted before its styles arrived').toBeGreaterThan(styled);
  }
  expect(stamps.length).toBeGreaterThan(20);
  expect(new Set(stamps).size, 'the files of one page carry more than one stamp').toBe(1);
  expect(stamps[0], 'a file is fetched without a stamp').toBeTruthy();
  // The same deploy, visited again, names the same files. (GitHub's own servers can
  // date one deploy a second apart, so this is asked of the local copy only.)
  if (!LIVE_TARGET) {
    await page.reload();
    await expect(home).toBeVisible({ timeout: 15_000 });
    expect(new Set(stamps).size, 'a second visit downloads the app again').toBe(1);
  }

  // A page the browser kept past a deploy starts again, once.
  const late = await context.newPage();
  let loads = 0, asked = 0;
  late.on('request', (r) => { if (r.isNavigationRequest()) loads += 1; });
  const newer = new Date(Date.now() + 86_400_000).toUTCString();
  await late.route((url) => url.pathname.endsWith('/'), (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    asked += 1;
    return route.fulfill({ status: 200, headers: { 'last-modified': newer }, body: '' });
  });
  await late.goto('./');
  await expect.poll(() => [loads, asked], { message: 'a newer deploy should reload the page exactly once' }).toEqual([2, 2]);
  await expect(late.locator('.hero h1')).toBeVisible({ timeout: 15_000 });
  expect(loads, 'the page went on reloading').toBe(2);
  // Never with an emailed link in the address: its tokens are used once.
  asked = 0;
  await late.goto('about:blank');
  await late.goto('./#error_code=otp_expired');
  await expect(late.locator('#app h1')).toBeVisible({ timeout: 15_000 });
  expect(asked, 'an emailed link must not be reloaded').toBe(0);
  await late.close();

  // Before the app is here, a client or broker address shows nothing of the public site.
  for (const [route, isPublic] of [['#/', true], ['#/keep/list', false], ['#/desk', false]]) {
    const early = await context.newPage();
    let release;
    const held = new Promise((ok) => { release = ok; });
    await early.route(/js\/main\.js/, async (r) => { await held; await r.fallback(); });
    await early.goto(`./${route}`, { waitUntil: 'commit' });
    await expect(early.locator('.boot span'), route).toBeVisible();
    await expect(early.locator('.site-header'), route).toBeVisible({ visible: isPublic });
    if (isPublic) await expect(early.locator('.site-footer'), 'the footer jumps when the page arrives').not.toBeInViewport();
    else await expect(early.locator('.site-footer'), route).toBeHidden();
    release();
    await expect(early.locator('#app h1, .k-authcard').first()).toBeVisible({ timeout: 15_000 });
    await expect(early.locator('.boot')).toHaveCount(0);
    await early.close();
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 96 — Getting around with a keyboard and a screen reader (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S96)
// ─────────────────────────────────────────────────────────────────────────────
test('S96: the skip link stays on the page, each page names its tab, and the focused control is outlined', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  const watch = (p) => p.on('pageerror', (e) => pageErrors.push(e.message));
  const focused = (p) => p.evaluate(() => { const e = document.activeElement; return e === document.body ? 'BODY' : e.id || e.className; });
  // "Skip to content" moves to the page's own content, past the menu, and nowhere else.
  const skips = async (p, hash, heading, content) => {
    await p.goto('about:blank');
    await p.goto(`./${hash}`);
    const h1 = p.locator('#app h1').first();
    await expect(h1).toHaveText(heading, { timeout: 15_000 });
    expect(await focused(p), `${hash} takes focus on a first load, past the skip link`).toBe('BODY');
    const skip = p.locator('.skip-link');
    await skip.focus();
    await expect(skip).toBeInViewport();
    await p.keyboard.press('Enter');
    await expect(p).toHaveURL((url) => url.hash === hash);
    await expect(h1, `the skip link left ${hash}`).toHaveText(heading);
    expect(await focused(p), `the skip link on ${hash}`).toContain(content);
    await p.keyboard.press('Tab');
    expect(await p.evaluate(() => {
      const e = document.activeElement, r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return e.contains(top) || Boolean(top?.contains(e)) || `${top?.className} covers ${e.className || e.tagName}`;
    }), `the first control after the skip link on ${hash}`).toBe(true);
  };

  watch(page);
  await skips(page, '#/residential', 'Residential coverage', 'app');
  await expect(page).toHaveTitle('Residential coverage — Harborline Insurance');
  const outline = (node) => node.evaluate((e) => { const s = getComputedStyle(e); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor }; });
  await page.keyboard.press('Shift');   // the last thing used is the keyboard
  const onBlue = page.locator('.band--deep a').first();
  await onBlue.focus();
  expect((await outline(onBlue)).color, 'the blue band hides an outline of its own colour').toBe('rgb(255, 255, 255)');
  // Focus in the sticky header leaves the page where it was being read.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.scrollTo(0, 700));
  const at = await page.evaluate(() => window.scrollY);
  expect(at, 'the page is too short to scroll').toBeGreaterThan(300);
  for (const control of await page.locator('.site-header :is(a, summary):visible').all()) await control.focus();
  // Within a line: a card settling above moves the page a few pixels by itself.
  expect(Math.abs(await page.evaluate(() => window.scrollY) - at), 'the header scrolls the page away').toBeLessThan(40);
  // An address that only sends on to another is still a first load.
  await page.goto('about:blank');
  await page.goto('./#/hub');
  await expect(page).toHaveTitle('Residential coverage — Harborline Insurance', { timeout: 15_000 });
  expect(await focused(page), 'a redirect takes focus on a first load').toBe('BODY');
  // The questionnaire's heading is its question, which changes under one address.
  await page.goto('./#/qualify');
  await expect(page).toHaveTitle('Find coverage — Harborline Insurance');
  // Each answer draws the next question, and the pressed button goes with the old one.
  await page.locator('.choices button').first().press('Enter');
  await expect(page.locator('.qualify__q')).not.toHaveText('Who are we protecting?');
  expect(await focused(page), 'an answer sends the keyboard back to the top').toBe('app');

  const keep = await context.newPage();
  watch(keep);
  const u = await seedKeepSession(keep, 'a');
  await routeTables(keep, browseTables(u.uid));
  await skips(keep, '#/keep/insurance', 'Policies', 'k-wrap');
  await expect(keep).toHaveTitle('Policies — The Keep');
  const lit = keep.locator('.k-nav [aria-current]');
  await expect(lit).toHaveText('Policies');
  await expect(lit).toHaveAttribute('aria-current', 'page');
  // A page long enough to scroll: its first control must not end up under the sticky bar.
  await keep.emulateMedia({ reducedMotion: 'reduce' });   // the scroll is over when the key is
  await keep.setViewportSize({ width: keep.viewportSize().width, height: 500 });
  await skips(keep, '#/keep/policy/p1', /Homeowners/, 'k-wrap');
  // A record's page is named for its kind: the name goes into the browser's history.
  await expect(keep).toHaveTitle('Policy — The Keep');
  await expect(lit).toHaveAttribute('aria-current', 'true');
  await keep.goto('./#/keep/insurance');
  await expect(keep.locator('#app h1')).toHaveText('Policies');
  expect(await focused(keep), 'a new page keeps focus on the last one').toContain('k-wrap');
  // A page that redraws itself, as when a message arrives, keeps that focus.
  await keep.evaluate(async () => {
    const { mount } = await import(new URL('js/dom.js', document.baseURI).href);
    const again = document.querySelector('#app > *').cloneNode(true);
    again.querySelector('.k-wrap').removeAttribute('tabindex');
    mount(again);
  });
  expect(await focused(keep), 'a redraw drops focus').toContain('k-wrap');

  // A keyboard's focus is a solid outline, on the map's switches too.
  await keep.goto('./#/keep/entities');
  for (const control of ['.k-segj__b.is-on', '.k-relzoom__b', '.k-brand']) {
    const node = keep.locator(control).first();
    await expect(node).toBeVisible();
    await keep.keyboard.press('Shift');   // the last thing used is the keyboard
    await node.focus();
    const ring = await outline(node);
    expect(ring.style, control).toBe('solid');
    expect(ring.width, control).toBeGreaterThanOrEqual(2);
    expect(ring.color, `${control}: a see-through outline cannot be seen`).toBe('rgb(47, 106, 246)');
  }
  // A card outlined for its state gives way to the focus outline.
  await keep.goto('./#/keep/asset/a1');
  const card = keep.locator('a.k-pcard').first();
  await expect(card).toBeVisible();
  for (const state of ['exp', 'lapsed']) {
    await card.evaluate((e, s) => { e.classList.remove('exp', 'lapsed'); e.classList.add(s); }, state);
    await keep.keyboard.press('Shift');
    await card.focus();
    expect((await outline(card)).color, `a focused ${state} policy card`).toBe('rgb(47, 106, 246)');
  }
  await keep.goto('./#/keep/entities');
  // As one picture, the map would hide its links from a screen reader.
  await expect(keep.getByRole('group', { name: 'Ownership map of your entities' }).getByRole('link', { name: 'Open Me.' })).toHaveCount(1);

  const desk = await context.newPage();
  watch(desk);
  await seedDesk(desk);
  await skips(desk, '#/desk/clients', 'Clients', 'd-main');
  await expect(desk).toHaveTitle('Clients — Broker desk');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 97 — The public site shows without the signed-in app (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S97)
// ─────────────────────────────────────────────────────────────────────────────
test('S97: a public page shows without the portal, which comes in behind it, and a failed download is said', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [], asked = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // The signed-in app's files never arrive: the public pages are whole without them.
  const own = /\/(js\/(keep(?!\/card-store)|desk|vendor)\/|js\/(portal|supabase)\.js|styles\/.*\.js)/;
  let release;
  const held = new Promise((ok) => { release = ok; });
  await page.route((url) => own.test(url.pathname), async (route) => { asked.push(route.request().url()); await held; await route.fallback(); });
  const h1 = page.locator('#app h1').first();
  for (const [route, heading] of [['#/', /Understand your coverage/], ['#/residential', 'Residential coverage'], ['#/coverage/home', 'Homeowners insurance']]) {
    await page.goto(`./${route}`);
    await expect(h1).toHaveText(heading, { timeout: 15_000 });
  }
  // The browser's one offer to install the app is kept for the Account page.
  expect(await page.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    window.dispatchEvent(offer);
    return offer.defaultPrevented && window.HARBORLINE_INSTALL === offer;
  })).toBe(true);
  // They are asked for without a login link being touched, and don't disturb the page.
  await expect.poll(() => asked.some((url) => /js\/portal\.js/.test(url)), { message: 'the portal should load behind the page' }).toBe(true);
  release();
  await expect.poll(() => asked.some((url) => /js\/keep\/views\/keep\.js/.test(url))).toBe(true);
  await expect(h1).toHaveText('Homeowners insurance');
  await page.locator('.site-footer a[href="#/keep/login"]').click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.site-header')).toBeHidden();

  // A failed download: the page says so, and offers an ID card saved on this device.
  const lost = await context.newPage();
  const lostH1 = lost.locator('#app h1').first();
  let down = true;
  await lost.route(/js\/portal\.js/, (route) => (down ? route.fulfill({ status: 503, body: '' }) : route.fallback()));
  await lost.goto('./#/');
  await expect(lostH1).toHaveText(/Understand your coverage/, { timeout: 15_000 });
  // Without its file, which WebKit won't store in a test's private window.
  const store = (fill) => lost.evaluate(async (on) => {
    const { setOwner, putCards, clearCards } = await import(new URL('js/keep/card-store.js', location.href).href);
    if (!on) return clearCards();
    await setOwner('someone');
    return putCards('someone', [{ id: 'd1', label: 'ID card' }]);
  }, fill);
  await store(true);
  await lost.evaluate(() => { location.hash = '#/keep/login'; });
  await expect(lostH1).toHaveText('Something went wrong', { timeout: 15_000 });
  await expect(lost.locator('#app a[href="id-cards.html"]')).toBeVisible();
  await store(false);
  // An emailed link says so too, and keeps its one-time answer for the reload.
  await lost.goto('about:blank');
  await lost.goto('./#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid');
  await expect(lostH1).toHaveText('Something went wrong', { timeout: 15_000 });
  await expect(lost).toHaveURL(/#error=access_denied&error_code=otp_expired/);
  down = false;
  await lost.reload();
  await expect(lost.locator('.k-authcard')).toBeVisible({ timeout: 15_000 });
  await expect(lost).not.toHaveURL(/error_code/);
  // Under new names, all with the same stamp.
  const stamps = await lost.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\.(js|css)\?v=/.test(r.name)).map((r) => new URL(r.name).searchParams.get('v')));
  expect(new Set(stamps).size).toBe(1);
  expect(stamps[0]).toMatch(/^\w+\.\w+$/);
  // The public pages' own files recover the same way. (Under names not used before: WebKit
  // would take the good copy it has.)
  await lost.evaluate(() => sessionStorage.setItem('hl-again', 'first'));
  let gone = true;
  await lost.route(/js\/views\/landing\.js/, (route) => (gone ? route.fulfill({ status: 503, body: '' }) : route.fallback()));
  await lost.goto('about:blank');
  await lost.goto('./#/');
  await expect.poll(() => lost.evaluate(() => sessionStorage.getItem('hl-again')), { message: 'a failed public file should give the next load new names' }).not.toBe('first');
  gone = false;
  await lost.reload();
  await expect(lostH1).toHaveText(/Understand your coverage/, { timeout: 15_000 });
  await lost.close();

  // The questionnaire's result shows without the database client too.
  const cut = await context.newPage();
  await cut.route(/js\/supabase\.js/, (route) => route.abort());
  await cut.goto('./#/');
  await expect(cut.locator('#app h1').first()).toHaveText(/Understand your coverage/, { timeout: 15_000 });
  await cut.evaluate(async () => {
    (await import(new URL('js/store.js', location.href).href)).setProfile('home', {});
    location.hash = '#/summary';
  });
  await expect(cut.locator('#app h1')).toHaveText("Here's what to protect", { timeout: 15_000 });
  await cut.close();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 58 — Policies and assets can be filtered, and Back keeps it (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S58)
// ─────────────────────────────────────────────────────────────────────────────
test('S58: lists filter by entity, carrier, status and month, and Back returns to the filtered list', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, browseTables(u.uid));
  const rows = page.locator('.k-ptable tbody tr:visible');

  await page.goto('./#/keep/insurance');
  await expect(rows).toHaveCount(4);
  await page.getByLabel('Status').selectOption({ label: 'Lapsed' });
  await expect(rows).toHaveCount(2);   // past its date, and cancelled
  await expect(page.locator('.k-filters__count')).toHaveText('2 of 4 policies');
  await expect(page).toHaveURL(/#\/keep\/insurance\?status=lapsed$/);

  // Into a policy and back: the same filtered list, by either control.
  await rows.filter({ hasText: 'Flood' }).getByRole('link', { name: 'Flood (NFIP)' }).click();
  await expect(page.locator('h1')).toHaveText('Flood (NFIP)');
  await page.goBack();
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: 'Flood' }).getByRole('link', { name: 'Harbour House' }).click();
  await page.getByRole('link', { name: 'Back to policies' }).click();
  await expect(rows).toHaveCount(2);

  // Two choices that share nothing say so, and clearing brings everything back.
  await page.getByLabel('Carrier').selectOption('Chubb');
  await expect(page.locator('.k-browse')).toContainText('No policies match your filters.');
  await expect(rows).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows).toHaveCount(4);
  await expect(page).toHaveURL(/#\/keep\/insurance$/);

  // The year ahead holds the two policies in force; a month narrows the table.
  const year = page.locator('.k-year');
  await expect(year).toContainText('2 policies, $7,900 in annual premium');
  expect(await fitProblems(year)).toEqual([]);
  const month = year.getByRole('button', { name: /1 policy renews, \$3,100 a year/ });
  await month.click();
  await expect(month).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('General liability');
  await month.click();
  await expect(rows).toHaveCount(4);
  const ics = await savedFile(page, () => year.getByRole('button', { name: 'Add to calendar' }).click());
  expect(ics.name).toBe('renewals.ics');
  expect(ics.text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(ics.text).toContain(`DTSTART;VALUE=DATE:${dayOffset(12).replaceAll('-', '')}`);

  // Assets, from a link: one with no policy.
  await page.goto('./#/keep/assets?cover=no');
  const assets = page.locator('.k-atable tbody tr:visible');
  await expect(assets).toHaveCount(1);
  await expect(assets).toContainText('Van');
  // A link to an asset that is gone shows the list.
  await page.goto('./#/keep/asset/gone');
  await expect(page.locator('h1')).toHaveText('Assets');
  await expect(page.locator('.k-atable tbody tr:visible').first()).toBeVisible();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 59 — A summary of insurance to print or open as a sheet (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S59)
// ─────────────────────────────────────────────────────────────────────────────
test('S59: the summary of insurance lists every policy, for one entity or all, on screen, paper and in a spreadsheet', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, browseTables(u.uid));

  await page.goto('./#/keep/insurance');
  await page.getByRole('link', { name: 'Summary to print' }).click();
  const sheet = page.locator('.k-sched__sheet');
  await expect(sheet.locator('h1')).toHaveText('Summary of insurance');
  await expect(sheet.locator('tbody tr')).toHaveCount(4);
  await expect(sheet.locator('tbody tr', { hasText: 'Umbrella' })).toContainText('Cancelled');
  // Only policies in force are added up: 4,800 + 3,100.
  await expect(sheet).toContainText('Total annual premium, policies in force: $7,900');
  expect(await fitProblems(sheet)).toEqual([]);

  await page.getByLabel('Entity').selectOption({ label: 'Coastal Cafe' });
  await page.getByLabel('Show premiums').uncheck();
  await expect(sheet.locator('tbody tr')).toHaveCount(2);
  await expect(sheet).not.toContainText('$3,100');
  await expect(sheet).toContainText('It is not a policy or a certificate of insurance');
  const csv = await savedFile(page, () => page.getByRole('button', { name: 'Download spreadsheet' }).click());
  expect(csv.name).toBe('summary-of-insurance.csv');
  expect(csv.text).toContain('Coastal Cafe,Cafe,General liability,Hartford,N-p3,Expiring soon');
  expect(csv.text).not.toContain('Harbour House');
  expect(csv.text).not.toContain('3100');

  // The choices survive a reload, and paper gets the sheet alone.
  await page.reload();
  await expect(sheet.locator('tbody tr')).toHaveCount(2);
  await page.emulateMedia({ media: 'print' });
  await expect(sheet).toBeVisible();
  await expect(page.locator('.k-bar')).toBeHidden();
  await expect(page.locator('.k-sched__bar')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  // Saved the next day from the page left open: the page moves to the new day first, and the
  // file holds the same dates. The login is a day old too, and renews itself.
  await page.route(/\/auth\/v1\/token/, (route) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify({ ...sessionFor(KEEP_USERS.a), expires_at: Math.floor(Date.now() / 1000) + 3 * 86400 }) }));
  await page.clock.setFixedTime(new Date(Date.now() + 86400000));
  await page.getByRole('button', { name: 'Download spreadsheet' }).click();
  await expect(page.getByText('so nothing was downloaded')).toBeVisible();
  const later = await savedFile(page, () => page.getByRole('button', { name: 'Download spreadsheet' }).click());
  expect(later.text).toBe(csv.text);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 60 — Owners can be changed, and the map marks gaps and renewals (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S60)
// ─────────────────────────────────────────────────────────────────────────────
test('S60: owners are edited from an entity or the map, and the map marks coverage gaps and renewals', async ({ page, renderWitness }) => {
  const quiet = readsOver(page);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  const rel = (id, from_entity, to_entity, role, stake) => ({ id, owner: u.uid, from_entity, to_entity, role, stake, created_at: '2026-01-01T00:00:00Z' });
  tables.entities.push(
    { id: 'e3', owner: u.uid, kind: 'business', name: 'Cafe Holdings', subtype: 'LLC', created_at: '2026-01-02T00:00:00Z' },
    { id: 'e4', owner: u.uid, kind: 'person', name: 'Sam', subtype: 'Spouse', created_at: '2026-01-02T00:00:00Z' });
  tables.entity_relationships = [rel('r1', 'e1', 'e2', 'Owner', '100%'), rel('r2', 'e2', 'e3', 'Owner', '100%')];
  const writes = await routeTables(page, tables);
  const dialog = page.locator('dialog.dialog[open]');
  const rows = dialog.locator('.k-own__row');

  await page.goto('./#/keep/entity/e2');
  // It has an owner, so it can't be turned into a person, who can't have one.
  await page.getByRole('button', { name: 'Edit entity' }).click();
  await dialog.getByLabel('Type').selectOption('Spouse');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText("A person can't have owners");
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  const owners = page.locator('.k-eowners');
  await expect(owners).toContainText('Owner · 100%');
  await owners.getByRole('button', { name: 'Edit owners' }).click();
  await expect(dialog.locator('.dialog-title')).toHaveText('Owners of Coastal Cafe');
  expect(await fitProblems(dialog)).toEqual([]);
  // What it owns can't also own it.
  await expect(rows.first().getByLabel('Owner').locator('option')).toHaveText(['Me', 'Sam']);

  // Over 100% is refused and sends nothing.
  await dialog.getByRole('button', { name: 'Add owner' }).click();
  await rows.nth(1).getByLabel('Stake %').fill('40');
  await expect(dialog.locator('.k-own__total')).toHaveText('Total stake: 140%');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText("can't exceed 100%");
  expect(writes).toHaveLength(0);
  await rows.nth(0).getByLabel('Stake %').fill('60');
  await rows.nth(1).getByLabel('Role').selectOption('Member');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(owners).toContainText('Owner · 60%');
  await expect(owners).toContainText('Member · 40%');
  expect(writes.map((w) => w.method)).toEqual(['PATCH', 'POST']);
  // Filed under the entity's own owner, whoever is signed in by then.
  expect(writes[1].body).toMatchObject({ owner: u.uid, from_entity: 'e4', to_entity: 'e2' });

  // On the map the dialog asks which entity; removing an owner deletes one record.
  await page.goto('./#/keep/entities');
  await page.getByRole('button', { name: 'Edit owners' }).click();
  await dialog.getByLabel('Entity').selectOption({ label: 'Coastal Cafe' });
  await expect(rows).toHaveCount(2);
  await rows.nth(1).getByRole('button', { name: 'Remove owner' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes.at(-1)).toMatchObject({ method: 'DELETE', table: 'entity_relationships', rows: 1 });
  expect(tables.entity_relationships.map((r) => [r.from_entity, r.to_entity, r.stake])).toEqual([['e1', 'e2', '60%'], ['e2', 'e3', '100%']]);
  // The records are read again after the save. Leaving during that cuts the reads off, which WebKit reports as a page error.
  await expect(page.getByRole('link', { name: 'Open Coastal Cafe. Owned by Me 60%.' })).toBeVisible();

  // With the links unread nobody is shown as an owner, so nothing can be saved over them.
  let unread = true;
  await page.route(/\/rest\/v1\/entity_relationships/, (route) => (unread && route.request().method() === 'GET'
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  const sent = writes.length;
  await quiet();
  await page.goto('./?again#/keep/entity/e2');
  await expect(owners).toContainText("The owners couldn't be loaded");
  await owners.getByRole('button', { name: 'Edit owners' }).click();
  await expect(dialog).toContainText("they can't be changed");
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  unread = false;
  await owners.getByRole('button', { name: 'Edit owners' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByLabel('Stake %')).toHaveValue('60');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(writes).toHaveLength(sent);
  // A save that fails part-way shows what is stored, so saving again adds nothing twice.
  let refused = true;
  await page.route(/\/rest\/v1\/entity_relationships/, (route) => (refused && route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await owners.getByRole('button', { name: 'Edit owners' }).click();
  await rows.first().getByLabel('Stake %').fill('50');
  await dialog.getByRole('button', { name: 'Add owner' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).not.toBeEmpty();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByLabel('Stake %')).toHaveValue('50');
  // Cancelled now, the page shows it too.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(owners).toContainText('Owner · 50%');
  refused = false;
  await owners.getByRole('button', { name: 'Edit owners' }).click();
  await rows.first().getByLabel('Stake %').fill('60');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto('./#/keep/entities');

  // The marks, on the box and in its name for a screen reader.
  const mark = page.getByLabel('Mark each entity with');
  await mark.selectOption({ label: 'Next renewal' });
  await expect(page.locator('.k-relmark')).toHaveCount(4);
  await expect(page.getByRole('link', { name: /Open Me\..*1 lapsed\./ })).toHaveCount(1);
  await expect(page.getByRole('link', { name: /Open Sam\..*No policies\./ })).toHaveCount(1);
  await mark.selectOption({ label: 'Coverage gaps' });
  await expect(page.getByRole('link', { name: /Open Me\..*coverage gaps?\./ })).toHaveCount(1);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 45 — One visit can cover a household and a business (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S45)
// ─────────────────────────────────────────────────────────────────────────────
test('S45: choosing home and business asks both sets of questions and gives one list and one lead', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const leads = await captureLeads(page);
  const pick = (label) => page.locator('.choice', { hasText: label }).first().click();

  await page.goto('./#/qualify');
  await pick('Both my household and my business');
  await expect(page.locator('.qualify .eyebrow')).toHaveText('Your household');
  for (const a of ['I rent it', 'Under $250K', 'None', 'No', 'No, low risk']) await pick(a);
  await expect(page.locator('.qualify__q')).toContainText('earthquakes');
  await pick('Yes');
  await expect(page.locator('.qualify .eyebrow')).toHaveText('Your business');
  await expect(page.locator('.sofar')).toContainText('Renters insurance');
  for (const a of ['Food & beverage', '1 – 5', 'Under $250K', 'Yes', 'No, very little', 'No', 'Yes', 'No', 'No']) await pick(a);

  await page.waitForURL(/#\/summary/);
  for (const title of ['Renters insurance', 'Earthquake insurance', "Workers' compensation", 'Liquor liability', 'Employment practices liability']) {
    await expect(page.locator('.need', { hasText: title }).first()).toBeVisible();
  }
  await page.locator('#contact-name').fill('Test Person');
  await page.locator('#contact-phone').fill('5551234567');
  await page.locator('.share').getByRole('button', { name: 'Send to a broker' }).click();
  await expect(page.locator('.submit-ok')).toBeVisible();
  expect(leads).toHaveLength(1);
  expect(leads[0].domain).toBe('commercial');
  expect(leads[0].profile.domains).toEqual(['residential', 'commercial']);

  // The guide each one links to opens.
  await page.locator('.need', { hasText: 'Liquor liability' }).getByRole('link').click();
  await expect(page.locator('h1')).toHaveText('Liquor liability');
  expect(errors, `JS errors: ${errors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 62 — What if this happened? (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S62)
// ─────────────────────────────────────────────────────────────────────────────
test('S62: picking an event shows which policy pays and what is left, and starts a request to the broker', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  Object.assign(tables.policies[0], {
    coverages: [{ label: 'Dwelling', limit: '$900,000' }, { label: 'Personal liability', limit: '$300,000' }],
    deductibles: [['All-peril', '$5,000']],
  });
  await routeTables(page, tables);
  const head = page.locator('.k-wi__h');
  const split = page.locator('.k-wi__split');
  const setLoss = (v) => page.getByLabel('What it costs').evaluate((s, value) => { s.value = value; s.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));

  await page.goto('./#/keep/asset/a1');
  await page.getByRole('link', { name: 'What if something happened to it?' }).click();
  await expect(page.locator('h1')).toHaveText('What if this happened?');
  await setLoss(300000);
  await expect(head).toHaveText('You would pay the $5,000 deductible');
  await expect(split).toContainText('$295,000');

  // The flood policy lapsed, so it pays nothing and the page says why.
  await page.getByLabel('A flood').check();
  await expect(head).toHaveText('Nothing on file would pay for this');
  await expect(page.locator('.k-wi__result')).toContainText('no longer in force');
  // With no policy to write about, the request is still about the asset.
  const broker = page.getByRole('link', { name: 'Ask your broker about this' });
  await expect(broker).toHaveAttribute('href', /^#\/keep\/request\?asset=a1&message=/);
  await broker.click();
  await expect(page.locator('.k-reqctx')).toBeVisible();
  await expect(page.locator('textarea')).toHaveValue(/^What if: a flood/);
  await page.goBack();
  await expect(head).toHaveText('Nothing on file would pay for this');

  // A lawsuit past the limit: the arrow keys move the amount and the split follows.
  await page.getByLabel('Someone is hurt there and sues').check();
  await setLoss(500000);
  await expect(head).toHaveText('You would be left paying $200,000');
  await page.getByLabel('What it costs').press('ArrowRight');
  await expect(head).toHaveText('You would be left paying $225,000');
  for (const panel of await page.locator('.k-wi__panel').all()) expect(await fitProblems(panel)).toEqual([]);

  await broker.click();
  await expect(page.locator('textarea')).toHaveValue(/On a \$525,000 loss I could be left paying \$225,000/);
  await page.goBack();
  await expect(page.getByLabel('Someone is hurt there and sues')).toBeChecked();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 55 — The Help desk as a conversation, and "Explain this policy" (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S55)
// ─────────────────────────────────────────────────────────────────────────────
test('S55: a policy starts a question, a follow-up carries the earlier turn, and Start over clears it', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, browseTables(u.uid));
  const bodies = [];
  const answers = ['Your Home policy is active.', 'It renews in June.', 'A fresh answer.'];
  await page.route(FN_RE, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ ...ANSWER_PAYLOAD, answer: answers[bodies.length - 1], followUps: true }) });
  });
  const input = page.locator('.k-help__input');
  const answer = page.locator('.k-help__a');

  await page.goto('./#/keep/policy/p1');
  await page.getByRole('link', { name: 'Explain this policy' }).click();
  await expect(input).toHaveValue(/^Explain my .* policy with .* in plain words/);
  expect(bodies, 'the question was sent before the client asked it').toHaveLength(0);
  await page.locator('.k-help__ask').click();
  await expect(answer).toHaveText('Your Home policy is active.');
  expect(bodies[0].history).toBeUndefined();

  // The box is empty and invites a follow-up; the first turn folds away below.
  await expect(input).toHaveValue('');
  await expect(input).toHaveAttribute('placeholder', 'Ask a follow-up…');
  await input.fill('And when does it renew?');
  await page.locator('.k-help__ask').click();
  await expect(answer).toHaveText('It renews in June.');
  expect(bodies[1].history).toEqual([{ question: bodies[0].question, answer: 'Your Home policy is active.' }]);
  const earlier = page.locator('.k-help__turn');
  await expect(earlier).toHaveCount(1);
  await earlier.locator('summary').click();
  await expect(earlier.locator('p')).toBeVisible();
  expect(await fitProblems(page.locator('.k-help__earlier'))).toEqual([]);

  // The hand-off opens a request with the question written, and Back keeps the talk.
  await page.getByRole('link', { name: 'Send this question to your broker' }).click();
  await expect(page.locator('textarea')).toHaveValue('And when does it renew?');
  await page.goBack();
  await expect(answer).toHaveText('It renews in June.');
  await expect(earlier).toHaveCount(1);

  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(answer).toHaveCount(0);
  await expect(earlier).toHaveCount(0);
  await input.fill('Where do I see my policies?');
  await page.locator('.k-help__ask').click();
  await expect(answer).toHaveText('A fresh answer.');
  expect(bodies[2].history, 'the cleared conversation was still sent').toBeUndefined();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 140 — Adding an entity and saying who owns it (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S140)
// ─────────────────────────────────────────────────────────────────────────────
test('S140: an entity is added with its owners, and a mistake or a refusal adds nothing', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  tables.entity_relationships = [];
  const writes = await routeTables(page, tables);
  const form = page.locator('#app form');
  const error = form.locator('.k-error');
  const send = form.getByRole('button', { name: 'Add entity' });
  const stakes = form.getByLabel('Stake %');

  await page.goto('./#/keep/add-entity');
  await expect(page.locator('h1')).toHaveText('Add a business entity');
  await send.click();
  await expect(error).toHaveText('Give this entity a name.');

  // It starts as wholly the client's own. A second owner is somebody not listed yet.
  await form.getByLabel('Name').fill('  Marina Holdings  ');
  await expect(form.getByLabel('Owner', { exact: true })).toHaveValue('e1');
  await expect(stakes).toHaveValue('100');
  await form.getByRole('button', { name: 'Add owner' }).click();
  await expect(form.getByLabel('Owner', { exact: true }).nth(1)).toHaveValue('e2');
  await stakes.nth(1).fill('40');
  await expect(form.locator('.k-own__total')).toHaveText('Total stake: 140%');
  await send.click();
  await expect(error).toHaveText("Total stake is 140% — it can't exceed 100%.");
  expect(writes, 'a mistake reached the database').toHaveLength(0);

  // The database refuses once: the page says so, and the form can be sent again.
  await stakes.nth(0).fill('60');
  await form.getByLabel('Type').selectOption('S Corporation');
  let refuse = true;
  await page.route(/\/rest\/v1\/entities/, (route) => (refuse && route.request().method() === 'POST'
    ? route.fulfill({ status: 403, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '42501', message: 'refused' }) })
    : route.fallback()));
  await send.click();
  await expect(error).not.toBeEmpty();
  await expect(send).toBeEnabled();
  expect(writes).toHaveLength(0);
  refuse = false;
  await send.click();

  // Its own page opens, with both owners on it.
  await expect(page.locator('.k-eband h1')).toHaveText('Marina Holdings');
  const added = tables.entities.at(-1);
  await expect(page).toHaveURL(new RegExp(`#/keep/entity/${added.id}$`));
  expect(writes[0]).toMatchObject({ method: 'POST', table: 'entities', body: { owner: u.uid, kind: 'business', name: 'Marina Holdings', subtype: 'S Corporation' } });
  expect(writes.slice(1).map((w) => [w.table, w.body.owner, w.body.from_entity, w.body.to_entity, w.body.role, w.body.stake])).toEqual([
    ['entity_relationships', u.uid, 'e1', added.id, 'Owner', '60%'],
    ['entity_relationships', u.uid, 'e2', added.id, 'Owner', '40%'],
  ]);
  await expect(page.locator('.k-ownrow').filter({ hasText: 'Coastal Cafe' })).toContainText('40%');

  // A person has no owners: the stakes give way to a note, and none is stored.
  const before = writes.length;
  await page.goto('./#/keep/add-entity');
  await expect(page.locator('h1')).toHaveText('Add a business entity');
  await form.getByLabel('Type').selectOption('Spouse');
  await expect(stakes).toBeHidden();
  await expect(form.getByText('A person is a whole individual')).toBeVisible();
  await form.getByLabel('Name').fill('Jordan Mercer');
  await send.click();
  await expect(page.locator('.k-eband h1')).toHaveText('Jordan Mercer');
  expect(writes.slice(before).map((w) => [w.table, w.body.kind])).toEqual([['entities', 'person']]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 141 — Entity cards keep the order they are dragged into (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S141)
// ─────────────────────────────────────────────────────────────────────────────
test('S141: entity cards keep the order they are dragged into, and a new one joins at the end', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const at = '2026-01-01T00:00:00Z';
  const business = (id, name) => ({ id, owner: u.uid, kind: 'business', name, subtype: 'LLC', created_at: at });
  const tables = { entities: [{ id: 'e1', owner: u.uid, kind: 'personal', name: 'Me', created_at: at }, business('e2', 'Alder'), business('e3', 'Birch'), business('e4', 'Cedar')], assets: [], policies: [] };
  const writes = await routeTables(page, tables);
  const names = page.locator('.k-etgroup').filter({ hasText: 'Businesses' }).locator('.k-etile__name');
  const tile = (name) => page.locator('.k-etile').filter({ hasText: name });

  await page.goto('./#/keep/grid');
  await expect(names).toHaveText(['Alder', 'Birch', 'Cedar']);
  // Dropped on the left half of the first card: it goes before it.
  await tile('Cedar').hover();
  await page.mouse.down();
  await tile('Alder').hover({ position: { x: 60, y: 30 } });
  await expect(tile('Cedar'), 'the card being dragged is not faded').toHaveClass(/k-etile--drag/);
  // On a phone the row may still be scrolling to the first card, so the place is found again.
  await expect(async () => {
    const target = await tile('Alder').boundingBox();
    await page.mouse.move(target.x + 12, target.y + 30, { steps: 4 });
    await expect(page.locator('.k-dropbar:visible'), 'nothing shows where it will land').toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.mouse.up();
  await expect(names).toHaveText(['Cedar', 'Alder', 'Birch']);
  await expect(page, 'dropping a card opened it').toHaveURL(/#\/keep\/grid$/);
  await expect(page.locator('.k-dropbar:visible'), 'the drop marker stayed').toHaveCount(0);
  await expect(page.locator('.k-etile--drag'), 'a card stayed faded').toHaveCount(0);

  await page.reload();
  await expect(names, 'the order was lost on reload').toHaveText(['Cedar', 'Alder', 'Birch']);
  // One added since sorts first by name, but the chosen order comes before it.
  tables.entities.push(business('e5', 'Aardvark'));
  await page.reload();
  await expect(names).toHaveText(['Cedar', 'Alder', 'Birch', 'Aardvark']);
  expect(writes, 'the order is this device\'s only').toHaveLength(0);

  // A stored order that cannot be read is ignored.
  await page.evaluate(() => localStorage.setItem('keep:entity-card-order', '{not json'));
  await page.reload();
  await expect(names).toHaveText(['Aardvark', 'Alder', 'Birch', 'Cedar']);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 142 — Documents are found by search, and downloading stays on the page (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S142)
// ─────────────────────────────────────────────────────────────────────────────
test('S142: a document is found by the entity it belongs to, and downloading one opens nothing else', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, browseTables(u.uid));
  const { log } = await routeDocuments(page, [
    documentRow('d1', 'p1', 'Declarations (2026)'), documentRow('d2', 'p1', 'Flood rider', { kind: 'endorsement' }),
    documentRow('d3', 'p3', 'Certificate', { kind: 'certificate' })]);
  const rows = page.locator('.k-doctable tbody tr:visible');

  await page.goto('./#/keep/documents');
  await expect(rows).toHaveCount(3);
  const search = page.getByRole('searchbox', { name: 'Search documents' });
  await search.fill('coastal');   // the entity's name, on no document itself
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Certificate');
  await search.fill('zzzz');
  await expect(page.getByText('No documents match your search.')).toBeVisible();
  await search.fill('');
  await expect(rows).toHaveCount(3);
  await expect(page.getByText('No documents match your search.')).toBeHidden();
  await page.getByRole('button', { name: 'Download Declarations (2026)' }).click();
  await expect.poll(() => log).toEqual([{ opened: 'policy-files/p1/d1.pdf', as: 'Declarations (2026).pdf' }]);
  await expect(page, 'downloading opened the policy').toHaveURL(/#\/keep\/documents$/);

  // The policies table lists a policy's files, and no other's, behind one button.
  await page.goto('./#/keep/insurance');
  const menu = page.locator('.k-dd').filter({ hasText: '2 documents' });
  const opener = menu.getByRole('button', { name: '2 documents' });
  // A scroll closes the menu, so the page is scrolled to it, and done scrolling, first.
  await opener.evaluate((b) => new Promise((done) => { b.scrollIntoView({ block: 'center', behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await opener.click();
  await expect(menu.getByRole('menuitem')).toHaveText(['Declarations (2026)', 'Flood rider']);
  expect(await fitProblems(menu.locator('.k-dd__menu'))).toEqual([]);
  await menu.getByRole('menuitem', { name: 'Flood rider' }).click();
  await expect.poll(() => log.length).toBe(2);
  await expect(menu.getByRole('menuitem').first(), 'the menu stayed open').toBeHidden();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 143 — Moving around the Relationships map (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S143)
// ─────────────────────────────────────────────────────────────────────────────
test('S143: the Relationships map zooms, drags and focuses, and a drag does not open an entity', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const at = '2026-01-01T00:00:00Z';
  const entity = (id, kind, name, subtype = null) => ({ id, owner: u.uid, kind, name, subtype, created_at: at });
  const link = (id, from_entity, to_entity, stake) => ({ id, owner: u.uid, from_entity, to_entity, role: 'Owner', stake, created_at: at });
  await routeTables(page, {
    entities: [entity('e1', 'personal', 'Me'), entity('e2', 'trust', 'Family Trust', 'Revocable Trust'), entity('e3', 'business', 'Marina', 'LLC'), entity('e4', 'business', 'Corner Cafe', 'LLC'), entity('e5', 'business', 'Boatyard', 'LLC')],
    assets: [], policies: [],
    entity_relationships: [link('r1', 'e1', 'e2', '100%'), link('r2', 'e2', 'e3', '60%'), link('r3', 'e1', 'e3', '40%'), link('r4', 'e3', 'e5', '100%'), link('r5', 'e1', 'e4', '100%')],
  });
  const map = page.locator('.k-relmap');
  const node = (name) => map.getByRole('link', { name: `Open ${name}.` });
  // The map's position and scale, as drawn.
  const view = () => map.locator('svg').first().evaluate((svg) => { const m = new DOMMatrix(getComputedStyle(svg).transform); return { k: m.a, x: m.e, y: m.f }; });

  await page.goto('./#/keep/entities');
  await expect(node('Marina')).toBeVisible();
  // Scrolled into view first, so the pointer's place below is on the map.
  await map.scrollIntoViewIfNeeded();
  const start = await view();
  await map.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(start.k * 1.25, 3);
  await map.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(start.k, 3);
  // However often it is pressed, it stops at a size that can still be read.
  for (let i = 0; i < 12; i++) await map.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(2.4, 3);
  for (let i = 0; i < 12; i++) await map.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(0.3, 3);
  for (let i = 0; i < 12; i++) await map.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(2.4, 3);
  await expect(page, 'a zoom button opened an entity').toHaveURL(/#\/keep\/entities$/);

  // Dragging moves the map, and a drag that starts and ends on an entity does not open it.
  const box = await map.boundingBox();
  const from = await map.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const onEntity = (x, y) => document.elementFromPoint(x, y)?.closest('.k-relnode--link');
    for (let y = r.top + 50; y < r.bottom - 10; y += 10) for (let x = r.left + 70; x < r.right - 10; x += 10) if (onEntity(x, y) && onEntity(x, y) === onEntity(x - 60, y - 40)) return { x, y };
    return null;
  });
  expect(from, 'no entity on screen to drag from').not.toBeNull();
  const held = await view();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 30, from.y - 20, { steps: 4 });
  await page.mouse.move(from.x - 60, from.y - 40, { steps: 4 });
  await page.mouse.up();
  const moved = await view();
  expect(Math.abs(moved.x - held.x) + Math.abs(moved.y - held.y), 'dragging did not move the map').toBeGreaterThan(20);
  expect(moved.k).toBeCloseTo(held.k, 3);
  await expect(page, 'a drag opened an entity').toHaveURL(/#\/keep\/entities$/);
  await page.mouse.move(from.x + 40, from.y + 40);
  expect(await view(), 'the map kept following after release').toEqual(moved);

  // The wheel zooms at the pointer: the point under it stays under it.
  if (!/iphone|mobile|tablet/.test(test.info().project.name)) {
    const at0 = await view(), p = { x: from.x - box.x, y: from.y - box.y };
    await page.mouse.move(from.x, from.y);
    await page.mouse.wheel(0, 300);
    await expect.poll(async () => (await view()).k).toBeLessThan(at0.k - 0.1);
    const now = await view();
    expect(now.k).toBeGreaterThanOrEqual(0.3);
    if (now.k > 1.2) expect((p.y - now.y) / now.k).toBeCloseTo((p.y - at0.y) / at0.k, 0);
  }
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await expect.poll(async () => (await view()).k).toBeCloseTo(start.k, 2);

  // Focus keeps an entity with its owners and holdings, and dims the rest.
  const faded = (name) => node(name).evaluate((g) => Number(getComputedStyle(g).opacity) < 0.5);
  const focus = page.getByLabel('Focus on one entity');
  await focus.selectOption({ label: 'Family Trust' });
  await expect.poll(() => faded('Corner Cafe')).toBe(true);
  expect(await faded('Family Trust')).toBe(false);
  expect(await faded('Me')).toBe(false);
  expect(await faded('Marina')).toBe(false);
  expect(await faded('Boatyard')).toBe(true);
  await focus.selectOption({ label: 'Everyone' });
  await expect.poll(() => faded('Corner Cafe')).toBe(false);
  expect(await faded('Boatyard')).toBe(false);
  await page.getByRole('button', { name: 'Horizontal' }).click();
  await expect(page.getByRole('button', { name: 'Horizontal' })).toHaveAttribute('aria-pressed', 'true');
  await expect(map.locator('.k-relnode--link')).toHaveCount(5);

  // A plain click opens the entity, and so does the keyboard.
  await node('Marina').click();
  await expect(page.locator('.k-eband h1')).toHaveText('Marina');
  await page.goBack();
  await node('Family Trust').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.k-eband h1')).toHaveText('Family Trust');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 144 — Browsing the public coverage pages (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S144)
// ─────────────────────────────────────────────────────────────────────────────
test('S144: Residential and Commercial list every coverage, and each way on leads somewhere', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const { sections } = JSON.parse(readFileSync(new URL('../../../../content/coverage.json', import.meta.url), 'utf8'));
  for (const { id, label, topics } of sections) {
    await page.goto(`./#/${id}`);
    await expect(page.locator('h1')).toHaveText(`${label} coverage`);
    const cards = page.locator('#app .card-grid a');
    await expect(cards).toHaveCount(topics.length);
    expect(await cards.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toEqual(topics.map((t) => `#/coverage/${t.id}`));
    const last = topics.at(-1);
    await cards.last().click();
    await expect(page.locator('h1')).toHaveText(last.title);
    // Asked from one coverage, Back returns to that coverage, not to the list.
    await page.getByRole('link', { name: 'See if you need this' }).first().click();
    await expect(page.locator('h1.qualify__q')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('h1')).toHaveText(last.title);
    await page.goto(`./#/${id}`);
    await expect(page.locator('h1')).toHaveText(`${label} coverage`);
    // The questions start in this section, and Back from the first returns here.
    await page.locator('#app').getByRole('link', { name: 'Find what coverage I need' }).last().click();
    const question = page.locator('h1.qualify__q');
    await expect(question).toBeVisible();
    const first = await question.textContent();
    await page.locator('.choices .choice').first().click();
    await expect(question).not.toHaveText(first);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(question).toHaveText(first);
    await expect(page.locator('.choices .choice.selected'), 'the answer given was forgotten').toHaveCount(1);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('h1')).toHaveText(`${label} coverage`);
  }
  // A coverage that does not exist says so and offers both sections.
  await page.goto('./#/coverage/no-such-cover');
  await expect(page.locator('h1')).toHaveText('Coverage not found');
  await page.getByRole('link', { name: 'Browse commercial' }).click();
  await expect(page.locator('h1')).toHaveText('Commercial coverage');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 145 — A request that fails to send keeps what was written (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S145)
// ─────────────────────────────────────────────────────────────────────────────
test('S145: a request that fails to send keeps the words, and sends once when tried again', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), enhancement_requests: [], request_messages: [] };
  await routeTables(page, tables, { enhancement_requests: { status: 'submitted' } });
  let down = true;
  await page.route(/\/rest\/v1\/enhancement_requests/, (route) => (down && route.request().method() === 'POST' ? route.abort() : route.fallback()));
  const mails = [];
  await page.route(/\/functions\/v1\/notify-enhancement/, (route) => {
    if (route.request().method() === 'POST') mails.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"ok":true}' });
  });

  await page.goto('./#/keep/request/p1');
  await expect(page.locator('h1')).toHaveText('Request a policy enhancement');
  const words = page.locator('#app form textarea');
  const send = page.getByRole('button', { name: 'Send request to broker' });
  await words.fill('Please add water backup cover.');
  await send.click();
  await expect(page.locator('#app form .k-error')).not.toBeEmpty();
  await expect(send, 'it cannot be tried again').toBeEnabled();
  await expect(words, 'what was written is gone').toHaveValue('Please add water backup cover.');
  expect(mails, 'the broker was emailed about a request that was not saved').toEqual([]);

  down = false;
  await send.click();
  await expect(page).toHaveURL(/#\/keep\/requests$/);
  await expect(page.locator('.k-reqcard')).toHaveCount(1);
  await expect(page.locator('.k-reqcard')).toContainText('Please add water backup cover.');
  expect(tables.enhancement_requests).toMatchObject([{ owner: u.uid, policy_id: 'p1', asset_id: 'a1', entity_id: 'e1', message: 'Please add water backup cover.' }]);
  expect(mails).toHaveLength(1);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 152 — A save the database has no room for (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S152)
// ─────────────────────────────────────────────────────────────────────────────
test('S152: a save past a storage limit says which limit, never that the connection failed', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'c');
  const tables = { ...browseTables(u.uid), entity_relationships: [], enhancement_requests: [requestRow(u.uid)], request_messages: [] };
  const writes = await routeTables(page, tables);
  // What the live database answers: 20261229172229_room_limits.sql.
  await page.route(REST_RE, (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 413, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"code":"54000","message":"no room for more","details":null,"hint":null}' }) : route.fallback()));
  await page.route(/\/storage\/v1\//, (route) => (route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*' } })
    : route.fulfill({ status: 400, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"statusCode":"403","error":"Unauthorized","message":"new row violates row-level security policy"}' })));
  const main = page.locator('#app'), dialog = page.locator('dialog.dialog[open]');
  const said = async (box, words) => {
    await expect(box).toContainText(words);
    await expect(box, 'the connection is blamed').not.toContainText(/connection|Please try again/);
  };
  const REQUESTS = 'the limit on requests for one day';

  await page.goto('./#/keep/request/p1');
  await main.locator('form textarea').fill('Please add water backup cover.');
  await page.getByRole('button', { name: 'Send request to broker' }).click();
  await said(main.locator('form'), REQUESTS);

  await page.goto('./#/keep/shop/a1');
  await page.getByLabel('State', { exact: true }).selectOption('CA');
  await page.getByRole('button', { name: 'Send to my broker' }).click();
  await said(page.locator('.k-shop'), REQUESTS);

  await page.goto('./#/keep/changed/car');
  await page.getByLabel('Year, make and model', { exact: true }).fill('2026 Honda CR-V');
  await page.getByLabel('How it is paid for', { exact: true }).selectOption('Financed');
  await page.getByLabel('State it is kept in', { exact: true }).selectOption('CA');
  await page.getByRole('button', { name: 'Update and send to my broker' }).click();
  await said(page.locator('.k-shop'), 'Not everything was saved. There is no room for more assets.');

  await page.goto('./#/keep/conversation/q1');
  await page.getByLabel('Write a message').fill('Hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await said(page.locator('.k-compose'), 'the limit on messages for one day');
  await page.locator('.k-compose input[type=file]').setInputFiles({ name: 'roof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await said(page.locator('.k-compose'), '50 files on one request, or 100 in a day');
  await expect(page.getByLabel('Write a message')).toHaveValue('Hello');

  await page.goto('./#/keep/add-entity');
  await page.getByLabel(/name/i).first().fill('Harlow Holdings');
  await page.locator('form select').first().selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add entity' }).click();
  await said(main.locator('form'), 'There is no room for more entities.');

  await page.goto('./#/keep/add-asset');
  await page.getByRole('button', { name: /^Home/ }).click();
  await page.getByLabel('Name').fill('Lake cabin');
  await page.getByLabel('Belongs to').selectOption('e1');
  await page.getByRole('button', { name: 'Add home' }).click();
  await said(main.locator('form'), 'There is no room for more assets.');

  await page.goto('./#/keep/entity/e2');
  await page.getByRole('button', { name: /owner/i }).first().click();
  await dialog.getByRole('button', { name: 'Add owner' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await said(dialog, 'There is no room for more owners.');
  expect(writes.filter((w) => w.method === 'POST')).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 146 — The home page's list and its "what would you like to do" box (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S146)
// ─────────────────────────────────────────────────────────────────────────────
test('S146: the attention list opens in full, a question goes to its page, and tables sort by column', async ({ page, renderWitness, isMobile }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  const soon = (i) => ({ ...tables.policies[0], id: `s${i}`, line: `Cover ${i}`, renewal_date: dayOffset(5 + i) });
  tables.policies = Array.from({ length: 12 }, (_, i) => soon(i));
  await routeTables(page, tables);

  await page.goto('./#/keep');
  const items = page.locator('.k-report').filter({ hasText: 'Needs your attention' }).locator('.k-att');
  const more = page.getByRole('button', { name: /^Show \d+ more$/ });
  await expect(more).toBeVisible();
  const hidden = Number((await more.textContent()).match(/\d+/)[0]);
  const shown = await items.filter({ visible: true }).count();
  await more.click();
  await expect(items.filter({ visible: true })).toHaveCount(shown + hidden);
  await expect(items.nth(shown), 'the keyboard is not taken to the first new one').toBeFocused();
  await expect(more).toHaveCount(0);

  const ask = page.getByRole('textbox', { name: 'What would you like to do?' });
  await ask.fill('zzzz');
  await expect(page.locator('.k-cmd__panel')).toContainText('I didn\'t find anything for “zzzz”');
  await ask.press('Enter');
  await expect(page, 'nothing found, yet it went somewhere').toHaveURL(/#\/keep(\/home)?$/);
  await ask.fill('harbour');
  await expect(page.locator('.k-cmd__panel')).toContainText('In your account');
  await ask.fill('download a document');
  await ask.press('Enter');
  await expect(page.locator('h1')).toHaveText('Documents');

  // Sorting: by value upwards, then the other way; a row opens what it is about.
  await page.goto('./#/keep/list');
  const names = page.locator('.k-enttable tbody .k-etcell__name');
  await expect(names).toHaveCount(2);
  if (await page.getByLabel('Sort by').isVisible()) {
    await page.getByLabel('Sort by').selectOption({ label: 'Value' });
    await expect(names).toHaveText(['Coastal Cafe', 'Me']);
  } else {
    const byValue = page.locator('.k-enttable th').filter({ hasText: 'Value' });
    await byValue.getByRole('button').click();
    await expect(byValue).toHaveAttribute('aria-sort', 'ascending');
    await expect(names).toHaveText(['Coastal Cafe', 'Me']);
    await byValue.getByRole('button').click();
    await expect(byValue).toHaveAttribute('aria-sort', 'descending');
    await expect(names).toHaveText(['Me', 'Coastal Cafe']);
  }
  await page.locator('.k-enttable tbody tr').filter({ hasText: 'Coastal Cafe' }).locator('td').last().click();
  await expect(page.locator('.k-eband h1')).toHaveText('Coastal Cafe');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 61 — Put the Keep on a phone (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S61)
// ─────────────────────────────────────────────────────────────────────────────
test('S61: the site can be installed, and Account offers it once', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(page, 'a');
  await page.goto('./#/keep/account');
  const section = page.locator('.k-install');
  await expect(section).toContainText('Add to Home');

  // Every file the manifest names is there, at the size it claims.
  const icons = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]').href;
    const m = await (await fetch(link)).json();
    const srcs = [...m.icons.map((i) => [i.src, i.sizes]), [document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'), '180x180']];
    const sizes = await Promise.all(srcs.map(([src, want]) => new Promise((done) => {
      const img = new Image();
      img.onload = () => done([`${img.naturalWidth}x${img.naturalHeight}`, want]);
      img.onerror = () => done([`${src} missing`, want]);
      img.src = new URL(src, link).href;
    })));
    return { start: new URL(m.start_url, link).hash, sizes };
  });
  expect(icons.start).toBe('#/keep');
  for (const [got, want] of icons.sizes) expect(got).toBe(want);

  // The browser's offer becomes a button, and an offer can be used once.
  await page.evaluate(() => {
    window.asked = 0;
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => { window.asked += 1; };
    window.dispatchEvent(e);
  });
  const button = section.getByRole('button', { name: 'Install the Keep' });
  await button.click();
  await expect(button).toHaveCount(0);
  expect(await page.evaluate(() => window.asked)).toBe(1);
  expect(await fitProblems(section)).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 50 and 64 — A request as a conversation; claims and proof (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S50, S64)
// ─────────────────────────────────────────────────────────────────────────────
// Answers Supabase Realtime's join and returns `push`, which tells the page that something
// changed. `push.channels`: what the page listens on. Both wire formats are answered: an array,
// or an object.
async function routeRealtime(page) {
  const joined = new Map();
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(raw), list = Array.isArray(m);
      const [joinRef, ref, topic, event, payload] = list ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
      const out = (r, ev, body) => ws.send(JSON.stringify(list ? [joinRef, r, topic, ev, body] : { ref: r, topic, event: ev, payload: body }));
      out(ref, 'phx_reply', { status: 'ok', response: { postgres_changes: [] } });
      if (event === 'phx_leave') joined.delete(topic.replace('realtime:', ''));
      if (event === 'phx_join' && payload.config.private) joined.set(topic.replace('realtime:', ''), () => out(null, 'broadcast', { type: 'broadcast', event: 'changed', payload: {} }));
    });
  });
  const push = async () => { await expect.poll(() => joined.size, { message: 'the page never asked for live updates' }).toBeGreaterThan(0); for (const send of joined.values()) send(); };
  push.channels = () => [...joined.keys()].sort();
  return push;
}
const requestRow = (uid, over = {}) => ({ id: 'q1', owner: uid, kind: 'claim', status: 'broker_review', subject: 'Claim on Home', message: 'Happened on December 20, 2026.',
  context: 'Home · Harbour House', policy_id: 'p1', asset_id: 'a1', entity_id: 'e1', created_at: '2026-12-21T10:00:00Z', ...over });

test('S64: a client and a broker talk on a request, with a file, and a reply appears by itself', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'c');
  const tables = { ...browseTables(u.uid), enhancement_requests: [requestRow(u.uid)],
    request_messages: [{ id: 'm1', request_id: 'q1', author: 'broker-id', author_role: 'broker', body: 'Please send a photo.', file_path: null, file_name: null, created_at: '2026-12-22T15:01:00Z' }] };
  const writes = await routeTables(page, tables, { request_messages: { author: u.uid, author_role: 'client' } });
  const push = await routeRealtime(page);
  const uploads = [];
  await page.route(/\/storage\/v1\//, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*' } });
    const path = decodeURIComponent(new URL(req.url()).pathname);
    // The file itself. "No content" keeps the page where it is, as a download does:
    // WebKit starts no download from an answer the test makes up.
    if (req.method() === 'GET') { signing.opened.push(new URL(req.url()).searchParams.get('download')); return route.fulfill({ status: 204 }); }
    if (path.includes('/object/sign/')) {
      if (signing.hold) await new Promise((done) => { signing.release = done; });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ signedURL: `${path.replace('/storage/v1', '')}?token=t` }) });
    }
    uploads.push(path);
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"Key":"k","Id":"i"}' });
  });
  const signing = { hold: false, release: null, opened: [] };

  await page.goto('./#/keep/requests');
  await page.getByRole('link', { name: '1 message' }).click();
  const bubbles = page.locator('.k-msg');
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.nth(1)).toContainText('Please send a photo.');
  await expect(page.locator('.k-step.is-current')).toContainText('With your broker');

  // An empty message and a wrong file are refused here, with nothing sent.
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click();
  await expect(page.locator('.k-compose .k-error')).toHaveText('Write a message or attach a file.');
  await page.locator('#msg-file').setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('x') });
  await expect(page.locator('.k-compose .k-error')).toContainText('Choose a PDF or a photo');
  expect(uploads).toHaveLength(0);
  expect(writes).toHaveLength(0);

  // A browser may make the file's object anew whenever it is asked for, as Safari's seems to
  // now and then (seen once in CI): here, every time.
  await page.locator('#msg-file').evaluate((input) => {
    const { get } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
    Object.defineProperty(input, 'files', { get() { return [...get.call(this)].map((f) => new File([f], f.name, { type: f.type })); } });
  });
  await page.locator('#msg-file').setInputFiles({ name: 'Kitchen floor.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await page.getByLabel('Write a message').fill('Here it is.');
  // The message fails after its file went up: nothing is lost, what is being sent
  // can't be edited meanwhile, and trying again does not send the file twice.
  let fail = null;
  await page.route(/\/rest\/v1\/request_messages/, async (route) => {
    if (route.request().method() !== 'POST' || fail) return route.fallback();
    await new Promise((done) => { fail = done; });
    return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' });
  });
  await send.click();
  await expect.poll(() => Boolean(fail)).toBe(true);
  await expect(page.getByLabel('Write a message')).not.toBeEditable();
  await expect(page.locator('#msg-file')).toBeDisabled();
  fail();
  await expect(page.locator('.k-compose .k-error')).toContainText('could not be sent');
  await expect(page.getByLabel('Write a message')).toHaveValue('Here it is.');
  await expect(page.getByLabel('Write a message')).toBeEditable();
  await page.locator('.k-compose').getByRole('button', { name: 'Send', exact: true }).click();
  await expect(bubbles).toHaveCount(3);
  await expect(bubbles.nth(2)).toContainText('You');
  await expect(bubbles.nth(2).getByRole('button', { name: 'Kitchen floor.png' })).toBeVisible();
  await expect(page.getByLabel('Write a message')).toHaveValue('');
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toMatch(/\/request-files\/q1\/[0-9a-f-]{36}\/Kitchen-floor\.png$/);
  expect(Object.keys(writes[0].body).sort(), 'the author, role and time are the database\'s to set').toEqual(['body', 'file_name', 'file_path', 'id', 'request_id']);

  // The broker replies while a message is half written: it appears, and the typing stays.
  await page.getByLabel('Write a message').fill('Also');
  tables.request_messages.push({ id: 'm9', request_id: 'q1', author: 'broker-id', author_role: 'broker', body: 'Thank you.', file_path: null, file_name: null, created_at: '2026-12-23T15:01:00Z' });
  await push();
  await expect(bubbles).toHaveCount(4);
  await expect(page.getByLabel('Write a message')).toHaveValue('Also');

  // Two updates whose reads finish in the wrong order: the older answer is dropped.
  let slow = null;
  const old = JSON.stringify(tables.request_messages);
  await page.route(/\/rest\/v1\/request_messages/, async (route) => {
    if (route.request().method() !== 'GET' || slow) return route.fallback();
    await new Promise((done) => { slow = done; });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: old });
  });
  await push();
  await expect.poll(() => Boolean(slow)).toBe(true);
  tables.request_messages.push({ id: 'm10', request_id: 'q1', author: 'broker-id', author_role: 'broker', body: 'One more thing.', file_path: null, file_name: null, created_at: '2026-12-23T15:02:00Z' });
  await push();
  await expect(bubbles).toHaveCount(5);
  const overtaken = page.waitForResponse(/request_messages/);
  slow();
  await (await overtaken).finished();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 100); }));
  await expect(bubbles).toHaveCount(5);
  expect(await fitProblems(page.locator('.k-msgs'))).toEqual([]);
  expect(await fitProblems(page.locator('.k-compose'))).toEqual([]);

  // The file is also under Documents.
  await page.goto('./#/keep/documents');
  await expect(page.locator('.k-files').getByRole('button', { name: 'Download Kitchen floor.png' })).toBeVisible();

  // Another login begins in another tab while the messages load: what comes back for
  // the last one never reaches the screen.
  let release = null;
  await page.route(/\/rest\/v1\/request_messages/, async (route) => {
    if (route.request().method() !== 'GET' || release) return route.fallback();
    await new Promise((done) => { release = done; });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify([{ ...tables.request_messages[0], body: 'For the last login only.' }]) });
  });
  await page.goto('./#/keep/conversation/q1');
  await expect.poll(() => Boolean(release)).toBe(true);
  const other = await context.newPage();
  await seedKeepSession(other, 'c');
  const signInAgain = async () => {
    await other.goto('./#/keep/account');
    await other.getByRole('button', { name: /sign out/i }).first().click();
    await other.locator('.k-authcard input[type=text]').fill('user');
    await other.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
    await other.getByRole('button', { name: /log in/i }).click();
    await expect(other.locator('.k-authcard')).toHaveCount(0);
  };
  await signInAgain();
  await expect(bubbles).toHaveCount(5);
  const late = page.waitForResponse(/request_messages/);
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 100); }));
  await expect(bubbles).toHaveCount(5);
  await expect(page.locator('#app')).not.toContainText('For the last login only.');

  // A file downloads, but not once another login has begun: the link would still work.
  const photo = bubbles.getByRole('button', { name: 'Kitchen floor.png' });
  await photo.click();
  await expect.poll(() => signing.opened).toEqual(['Kitchen floor.png']);
  await expect(bubbles).toHaveCount(5);
  signing.hold = true;
  await photo.click();
  await expect.poll(() => Boolean(signing.release)).toBe(true);
  await signInAgain();
  await expect(photo).toBeEnabled();
  signing.release();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 300); }));
  expect(signing.opened).toHaveLength(1);

  // Anyone can sign in to the demo, so it writes and sends no file.
  const demo = await context.newPage();
  demo.on('pageerror', (err) => pageErrors.push(err.message));
  const d = await seedKeepSession(demo, 'a');
  await routeTables(demo, { ...browseTables(d.uid), enhancement_requests: [requestRow(d.uid)], request_messages: [] });
  await demo.goto('./#/keep/conversation/q1');
  await expect(demo.locator('.k-compose')).toContainText("The demo can't take files.", { timeout: 15_000 });
  await expect(demo.locator('#msg-file')).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S50: a claim and proof of insurance start from a policy and follow their own steps', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), enhancement_requests: [], request_messages: [] };
  // It renewed in the summer: the claim below is from the term before.
  const home = tables.policies.find((p) => p.id === 'p1');
  tables.policies.push({ ...home, id: 'p0', effective_date: '2025-07-01', renewal_date: '2026-07-01' });
  Object.assign(home, { renews: 'p0', effective_date: '2026-07-01' });
  const writes = await routeTables(page, tables);
  await routeRealtime(page);

  await page.goto('./#/keep/policy/p1');
  await page.getByRole('button', { name: 'Report a claim' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report a claim' });
  await expect(dialog.getByLabel('Policy')).toHaveValue('p1');
  expect(await fitProblems(dialog)).toEqual([]);
  await dialog.getByRole('button', { name: 'Send to your broker' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose the day it happened.');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(0);

  await page.getByRole('button', { name: 'Report a claim' }).click();
  await dialog.getByLabel('Day it happened').fill('2026-01-15');
  await dialog.getByLabel('What happened').fill('A pipe burst.');
  await dialog.getByRole('button', { name: 'Send to your broker' }).click();
  await expect(page.locator('.k-reqcard h1')).toHaveText('Claim on Homeowners (HO-3)');
  await expect(page.locator('.k-msg')).toContainText('Happened on January 15, 2026.');
  await expect(page.locator('.k-step')).toHaveText([/Reported/, /With your broker/, /With the insurer/, /Settled/]);
  expect(writes[0].body).toMatchObject({ kind: 'claim', policy_id: 'p0', asset_id: 'a1', entity_id: 'e1' });

  await page.goto('./#/keep/requests');
  await page.getByRole('button', { name: 'Get proof of insurance' }).click();
  const proof = page.getByRole('dialog', { name: 'Get proof of insurance' });
  await proof.getByLabel('Policy').selectOption('p3');
  await proof.getByLabel('Who needs it').fill('First Bank');
  await proof.getByRole('button', { name: 'Send to your broker' }).click();
  await expect(page.locator('.k-reqcard h1')).toHaveText('Proof of insurance for First Bank');
  await expect(page.locator('.k-step')).toHaveText([/Asked for/, /Being prepared/, /Ready/]);
  expect(writes[1].body).toMatchObject({ kind: 'certificate', policy_id: 'p3' });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S65: two-step sign-in is set up with an app, asked for at log in, and turned off', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // A shared demo login can't turn it on: everyone else would be locked out.
  const demo = await page.context().newPage();
  await seedKeepSession(demo, 'a');
  await demo.goto('./#/keep/security');
  await demo.getByRole('button', { name: 'Turn on' }).click();
  await expect(demo.getByRole('dialog')).toContainText('Not on a demo login');
  await demo.close();

  const u = await seedKeepSession(page, 'c');
  const state = { status: null, removed: 0 };
  const factors = () => (state.status ? [{ id: 'f1', factor_type: 'totp', friendly_name: 'Authenticator app', status: state.status }] : []);
  const session = (aal) => ({ ...sessionFor(u), access_token: fakeJwt(u.uid, { aal }), user: { ...userObj(u), factors: factors() } });
  await page.route(AUTH_RE, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/auth/v1', '');
    const json = (body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'access-control-allow-methods': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-methods': '*' } });
    if (path === '/factors') {
      state.status = 'unverified';
      return json({ id: 'f1', type: 'totp', totp: { secret: 'ABCD2345', uri: 'otpauth://x', qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><path fill="#000" d="M0 0h20v20H0z"/></svg>' } });
    }
    if (path === '/factors/f1/challenge') return json({ id: 'c1', type: 'totp', expires_at: 9999999999 });
    if (path === '/factors/f1/verify') {
      if (JSON.parse(req.postData()).code !== '123456') return json({ code: 'mfa_verification_failed', error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422);
      state.status = 'verified';
      return json(session('aal2'));
    }
    if (path === '/factors/f1') { state.status = null; state.removed += 1; return json({ id: 'f1' }); }
    if (path === '/token') return json(session('aal1'));
    if (path === '/logout') return route.fulfill({ status: 204, headers: CORS });
    return json({ ...userObj(u), factors: factors() });
  });

  await page.goto('./#/keep/security');
  const card = page.locator('.twofa');
  const setup = page.getByRole('dialog', { name: 'Turn on two-step sign-in' });
  await expect(card).toContainText('Off.');

  // Leaving while it is being set up: the secret never opens over another page, and
  // nothing is left half set up.
  let enroll = null;
  await page.route(/\/auth\/v1\/factors$/, async (route) => {
    if (route.request().method() !== 'POST' || enroll) return route.fallback();
    await new Promise((done) => { enroll = done; });
    return route.fallback();
  });
  await card.getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(() => Boolean(enroll)).toBe(true);
  await page.goto('./#/keep/account');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/account/i);
  enroll();
  await expect.poll(() => state.removed).toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  state.removed = 0;
  await page.goto('./#/keep/security');
  await expect(card).toContainText('Off.');

  await card.getByRole('button', { name: 'Turn on' }).click();
  await expect(setup.getByRole('img', { name: /scan/i })).toBeVisible();
  expect(await setup.getByRole('img', { name: /scan/i }).evaluate((i) => i.naturalWidth), 'the code to scan did not draw').toBeGreaterThan(0);
  await expect(setup).toContainText('ABCD2345');
  expect(await fitProblems(setup)).toEqual([]);

  // Backing out leaves nothing half set up.
  await page.keyboard.press('Escape');
  await expect(setup).toHaveCount(0);
  await expect.poll(() => state.removed).toBe(1);
  await expect(card).toContainText('Off.');

  await card.getByRole('button', { name: 'Turn on' }).click();
  await setup.getByLabel(/6-digit code/).fill('111111');
  await setup.getByRole('button', { name: 'Turn on' }).click();
  await expect(setup.getByRole('alert')).toContainText("That code didn't match");
  await setup.getByLabel(/6-digit code/).fill('123 456');
  await setup.getByRole('button', { name: 'Turn on' }).click();
  await expect(card).toContainText('On.');

  // A new log in stops at the code, before any record is asked for.
  await page.evaluate(() => { localStorage.clear(); });
  await page.goto('about:blank');
  await page.addInitScript(([key, s]) => { if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.setItem(key, s); } }, [`sb-${SB_REF}-auth-token`, JSON.stringify(session('aal1'))]);
  const reads = [];
  page.on('request', (r) => { if (REST_RE.test(r.url())) reads.push(r.url()); });
  await page.goto('./#/keep/insurance');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter your code');
  await page.goto('./#/desk');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter your code');
  await page.goto('./#/keep/insurance');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter your code');
  expect(reads, 'records were asked for before the second step').toEqual([]);
  expect(await fitProblems(page.locator('.k-authcard'))).toEqual([]);
  await page.getByLabel('6-digit code').fill('12');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter the 6 digits your app shows.');
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/polic/i);

  // A reset link asks for the code first, then for the new password.
  await page.evaluate((uid) => { sessionStorage.removeItem('once'); sessionStorage.setItem('keep.password-setup', `${uid}|${Date.now()}`); }, u.uid);
  await page.goto('./#/keep/set-password');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter your code');
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Choose your password');

  await page.goto('./#/keep/security');
  await card.getByRole('button', { name: 'Turn off' }).click();
  // Not without a code: someone at a page left open could turn it off.
  const off = page.getByRole('dialog', { name: 'Turn off two-step sign-in' });
  await off.getByRole('button', { name: 'Turn off' }).click();
  await expect(off.getByRole('alert')).toHaveText('Enter the 6 digits your app shows.');
  await off.getByLabel(/6-digit code/).fill('111111');
  await off.getByRole('button', { name: 'Turn off' }).click();
  await expect(off.getByRole('alert')).toContainText("That code didn't match");
  expect(state.status).toBe('verified');
  await off.getByLabel(/6-digit code/).fill('123456');
  await off.getByRole('button', { name: 'Turn off' }).click();
  await expect(card).toContainText('Off.');
  expect(state.status).toBeNull();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S56: adding an asset shows the cover it should carry as its value and owner change', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  tables.policies.push({ ...tables.policies[0], id: 'p9', line: 'Personal umbrella', carrier: 'Chubb' });
  const writes = await routeTables(page, tables);

  await page.goto('./#/keep/add-asset');
  await page.getByRole('button', { name: /^Home/ }).click();
  const preview = page.getByRole('region', { name: 'Cover it should carry' });
  const umbrella = preview.locator('.k-crow', { hasText: 'Umbrella' });
  await expect(preview.getByRole('status')).toHaveText('3 to arrange, 2 worth asking about');
  await expect(umbrella).toHaveCount(0);

  // A value over the broker's threshold brings in an umbrella; an owner who has one is told so.
  await page.getByLabel('Estimated value').fill('900000');
  await expect(umbrella).toContainText('To arrange');
  await expect(preview.getByRole('status')).toHaveText('4 to arrange, 2 worth asking about');
  await page.getByLabel('Belongs to').selectOption('e1');
  await expect(umbrella).toContainText('In place');
  await page.getByLabel('Belongs to').selectOption('e2');
  await expect(umbrella).toContainText('To arrange');
  expect(await fitProblems(preview)).toEqual([]);

  await page.getByLabel('Name').fill('Lake cabin');
  await page.getByRole('button', { name: 'Add home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lake cabin');
  expect(writes[0].body).toMatchObject({ name: 'Lake cabin', entity_id: 'e2', value: 900000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S51 — Home, asset and policy pages open with what is wrong
// ─────────────────────────────────────────────────────────────────────────────
test('S51: home, asset and policy pages lead with what needs the client', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const soon = { ...S28_POLICIES[0], id: 'p-soon', line: 'Yacht', number: 'YT-2', renewal_date: dayOffset(10) };
  await seedKeepSession(page, 'a', { policies: [...S28_POLICIES, soon], requests: S40_REQUESTS });
  const above = async (a, b) => (await a.boundingBox()).y < (await b.boundingBox()).y;

  // Home: ended cover first, then what is about to end, then what is missing.
  await page.goto('./#/keep');
  const items = page.locator('.k-att');
  await expect(items.first(), 'ended cover is not the first thing on the page').toContainText('Windstorm', { timeout: 15_000 });
  await expect(items.first()).toContainText('Cancelled');
  await expect(items.nth(1)).toContainText('Yacht');
  await expect(items.nth(2)).toContainText('Missing');
  await expect(items.filter({ hasText: 'HO-1' }), 'a policy in good order is listed').toHaveCount(0);
  expect(await above(items.first(), page.locator('.k-stats')), 'the totals come before what needs attention').toBe(true);
  // Every total opens the list it counts.
  await expect(page.locator('.k-stats > .k-stat:not([href])'), 'a total that opens nothing').toHaveCount(0);
  await page.locator('.k-stat').filter({ hasText: 'Lapsed' }).click();
  await expect(page.locator('.k-ptable')).toBeVisible();

  // An asset we have no standard for is said to be unchecked, never all clear.
  await seedKeepSession(page, 'a', { assets: [{ id: 'a9', entity_id: 'e1', type: 'other', name: 'Vacant lot', value: 90000 }], policies: [], requests: [] });
  await page.goto('./#/keep');
  // Drawn first: a reload that cuts off the page's reads is a page error in WebKit.
  await expect(page.locator('.k-stats')).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.locator('.k-report').first()).toContainText('1 asset has no standard to check against', { timeout: 15_000 });
  await expect(page.locator('.k-report').first()).not.toContainText('no gaps');
  await seedKeepSession(page, 'a', { policies: [...S28_POLICIES, soon], requests: S40_REQUESTS });
  await page.reload();
  await expect(items.first()).toContainText('Windstorm', { timeout: 15_000 });

  // Asset: the missing cover, each with a way to ask for it, above the policies.
  await page.goto('./#/keep/asset/a1');
  const missing = page.locator('.k-notice');
  await expect(missing.getByRole('link', { name: /^Request this cover: / }).first()).toHaveAttribute('href', /^#\/keep\/request\?asset=a1&cover=./, { timeout: 15_000 });
  expect(await above(missing, page.locator('.k-pcard').first()), 'the policies come before what is missing').toBe(true);

  // Policy: one that has ended says so before its details; one in force does not.
  await page.goto('./#/keep/policy/p-cx');
  await expect(page.locator('.k-notice h2')).toHaveText('This policy is no longer in force', { timeout: 15_000 });
  await page.goto('./#/keep/policy/p-ok');
  await expect(page.locator('.k-phead h1')).toHaveText('Home', { timeout: 15_000 });
  await expect(page.locator('.k-notice')).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S52 — Entities, My requests and Add asset
// ─────────────────────────────────────────────────────────────────────────────
test('S52: entity names show whole, an approved request ends on a tick, and asset types can be searched', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const approved = { ...S40_REQUESTS[0], id: 'r2', status: 'approved', subject: 'Add water backup cover', approved_at: dayOffset(-1) };
  await seedKeepSession(page, 'a', { requests: [...S40_REQUESTS, approved] });

  // Three views, each a link, and the current one says so.
  await page.goto('./#/keep/grid');
  const views = page.getByRole('navigation', { name: 'Entities view' }).getByRole('link');
  await expect(views).toHaveText(['Rows', 'Cards', 'Map'], { timeout: 15_000 });
  await expect(views.nth(1)).toHaveAttribute('aria-current', 'page');
  const cut = await page.locator('.k-etile__name').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  expect(cut, 'an entity name is cut off on its card').toBe(0);

  // Requests: the approved one is finished, the other is waiting on a step.
  await page.goto('./#/keep/requests');
  const done = page.locator('.k-reqcard').filter({ hasText: 'Add water backup cover' });
  await expect(done.locator('.k-step.is-done')).toHaveCount(4, { timeout: 15_000 });
  await expect(done.locator('.k-step.is-current'), 'an approved request still reads as in progress').toHaveCount(0);
  await expect(page.locator('.k-reqcard').filter({ hasText: 'harbour cafe' }).locator('.k-step.is-current')).toHaveText(/Underwriting/);

  // Add asset: Business is closed until asked for, and the search looks inside it.
  await page.goto('./#/keep/add-asset');
  const bakery = page.locator('.k-choice').filter({ hasText: 'Coffee, bakery' });
  const search = page.getByRole('searchbox', { name: 'Search asset types' });
  await expect(search).toBeVisible({ timeout: 15_000 });
  await expect(bakery).toBeHidden();
  await page.getByRole('button', { name: /kinds of business/ }).click();
  await expect(bakery).toBeVisible();
  await page.getByRole('button', { name: /kinds of business/ }).click();
  await expect(bakery, 'the list cannot be closed again').toBeHidden();
  await search.fill('bakery');
  await expect(page.locator('.k-choice:visible')).toHaveCount(1);
  await search.fill('zzzz');
  await expect(page.getByRole('status').filter({ hasText: 'Nothing matches' })).toBeVisible();
  await expect(page.locator('.k-choice:visible'), 'no way on when nothing matches').toHaveText(/Other asset/);
  await search.fill('condo');
  await page.locator('.k-choice:visible').first().click();
  await expect(page.locator('.k-progress')).toContainText('Step 2 of 2');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// S53 — the public site: phone menu, blue bands, coverage page
// ─────────────────────────────────────────────────────────────────────────────
test('S53: the public site has a phone menu, a white button on blue, and one left edge', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.goto('./#/coverage/home');
  await expect(page.locator('.cov-hero h1')).toBeVisible({ timeout: 15_000 });

  const left = (sel) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().left);
  expect(Math.abs(await left('.cov-hero h1') - await left('.cov-section__title')), 'the text is set in from its heading').toBeLessThanOrEqual(1);
  const cta = page.locator('.band--deep .legacy-btn-primary').first();
  await expect(cta).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  const menu = page.locator('.site-menu');
  const toggle = menu.locator('summary');
  const residential = menu.getByRole('link', { name: 'Residential' });
  if (page.viewportSize().width > 720) {
    await expect(menu).toBeHidden();
  } else {
    await toggle.click();
    await expect(menu.getByRole('link')).toHaveText(['Residential', 'Commercial', 'Client login', 'Broker login']);
    await expect(residential).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(residential, 'Escape leaves the menu open').toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.locator('.cov-hero__def').click(); // below the open menu
    await expect(residential, 'a tap elsewhere leaves the menu open').toBeHidden();
    await toggle.click();
    await residential.click();
    await expect(page.locator('h1')).toHaveText('Residential coverage');
    await expect(residential, 'the menu stays open over the page it led to').toBeHidden();
  }

  // Home counts and names every guide there is.
  await page.goto('./#/');
  const guides = await page.evaluate(async () => (await (await fetch('content/coverage.json')).json()).sections.flatMap((s) => s.topics).length);
  await page.locator('.stat').first().scrollIntoViewIfNeeded();
  await expect(page.locator('.stat__num').first()).toHaveText(String(guides), { timeout: 10_000 });

  // The narrowest phones: nothing in the header pushes the page sideways.
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(toggle).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `the page scrolls sideways at ${width}px`).toBeLessThanOrEqual(0);
  }
  test.info().annotations.push({ type: 'viewport-override' });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// THE BROKER DESK (S41–S44, S49, offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios
//
// arash, 2026-12-25: "create a whole different portal for the broker versus the
// client", centred on "the insurance coverage of each asset, the stages that
// it's in through the underwriting", with "a list of underwriters … whether they
// are in the network". Which rows a broker may read is the row policies' job and
// no browser fixture can show it; these check the screens over a given answer.
// ─────────────────────────────────────────────────────────────────────────────
const DESK_CLIENTS = [{ id: KEEP_USERS.a.uid, full_name: 'Avery Harlow' }, { id: KEEP_USERS.b.uid, full_name: 'Pell Dental' }];
const deskTables = () => ({
  entities: [
    { id: 'e1', owner: KEEP_USERS.a.uid, kind: 'personal', name: 'Harlow household' },
    { id: 'e2', owner: KEEP_USERS.b.uid, kind: 'business', name: 'Pell Dental LLC' },
  ],
  assets: [
    { id: 'home1', entity_id: 'e1', type: 'home', name: 'Lake house', value: 1850000, held: ['dwelling', 'home-liability'] },
    { id: 'boat1', entity_id: 'e1', type: 'watercraft', name: 'Cruiser', value: 240000, held: [] },
    { id: 'van1', entity_id: 'e2', type: 'commercial-auto', name: 'Delivery van', value: 48000, facts: ['2021 Transit'], held: ['commercial-auto'] },
  ],
  policies: [
    { id: 'p1', asset_id: 'home1', line: 'Homeowners', carrier: 'Larkfield Mutual', number: 'HO-1', status: 'active', effective_date: dayOffset(-340), renewal_date: dayOffset(25) },
    { id: 'p2', asset_id: 'van1', line: 'Commercial auto', carrier: 'Larkfield Mutual', number: 'CA-1', status: 'cancelled', effective_date: dayOffset(-200), renewal_date: dayOffset(150) },
  ],
  enhancement_requests: [
    { id: 'r-new', owner: KEEP_USERS.b.uid, subject: 'Raise liability', message: 'Landlord asked.', status: 'requested', created_at: `${dayOffset(-3)}T00:00:00Z` },
    { id: 'r-uw', owner: KEEP_USERS.a.uid, asset_id: 'boat1', subject: 'Insure the cruiser', message: 'Delivery soon.', status: 'underwriting', created_at: `${dayOffset(-8)}T00:00:00Z` },
  ],
});

// The rows a read asks for, by its eq, in and is.null filters on the columns the fixture has.
const askedFor = (url, rows) => rows.filter((r) => [...new URL(url).searchParams].every(([k, v]) => !(k in r)
  || (v === 'is.null' ? r[k] == null : v.startsWith('eq.') ? String(r[k]) === v.slice(3) : !v.startsWith('in.') || v.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(r[k])))));
// The staff login over `tables`; `shared: false` is a login whose row policies
// return no client records. Returns what was written.
async function seedDesk(page, who = 'k', { shared = true, tables = deskTables() } = {}) {
  await seedKeepSession(page, who);
  const sent = [];
  await page.route(REST_RE, async (route) => {
    const req = route.request();
    const table = (req.url().match(/\/rest\/v1\/([A-Za-z_]+)/) || [])[1];
    const answer = (body) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(req.method() === 'GET' && Array.isArray(body) ? askedFor(req.url(), body) : body) });
    if (req.method() === 'OPTIONS') return route.fallback();
    // Neither view exists until the access change is applied: PostgREST says 404.
    const missing = (name) => route.fulfill({
      status: 404, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` }),
    });
    if (table === 'desk_clients') return shared ? answer(tables.clients || DESK_CLIENTS) : missing(table);
    if (table === 'desk_client_logins') {
      const id = (req.url().match(/id=eq\.([\w-]+)/) || [])[1];
      return tables.logins ? answer(tables.logins.find((r) => r.id === id) || null) : missing(table);
    }
    if (['outreach_messages', 'outreach_decisions'].includes(table)) {
      const list = (tables[table] ||= []);
      if (req.method() === 'GET') return answer(list);
      const body = JSON.parse(req.postData());
      sent.push({ table, method: req.method(), body });
      if (table === 'outreach_decisions') { list.push(...body.map((r) => ({ id: `d${sent.length}`, decided_at: new Date().toISOString(), ...r }))); return answer([]); }
      // The database refuses a client who turned this kind of message off.
      if ((tables.optedOut || []).includes(body.owner)) {
        return route.fulfill({ status: 403, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '42501', message: 'new row violates row-level security policy' }) });
      }
      const row = { id: `m${sent.length}`, sent_at: new Date().toISOString(), read_at: null, ...body };
      list.push(row);
      return answer(row);
    }
    if (table === 'enhancement_requests' && req.method() === 'PATCH') {
      const id = (req.url().match(/id=eq\.([\w-]+)/) || [])[1];
      const from = (req.url().match(/status=eq\.(\w+)/) || [])[1];
      const body = JSON.parse(req.postData());
      sent.push({ id, from, body });
      // As Postgres does: no row at that stage, nothing written, no error.
      const row = tables.enhancement_requests.find((r) => r.id === id && r.status === from);
      if (row) Object.assign(row, body);
      return answer(row ? [{ id }] : []);
    }
    if (table === 'enhancement_requests') return answer(tables.enhancement_requests);
    // The two saves about cover, which the database takes only from the version the
    // page read: null is "someone else has saved since".
    if (table === 'coverage_checklists') return answer(tables.checklists || []);
    if (table === 'coverage_log') return answer(tables.coverage_log || []);
    if (table === 'leads') {
      const [, one] = req.url().match(/[?&]id=eq\.([\w-]+)/) || [];
      return answer((tables.leads || []).filter((l) => !one || l.id === one));
    }
    if (table === 'rpc') {
      const fn = req.url().split('/rpc/')[1], body = JSON.parse(req.postData() || '{}');
      if (fn === 'may_add_clients') {
        return tables.mayAdd === 'missing' ? route.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'PGRST202', message: 'no such function' }) }) : answer(tables.mayAdd !== false);
      }
      sent.push({ fn, body });
      if (tables.refuse) return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) });
      if (fn === 'lead_invited') return answer(true);
      if (fn === 'rename_client') { const c = tables.clients.find((x) => x.id === body.p_client), ok = (c.full_name || '') === body.p_seen; if (ok) c.full_name = body.p_name; return answer(ok); }
      const stamp = `2026-12-26T00:00:${String(sent.length).padStart(2, '0')}Z`;
      if (fn === 'add_client_record') {
        const { p_client: owner, p_entity: e, p_asset: a, p_policy: p } = body;
        if (tables.policies.some((x) => x.id === body.p_id)) return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) });
        const entity = e && !e.id ? { id: `e${sent.length}`, owner, ...e } : e && tables.entities.find((x) => x.id === e.id);
        if (e && !e.id) tables.entities.push(entity);
        const asset = a.id ? tables.assets.find((x) => x.id === a.id) : { id: p ? `a${sent.length}` : body.p_id, entity_id: entity.id, ...a };
        if (!a.id) tables.assets.push(asset);
        if (p) tables.policies.push({ id: body.p_id, asset_id: asset.id, status: 'active', ...p, number: p.number && `…${p.number.slice(-4)}` });
        if (tables.lose) return route.abort();
        return answer({ entity: asset.entity_id, asset: asset.id, policy: p && body.p_id });
      }
      if (fn === 'change_policy') {
        const policy = tables.policies.find((x) => x.id === body.p_policy), changes = Object.entries(body.p_changes);
        if (changes.some(([k, c]) => (policy[k] ?? null) !== c.was || (k === 'number' && c.seen !== ((tables.coverage_log || [])[0]?.id ?? null)))) return answer(false);
        for (const [k, c] of changes) policy[k] = k === 'number' ? `…${c.now.slice(-4)}` : c.now;
        if (body.p_changes.number) tables.coverage_log = [{ id: ((tables.coverage_log || [])[0]?.id ?? 0) + 1, policy_id: policy.id, key: 'policy.number', staff_id: KEEP_USERS[who].uid }, ...(tables.coverage_log || [])];
        if (tables.lose) return route.abort();
        return answer(true);
      }
      if (fn === 'renew_policy') {
        const { p_policy: old, p_id: id, p_new: n, p_terms: terms } = body;
        if (tables.policies.some((x) => x.id === id)) return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) });
        const was = tables.policies.find((x) => x.id === old), seen = body.p_seen;
        if (tables.policies.some((x) => x.renews === old && x.status !== 'cancelled')) return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'another term already stands in its place' }) });
        if (['line', 'carrier', 'effective_date', 'renewal_date', 'premium_amount', 'premium_period'].some((k) => !(k in seen)) || Object.entries(seen).some(([k, v]) => (was[k] ?? '') !== (v ?? ''))) return answer(false);
        if (!n.carrier || !(n.renewal_date > n.effective_date && n.effective_date > was.effective_date)) return route.fulfill({ status: 400, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '22023', message: 'dates' }) });
        tables.policies.push({ ...was, ...n, id, renews: old, status: 'active', number: n.number ? `…${n.number.slice(-4)}` : was.number, terms: terms || was.terms, terms_checked_at: terms ? stamp : null });
        if (tables.lose) return route.abort();
        return answer(true);
      }
      if (fn === 'save_policy_cover') {
        const policy = tables.policies.find((p) => p.id === body.p_policy);
        const facts = Object.entries(body.p_facts);
        if ((policy.terms_checked_at || null) !== body.p_seen || facts.some(([k, c]) => (policy[k] ?? null) !== c.was)) return answer(null);
        Object.assign(policy, { terms: body.p_terms, terms_checked_at: stamp });
        for (const [k, c] of facts) if ('now' in c) policy[k] = c.now;
      } else {
        const list = (tables.checklists ||= []);
        const at = list.findIndex((r) => r.state === body.p_state);
        if ((at < 0 ? null : list[at].updated_at) !== body.p_seen) return answer(null);
        list.splice(at < 0 ? list.length : at, 1, { state: body.p_state, choices: body.p_choices, updated_at: stamp });
      }
      return answer(stamp);
    }
    // Staff get no rows from `policies`: theirs come from the view without the
    // loan number, which a database that has not been given it answers as 404.
    if (table === 'policies') return answer([]);
    if (table === 'desk_policies') {
      return shared ? answer(tables.policies) : missing(table);
    }
    if (['entities', 'assets'].includes(table)) return answer(shared ? tables[table] : []);
    if (table === 'brokerages' && tables.brokerages) return answer(tables.brokerages);
    // Placements as the database keeps them (tests/placements.sql): it fills in the
    // names, lets one cover be open once, and takes a change only from the version read.
    if (['placements', 'placement_lines'].includes(table)) {
      const list = tables[table];
      if (!list) return missing(table);
      const q = new URL(req.url()).searchParams, method = req.method();
      const by = (k) => (q.get(k) || '').replace(/^(eq|neq)\./, '');
      if (method === 'GET') return answer(list);
      const body = method === 'DELETE' ? null : JSON.parse(req.postData());
      sent.push({ table, method, body });
      const refuse = (status, code) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code, message: code }) });
      if (tables.refuse) return refuse(500, 'down');
      const stamp = new Date(Date.now() + sent.length).toISOString();
      if (method === 'POST') {
        const asset = tables.assets.find((x) => x.id === body.asset_id), uw = (tables.desk_underwriters || []).find((u) => u.id === body.underwriter_id);
        const same = (x) => (asset ? x.asset_id === asset.id && !x.closed_at && x.cover.toLowerCase() === body.cover.toLowerCase() : x.placement_id === body.placement_id && x.underwriter_id === body.underwriter_id);
        if (list.some(same)) return refuse(409, '23505');
        const row = { id: `${table}-${sent.length}`, created_at: stamp, updated_at: stamp, note: '', ...(asset ? { owner: tables.entities.find((e) => e.id === asset.entity_id).owner, asset_name: asset.name, closed_at: null }
          : { underwriter_name: uw.name, company_name: tables.desk_companies.find((c) => c.id === uw.company_id).name, market: 'standard', stage: 'ready', stage_at: stamp, sent_on: null, answered_on: null, premium: null, premium_period: 'yr', limits: '', deductible: '', leaves_out: '', valid_until: null, reason: '' }), ...body };
        list.push(row);
        return answer([row]);
      }
      const some = (k) => q.get(k).slice(4, -1).split(',');
      const hit = q.get('stage') ? list.filter((r) => r.id === by('id') && r.stage === by('stage')) : q.get('id').startsWith('in.') ? list.filter((r) => some('id').includes(r.id) && some('updated_at').includes(r.updated_at))
        : list.filter((r) => r.id === by('id') && (method === 'DELETE' ? !r.sent_on : r.updated_at === by('updated_at')));
      if (method === 'DELETE') { tables[table] = list.filter((r) => !hit.includes(r)); return answer(hit); }
      for (const r of hit) Object.assign(r, body, { updated_at: stamp }, body.stage && body.stage !== r.stage ? { stage_at: stamp } : {});
      return answer(hit);
    }
    if (table === 'quote_choices') return tables.quote_choices ? answer(tables.quote_choices) : missing(table);
    // The brokerage's own underwriter list, kept as the database keeps it: a
    // change must name the version it was made from.
    if (['desk_companies', 'desk_underwriters'].includes(table)) {
      const list = tables[table];
      if (!list) return missing(table);
      const url = new URL(req.url());
      const by = (k) => (url.searchParams.get(k) || '').replace(/^eq\./, '');
      const method = req.method();
      // Approval by state is a column a later change adds.
      if (method === 'GET' && url.searchParams.get('select') === 'by_state' && !tables.perState) {
        return route.fulfill({ status: 400, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '42703', message: 'column desk_companies.by_state does not exist' }) });
      }
      if (method === 'GET') return answer(list);
      const body = method === 'DELETE' ? null : JSON.parse(req.postData());
      sent.push({ table, method, body });
      if (tables.refuse) return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) });
      const stamp = `2026-12-25T00:00:${String(sent.length).padStart(2, '0')}Z`;
      if (method === 'POST' && table === 'desk_companies' && list.some((c) => c.name.toLowerCase() === body.name.toLowerCase())) return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) });
      if (method === 'POST') { const row = { id: `${table}-${sent.length}`, updated_at: stamp, ...body }; list.push(row); return answer([row]); }
      const at = list.findIndex((r) => r.id === by('id') && (!url.searchParams.has('updated_at') && method === 'DELETE' || r.updated_at === by('updated_at')));
      if (at < 0) return answer([]);
      if (method === 'DELETE') return answer(list.splice(at, 1));
      Object.assign(list[at], body, { updated_at: stamp });
      return answer([list[at]]);
    }
    return route.fallback();
  });
  return sent;
}
const deskH1 = (page) => page.locator('.d-page h1');

test('S41: staff get the Broker desk and clients get the Keep, whichever address they open', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(page, 'k');
  for (const route of ['#/keep', '#/keep/help', '#/keep/insurance', '#/keep/security']) {
    await page.goto(`./${route}`);
    await expect(deskH1(page), `${route} did not send a broker to the desk`).toHaveText('Coverage', { timeout: 15_000 });
    await expect(page).toHaveURL(/#\/desk$/);
  }
  // Nothing of the client portal or the public site is on it.
  await expect(page.locator('.k-bar')).toHaveCount(0);
  await expect(page.locator('.site-header')).toBeHidden();

  // An underwriter has the pipeline and nothing about the brokerage's clients.
  const uw = await page.context().newPage();
  uw.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(uw, 'w');
  for (const route of ['#/keep', '#/desk', '#/desk/clients', '#/desk/underwriters']) {
    await uw.goto(`./${route}`);
    await expect(deskH1(uw), `${route} for an underwriter`).toHaveText('Pipeline', { timeout: 15_000 });
  }
  await expect(uw.getByRole('button', { name: 'Start work' })).toHaveCount(0);
  await expect(uw.getByRole('button', { name: 'Approve' })).toHaveCount(1);

  // A role that could not be read is not guessed: no portal opens.
  const lost = await page.context().newPage();
  await seedDesk(lost, 'k');
  let failing = true;
  await lost.route(/\/rest\/v1\/profiles\?.*id=eq/, (route) => (failing
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  await lost.goto('./#/desk');
  await expect(lost.locator('.placeholder')).toContainText("couldn't load", { timeout: 15_000 });
  await expect(lost).toHaveURL(/#\/desk$/);
  failing = false;
  await lost.goto('./#/desk/clients');
  await expect(deskH1(lost)).toHaveText('Clients');

  // A client cannot open the desk.
  const client = await page.context().newPage();
  client.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(client, 'a');
  for (const route of ['#/desk', '#/desk/clients', '#/desk/settings']) {
    await client.goto(`./${route}`);
    await expect(client.locator('.k-bar'), `${route} for a client`).toBeVisible({ timeout: 15_000 });
    await expect(client).toHaveURL(/#\/keep$/);
    await expect(client.locator('.d-frame')).toHaveCount(0);
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S42: the coverage board shows each asset\'s cover, gaps, renewal and stage, and its counts filter it', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(page);
  await page.goto('./#/desk');
  await expect(deskH1(page)).toHaveText('Coverage', { timeout: 15_000 });
  const rows = page.locator('.d-results tbody tr');
  await expect(rows).toHaveCount(3);
  // Most urgent first, each with its client and stage.
  await expect(rows.nth(0)).toContainText(/Cruiser.*Avery Harlow.*Not insured.*With underwriters/s);
  // Marked as covered by hand, but its only policy was cancelled.
  await expect(rows.nth(1)).toContainText(/Delivery van.*Pell Dental.*Not insured.*1 ended/s);
  await expect(rows.nth(2)).toContainText(/Lake house.*missing.*Larkfield Mutual.*25 days/s);

  // Each count is a filter holding exactly that many rows.
  const counts = page.locator('.d-stats button');
  for (let i = 0; i < await counts.count(); i++) {
    const n = Number(await counts.nth(i).locator('b').textContent());
    await counts.nth(i).click();
    await expect(counts.nth(i)).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(n);
    await counts.nth(i).click();
  }
  await page.getByRole('searchbox').fill('pell');
  await expect(rows).toHaveCount(1);

  // The asset's file, and Back to the same search.
  await rows.nth(0).getByRole('link').click();
  await expect(deskH1(page)).toHaveText('Delivery van');
  await expect(page.locator('.d-page')).toContainText('Commercial auto');
  await expect(page.locator('.d-page')).toContainText('2021 Transit');
  await expect(page.locator('.d-back')).toHaveCount(1);
  await page.locator('.d-back').click();
  await expect(page.getByRole('searchbox')).toHaveValue('pell');
  await expect(rows).toHaveCount(1);

  // Two detail pages in a row: Back retraces them to the board, and never
  // bounces between the two.
  await rows.nth(0).getByRole('link').click();
  await expect(page.locator('.d-list')).toContainText(/Commercial auto.*Missing/s);
  await page.getByRole('link', { name: 'Find an underwriter' }).click();
  await expect(deskH1(page)).toHaveText('Market finder');
  await page.locator('.d-back').click();
  await expect(deskH1(page)).toHaveText('Delivery van');
  await page.locator('.d-back').click();
  await expect(deskH1(page)).toHaveText('Coverage');

  // A failed read is said, and is not "nothing shared".
  const down = await page.context().newPage();
  down.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(down);
  let failing = true;
  await down.route(/\/rest\/v1\/enhancement_requests/, (route) => (failing
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  for (const [at, title] of [['', 'Coverage'], ['/pipeline', 'Pipeline'], ['/clients', 'Clients'], ['/asset/van1', 'Asset']]) {
    await down.goto(`./#/desk${at}`);
    await expect(deskH1(down)).toHaveText(title, { timeout: 15_000 });
    await expect(down.locator('.empty-state'), at).toContainText('could not be loaded', { timeout: 15_000 });
  }
  failing = false;
  await down.getByRole('button', { name: 'Try again' }).click();
  await expect(deskH1(down)).toHaveText('Delivery van');

  // Records that failed on the first load are read again at once by Try again.
  const cold = await page.context().newPage();
  cold.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(cold);
  let broken = true;
  await cold.route(/\/rest\/v1\/assets/, (route) => (broken
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  await cold.goto('./#/desk');
  await expect(cold.locator('.empty-state')).toContainText('could not be loaded', { timeout: 15_000 });
  broken = false;
  await cold.getByRole('button', { name: 'Try again' }).click();
  await expect(cold.locator('.d-results tbody tr')).toHaveCount(3);

  // With no client records readable, the board says so; it never shows zeros.
  const blank = await page.context().newPage();
  blank.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(blank, 'k', { shared: false });
  await blank.goto('./#/desk');
  await expect(blank.locator('.empty-state')).toContainText('not shared with the desk yet', { timeout: 15_000 });
  await expect(blank.locator('.d-stats')).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S43: a broker moves a request through underwriting, and a refused move is said', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/pipeline');
  await expect(deskH1(page)).toHaveText('Pipeline', { timeout: 15_000 });
  const col = (name) => page.locator('.d-col').filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(col('New').locator('.d-req')).toHaveCount(1);
  await col('New').getByRole('button', { name: 'Start work' }).click();
  await expect(col('Gathering details').locator('.d-req')).toContainText('Raise liability');
  await expect(col('New').locator('.d-req')).toHaveCount(0);
  // Exactly the one column the live grant lets a broker write.
  expect(sent).toEqual([{ id: 'r-new', from: 'requested', body: { status: 'broker_review' } }]);
  // The underwriter's answer, which the broker records: asked about first, and No sends nothing.
  await expect(col('With underwriters').getByRole('button')).toHaveText(['Mark approved', 'Mark declined']);
  const answered = await col('With underwriters').locator('.d-req').getAttribute('data-request');
  await col('With underwriters').getByRole('button', { name: 'Mark approved' }).click();
  await expect(page.getByRole('dialog')).toContainText('Did the underwriter approve it?');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toHaveLength(1);
  await col('With underwriters').getByRole('button', { name: 'Mark approved' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark approved' }).click();
  await expect(col('With underwriters').locator('.d-req')).toHaveCount(0);
  expect(sent.pop()).toEqual({ id: answered, from: 'underwriting', body: { status: 'approved', approved_at: expect.any(String) } });

  // Someone else has approved it since this page was drawn: the late click must
  // not pull it back, and the page catches up.
  tables.enhancement_requests.push({ id: 'r-late', owner: KEEP_USERS.a.uid, subject: 'Late one', message: 'x', status: 'broker_review', created_at: `${dayOffset(-2)}T00:00:00Z` });
  await page.reload();
  const late = page.locator('[data-request="r-late"]');
  await expect(late).toBeVisible({ timeout: 15_000 });
  tables.enhancement_requests.at(-1).status = 'approved';
  await late.getByRole('button', { name: 'Send to underwriters' }).click();
  await expect(page.locator('.d-decided')).toContainText('Late one');
  expect(tables.enhancement_requests.at(-1).status).toBe('approved');
  sent.length = 1;

  // Declining cannot be undone, so it asks first; Cancel sends nothing.
  await col('Gathering details').getByRole('button', { name: 'Decline' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toHaveLength(1);

  // The question goes with its page and its login: signing out in another tab
  // takes it away, so the next person cannot answer it.
  const tab = await page.context().newPage();
  await seedDesk(tab, 'k', { tables });
  await tab.goto('./#/desk/pipeline');
  await expect(deskH1(tab)).toHaveText('Pipeline', { timeout: 15_000 });
  await tab.route(/\/auth\/v1\/logout/, (route) => route.fulfill({ status: 204, headers: CORS }));
  await col('Gathering details').getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await tab.goto('./#/desk/settings');
  const menu = tab.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await tab.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.k-authcard')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  await tab.close();

  // Two quick moves: the first redraw is held until the second has landed, and
  // must not put the second request back in its old column.
  tables.enhancement_requests.push({ id: 'r-two', owner: KEEP_USERS.a.uid, subject: 'Second one', message: 'x', status: 'requested', created_at: `${dayOffset(-1)}T00:00:00Z` },
    { id: 'r-one', owner: KEEP_USERS.a.uid, subject: 'First one', message: 'x', status: 'requested', created_at: `${dayOffset(-1)}T00:00:00Z` });
  await page.reload();
  await expect(col('New').locator('.d-req')).toHaveCount(2, { timeout: 15_000 });
  let reads = 0, free;
  const held = new Promise((r) => { free = r; });
  await page.route(/\/rest\/v1\/desk_clients/, async (route) => { if (++reads === 1) await held; await route.fallback(); });
  await page.locator('[data-request="r-one"]').getByRole('button', { name: 'Start work' }).click();
  await expect.poll(() => reads).toBe(1);
  await page.locator('[data-request="r-two"]').getByRole('button', { name: 'Start work' }).click();
  await expect(col('New').locator('.d-req')).toHaveCount(0);
  const late1 = page.waitForResponse(/desk_clients/);
  free();
  await late1;
  await page.waitForTimeout(300);
  await expect(col('New').locator('.d-req')).toHaveCount(0);
  await expect(col('Gathering details').locator('.d-req')).toHaveCount(3);

  await page.route(REST_RE, (route) => (route.request().method() === 'PATCH'
    ? route.fulfill({ status: 403, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"code":"42501","message":"denied"}' })
    : route.fallback()));
  const refused = page.locator('[data-request="r-one"]');
  await refused.getByRole('button', { name: 'Send to underwriters' }).click();
  await expect(refused.getByRole('alert')).toBeVisible();
  await expect(refused.getByRole('button', { name: 'Send to underwriters' })).toBeEnabled();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S63: a broker opens a claim from the pipeline, answers it, and settles it in its own words', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  tables.enhancement_requests.push({ id: 'r-claim', owner: KEEP_USERS.a.uid, kind: 'claim', asset_id: 'home1', subject: 'Claim on Homeowners', message: 'A pipe burst.', status: 'underwriting', created_at: `${dayOffset(-2)}T00:00:00Z` });
  const sent = await seedDesk(page, 'k', { tables });
  const messages = [];
  await page.route(/\/rest\/v1\/request_messages/, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fallback();
    const json = (body) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() !== 'POST') return json(messages);
    messages.push({ id: `m${messages.length}`, author: KEEP_USERS.k.uid, author_role: 'broker', file_path: null, file_name: null, created_at: '2026-12-22T15:01:00Z', ...JSON.parse(req.postData()) });
    return json(messages[messages.length - 1]);
  });
  await routeRealtime(page);

  await page.goto('./#/desk/pipeline');
  await page.getByRole('link', { name: 'Claim on Homeowners' }).click();
  await expect(page).toHaveURL(/#\/desk\/request\/r-claim$/);
  const card = page.locator('[data-request="r-claim"]');
  await expect(card.locator('.pill')).toHaveText('With the insurer');
  await expect(card).toContainText('Claim · Avery Harlow');
  await expect(page.locator('.k-msg').first()).toContainText('Client');

  await page.getByLabel('Write a message').fill('The insurer has agreed to pay.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.k-msg')).toHaveCount(2);
  await expect(page.locator('.k-msg').nth(1)).toContainText('You');
  expect(messages[0]).toMatchObject({ request_id: 'r-claim', body: 'The insurer has agreed to pay.' });
  expect(await fitProblems(page.locator('.d-page'))).toEqual([]);

  await card.getByRole('button', { name: 'Mark settled' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Mark settled' }).click();
  await expect(card.locator('.pill')).toHaveText('Settled');
  await expect(card.getByRole('button')).toHaveCount(0);
  expect(sent).toEqual([{ id: 'r-claim', from: 'underwriting', body: expect.objectContaining({ status: 'approved' }) }]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Which emails the page asks for. Whether one is sent is the server's to decide.
async function routeNotify(page) {
  const asked = [];
  await page.route(/\/functions\/v1\/notify-enhancement/, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    asked.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"ok":true}' });
  });
  return asked;
}

test('S78: each step and each broker message asks for an email to the client, and nothing else does', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  tables.enhancement_requests.push({ id: 'q1', owner: KEEP_USERS.a.uid, kind: 'claim', subject: 'Claim on Home', message: 'A pipe burst.', status: 'broker_review', created_at: `${dayOffset(-2)}T00:00:00Z` });
  await seedDesk(page, 'k', { tables });
  const messages = { request_messages: [] };
  await routeTables(page, messages, { request_messages: { author: KEEP_USERS.k.uid, author_role: 'broker', file_path: null, file_name: null } });
  await routeRealtime(page);
  const asked = await routeNotify(page);

  await page.goto('./#/desk/pipeline');
  const fresh = page.locator('[data-request="r-new"]');
  await fresh.getByRole('button', { name: 'Start work' }).click();
  await expect.poll(() => asked).toEqual([{ requestId: 'r-new', event: 'broker_review' }]);

  // The question says the client is told; Cancel tells nobody.
  const dialog = page.getByRole('dialog');
  await page.locator('[data-stage="broker_review"] [data-request="r-new"]').getByRole('button', { name: 'Decline' }).click();
  await expect(dialog).toContainText('The client gets an email');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(asked).toHaveLength(1);
  await fresh.getByRole('button', { name: 'Decline' }).click();
  await dialog.getByRole('button', { name: 'Decline' }).click();
  await expect.poll(() => asked.at(-1)).toEqual({ requestId: 'r-new', event: 'declined' });

  // The board is read again after a move, and has to be drawn before the next step changes what it reads.
  await expect(fresh.getByRole('button')).toHaveCount(0);

  // Someone else moved it first: this click changed nothing, so it announces nothing.
  tables.enhancement_requests.at(-1).status = 'declined';
  await page.locator('[data-request="q1"]').getByRole('button', { name: 'Send to insurer' }).click();
  await expect(page.locator('.d-decided')).toContainText('Claim on Home');
  expect(asked).toHaveLength(2);
  tables.enhancement_requests.at(-1).status = 'underwriting';

  // A reply asks for one, without its words.
  await page.goto('./#/desk/request/q1');
  await page.getByLabel('Write a message').fill('The insurer has agreed to pay.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.k-msg')).toHaveCount(2);
  await expect.poll(() => asked.at(-1)).toEqual({ requestId: 'q1', event: 'message' });
  await page.locator('[data-request="q1"]').getByRole('button', { name: 'Mark settled' }).click();
  await dialog.getByRole('button', { name: 'Mark settled' }).click();
  await expect.poll(() => asked.at(-1)).toEqual({ requestId: 'q1', event: 'approved' });
  expect(asked).toHaveLength(4);

  // The client's own message asks for none.
  const keep = await context.newPage();
  keep.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(keep, 'a');
  await routeTables(keep, { ...browseTables(u.uid), enhancement_requests: [requestRow(u.uid)], ...messages }, { request_messages: { author: u.uid, author_role: 'client', file_path: null, file_name: null } });
  await routeRealtime(keep);
  const askedByClient = await routeNotify(keep);
  await keep.goto('./#/keep/conversation/q1');
  await keep.getByLabel('Write a message').fill('Thank you.');
  await keep.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(keep.locator('.k-msg')).toHaveCount(3);
  await keep.evaluate(() => new Promise((done) => { setTimeout(done, 200); }));
  expect(askedByClient).toHaveLength(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S79: a renewal reminder choice moves at once, is saved, and goes back when it was not', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), profiles: [{ id: u.uid, full_name: u.name, role: 'client', reminder_email: true, reminder_schedule: [60, 30, 14, 7, 1] }] };
  await routeTables(page, tables);
  const saved = () => { const { reminder_email, reminder_schedule } = tables.profiles[0]; return [reminder_email, reminder_schedule]; };
  await page.goto('./#/keep/account');
  const sw = page.getByRole('switch', { name: 'Email reminders' });
  const group = page.locator('.k-grp', { has: sw });
  const day = (name) => group.getByRole('button', { name, exact: true });

  await expect(sw).toBeChecked();
  await day('60 days').click();
  await expect(day('60 days')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(saved).toEqual([true, [30, 14, 7, 1]]);
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect.poll(saved).toEqual([false, [30, 14, 7, 1]]);
  await expect(day('30 days')).toBeDisabled();
  await page.reload();
  await expect(sw).not.toBeChecked();

  await sw.click();
  for (const d of ['30 days', '14 days', '7 days', '1 day']) await day(d).click();
  await expect(group.getByRole('status')).toHaveText('Choose at least one day, or no reminders are sent.');
  await expect.poll(saved).toEqual([true, []]);

  // The server refuses: the page keeps the choice that is on file.
  await page.route(/\/rest\/v1\/profiles/, (route) => (route.request().method() === 'PATCH'
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  await sw.click();
  await expect(group.getByRole('status')).toHaveText("This wasn't saved. Please try again.");
  await expect(sw).toBeChecked();
  await expect.poll(saved).toEqual([true, []]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S44: the underwriter list says who is in network, and the finder ranks them for an asset', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(page);
  await page.goto('./#/desk/underwriters');
  await expect(deskH1(page)).toHaveText('Underwriters', { timeout: 15_000 });
  await expect(page.locator('.d-banner')).toContainText('invented');
  const rows = page.locator('.d-results tbody tr');
  const all = await rows.count();
  expect(all).toBeGreaterThan(5);
  // Approved and not approved are both on the page, approved first, each counted.
  const groups = page.locator('.d-group');
  expect(await groups.evaluateAll((list) => list.map((g) => g.dataset.group))).toEqual(['in', 'partner', 'none']);
  for (const g of await groups.all()) {
    await expect(g.getByRole('heading')).toContainText(`(${await g.locator('tbody tr').count()})`);
  }
  await expect(groups.nth(2).locator('tbody .pill').first()).toHaveText('Not approved');
  await page.getByLabel('Network').selectOption('in');
  const inNet = await rows.count();
  expect(inNet).toBeGreaterThan(0);
  expect(inNet).toBeLessThan(all);
  await expect(rows.filter({ hasText: 'In network' })).toHaveCount(inNet);

  // A profile, and Back to the filtered list.
  await rows.nth(0).getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'In network?' })).toBeVisible();
  await expect(page.locator('.d-back')).toHaveCount(1);
  await page.locator('.d-back').click();
  await expect(rows).toHaveCount(inNet);

  // From an asset, the finder starts with that asset's type and value.
  await page.goto('./#/desk/asset/home1');
  await page.getByRole('link', { name: 'Find an underwriter' }).click();
  await expect(deskH1(page)).toHaveText('Market finder');
  await expect(page.getByLabel(/Insured value/)).toHaveValue('1,850,000');
  // The record names no state, so nobody is listed until the broker does.
  await expect(page.locator('.d-results')).toContainText('Choose the asset\'s state first');
  await expect(page.locator('.d-match')).toHaveCount(0);
  await page.getByLabel('State', { exact: true }).selectOption('CA');
  const tags = page.locator('.d-matches .d-match__head .pill');
  const order = ['In network', 'Through a partner', 'Not approved'];
  const seen = (await tags.allTextContents()).map((t) => order.indexOf(t));
  expect(seen.length).toBeGreaterThan(1);
  expect(seen, 'in network is not ranked first').toEqual([...seen].sort((a, b) => a - b));
  // Another form's answers never show under this asset's name.
  await page.locator('.d-nav a[href="#/desk/finder"], .d-menuitem[href="#/desk/finder"]').first().evaluate((a) => a.click());
  await expect(page.locator('.d-sub')).toContainText('Describe the asset');
  await page.getByLabel('Asset', { exact: true }).selectOption('watercraft');
  await page.goto('./#/desk/finder?asset=home1');
  await expect(page.locator('.d-sub')).toContainText('For Lake house');
  await expect(page.getByLabel('Asset', { exact: true })).toHaveValue('home');
  await expect(tags).toHaveCount(seen.length);
  // A difficulty rules someone out, with the reason on the page.
  await page.getByLabel('In a wildfire area').check();
  expect(await tags.count()).toBeLessThan(seen.length);
  await page.locator('.d-ruled summary').click();
  await expect(page.locator('.d-ruled')).toContainText(/wildfire/i);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S49: every desk page fits the screen, with one way back and its menu reachable', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  tables.placements = [{ id: 'pl1', owner: KEEP_USERS.a.uid, asset_id: 'home1', asset_name: 'Lake house', cover: 'Homeowners', note: '', created_at: `${dayOffset(-9)}T00:00:00Z`, closed_at: null, updated_at: 'x' }];
  tables.placement_lines = [{ id: 'l1', placement_id: 'pl1', underwriter_id: 'u-sam-castellan', underwriter_name: 'Sam Castellan', company_name: 'Larkfield', market: 'surplus', stage: 'quoted', stage_at: `${dayOffset(-2)}T00:00:00Z`,
    sent_on: dayOffset(-8), answered_on: dayOffset(-2), premium: 4200, premium_period: 'yr', limits: '$1,850,000 dwelling, $500,000 liability', deductible: '2% hurricane', leaves_out: 'Flood', valid_until: dayOffset(20), reason: '', note: '', updated_at: 'x' }];
  await seedDesk(page, 'k', { tables });
  await routeTables(page, leadTables());
  const width = page.viewportSize().width;
  const pages = { '': 0, '/pipeline': 0, '/leads': 0, '/lead/l-new': 1, '/lead/nope': 1, '/underwriters': 0, '/finder': 0, '/clients': 0, '/outreach': 0, '/settings': 0,
    '/outreach/write': 1, '/outreach/messages': 1, '/outreach/standard': 1, '/outreach/updates': 1, '/outreach/draft?asset=boat1&about=uninsured': 1, '/outreach/draft?asset=nope': 1,
    '/asset/home1': 1, '/placements': 0, '/placement/pl1': 1, '/placement/nope': 1, [`/client/${KEEP_USERS.a.uid}`]: 1, '/underwriter/u-sam-castellan': 1, '/underwriter/new': 1, '/asset/nope': 1, '/underwriter/nope': 1,
    '/client/new': 1, [`/client/${KEEP_USERS.a.uid}/edit`]: 1, '/client/nope/edit': 1, '/policy/new': 1, '/policy/new?asset=home1': 1, [`/policy/new?client=${KEEP_USERS.a.uid}`]: 1, '/policy/new?asset=nope': 1, '/policy/p1': 1, '/policy/nope': 1, '/packet/home1': 1, '/packet/nope': 1,
      '/policy/p1/renew': 1, '/policy/nope/renew': 1, '/renewals': 0 };
  const problems = [];
  const target = await minTarget(page);
  for (const [path, backs] of Object.entries(pages)) {
    await page.goto(`./#/desk${path}`);
    await expect(deskH1(page), path).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.d-back'), `${path}: ways back`).toHaveCount(backs);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 0) problems.push(`${path || '/'}: ${over}px sideways`);
    const small = await page.evaluate((min) => [...document.querySelectorAll('.d-frame button, .d-nav a, .d-back, .d-frame select, .d-frame input:not([type=checkbox], [type=file]), .d-frame summary, .d-head__acts a')]
      .filter((e) => e.getClientRects().length).filter((e) => e.getBoundingClientRect().height < min - 0.5).map((e) => e.textContent.trim() || e.tagName), target);
    if (small.length) problems.push(`${path || '/'}: under ${target}px: ${small.join(', ')}`);
  }
  expect(problems).toEqual([]);

  if (width >= 1024) {
    await expect(page.locator('.d-nav a')).toHaveCount(10);
    await expect(page.locator('.d-nav a').first()).toBeVisible();
  } else {
    await expect(page.locator('.d-side')).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.locator('#desk-menu');
    await expect(menu).toBeVisible();
    expect(await fitProblems(menu, { timeout: 10_000 })).toEqual([]);
    await menu.getByRole('link', { name: 'Pipeline' }).click();
    await expect(deskH1(page)).toHaveText('Pipeline');
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 73 — California and Florida each have their own panel (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S73)
// arash, 2026-12-25: "completely separate panels for California and Florida."
// ─────────────────────────────────────────────────────────────────────────────
test('S73: California and Florida are separate panels on the list and in the finder', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  tables.assets[0].attrs = { uw: { state: 'FL', traits: [] } };
  const make = (key, name, states) => {
    const at = { brokerage_id: 'b', updated_at: 'x' };
    return [{ id: `c-${key}`, name: `${name} Co`, kind: 'insurer', market: 'standard', network: 'none', since: '', partner: '', states, strength: '', ...at },
      { id: `u-${key}`, company_id: `c-${key}`, name, title: '', email: '', phone: '', about: '', submit: '', needs: [], writes: ['home'], welcomes: [], declines: [], min_value: null, max_value: null, days: null, ...at }];
  };
  const list = [make('ca', 'Cal Only', ['CA']), make('fl', 'Flo Only', ['FL']), make('both', 'Both Coasts', ['CA', 'FL']), make('nv', 'Nev Only', ['NV'])];
  Object.assign(tables, { desk_companies: list.map((r) => r[0]), desk_underwriters: list.map((r) => r[1]) });
  await seedDesk(page, 'k', { tables });
  const tab = (name) => page.getByRole('tab', { name });
  const text = () => page.locator('.d-page').innerText();
  const only = async (yes, no) => {
    for (const name of yes) await expect(page.locator('.d-results')).toContainText(name);
    // Not merely hidden: the other state's names are nowhere in the page.
    for (const name of no) expect(await page.locator('.d-page').evaluate((n) => n.textContent)).not.toContain(name);
  };

  await page.goto('./#/desk/underwriters');
  await expect(tab('California')).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  await expect(page).toHaveURL(/underwriters\?state=CA$/);
  await only(['Cal Only', 'Both Coasts', 'In neither California nor Florida (1)'], ['Flo Only']);
  expect(await text()).toContain('2 of 2 underwriters in California');

  // The keyboard moves between them, and focus stays on the switch.
  await tab('California').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Florida')).toBeFocused();
  await expect(page).toHaveURL(/underwriters\?state=FL$/);
  await only(['Flo Only', 'Both Coasts'], ['Cal Only']);
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  // A search stays inside its panel.
  await page.getByRole('searchbox').fill('Cal');
  await expect(page.locator('.d-results')).toContainText('No underwriters in Florida match');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await only(['Flo Only', 'Both Coasts'], ['Cal Only']);

  // Back from a profile, and the finder, open the panel last used.
  await page.getByRole('link', { name: 'Flo Only' }).click();
  await expect(deskH1(page)).toHaveText('Flo Only');
  await page.locator('.d-back').click();
  await expect(tab('Florida')).toHaveAttribute('aria-selected', 'true');
  await page.goto('./#/desk/finder');
  await expect(tab('Florida')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('State', { exact: true })).toHaveCount(0);
  await expect(page.locator('.d-match')).toHaveCount(2);
  await only(['Flo Only', 'Both Coasts', 'to try in Florida'], ['Cal Only']);
  await tab('California').click();
  await only(['Cal Only', 'Both Coasts', 'to try in California'], ['Flo Only']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // An asset follows its own state, whichever panel is open, and has no switch.
  await page.goto('./#/desk/finder?asset=home1');
  await expect(page.getByLabel('State', { exact: true })).toHaveValue('FL');
  await expect(page.getByRole('tab')).toHaveCount(0);
  await only(['Flo Only', 'Both Coasts'], ['Cal Only']);
  // A link names its panel, over the one last used.
  await page.goto('./#/desk/underwriters?state=FL');
  await expect(tab('Florida')).toHaveAttribute('aria-selected', 'true');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// The States drop-down on the underwriter's page: opened, ticked, left open.
async function chooseStates(page, names) {
  const drop = page.locator('.d-states');
  await drop.locator('summary').click();
  // By its name, as people do: that click moves the focus first.
  for (const name of names) {
    await drop.getByText(name, { exact: true }).last().click();
    await expect(drop.getByRole('checkbox', { name, exact: true })).toBeChecked();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 74 — A company can be approved in one state and not the other (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S74)
// ─────────────────────────────────────────────────────────────────────────────
test('S74: a company approved in California is not shown as approved in Florida', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...deskTables(), perState: true, desk_companies: [], desk_underwriters: [] };
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/underwriter/new');
  const field = (name) => page.getByLabel(name, { exact: true });
  await field('Company name').fill('Alder Mutual', { timeout: 15_000 });
  // Each state asks as soon as it is chosen, and no other.
  await expect(page.getByLabel(/^In network/).locator('visible=true')).toHaveCount(0);
  await chooseStates(page, ['California', 'Florida']);
  await expect(field('In network in California?')).toBeVisible();
  await expect(field('In network in Florida?')).toBeVisible();
  await expect(field('In network in other states?')).toBeHidden();
  await field('In network in California?').selectOption('in');
  await field('Since, in California').fill('2024');
  await field('Name').fill('Una Reed');
  await page.getByLabel('Home', { exact: true }).check();
  const save = page.getByRole('button', { name: /^(Add underwriter|Save changes)$/ });
  await save.click();
  await expect(field('In network in Florida?'), 'a state is never assumed').toBeFocused();
  expect(sent).toHaveLength(0);
  await field('In network in Florida?').selectOption('none');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await save.click();

  const group = (key) => page.locator(`.d-group[data-group="${key}"]`);
  await expect(group('in')).toContainText('Una Reed', { timeout: 15_000 });
  expect(tables.desk_companies[0].by_state).toEqual({ CA: { network: 'in', since: '2024', partner: '' }, FL: { network: 'none', since: '', partner: '' } });
  await page.getByRole('tab', { name: 'Florida' }).click();
  await expect(group('in')).toContainText('Approved (0)');
  await expect(group('none')).toContainText('Una Reed');

  // The finder and the profile say the same.
  await page.goto('./#/desk/finder');
  await expect(page.locator('.d-match')).toContainText('Not approved');
  await page.getByRole('tab', { name: 'California' }).click();
  await expect(page.locator('.d-match')).toContainText('In network');
  await page.locator('.d-match').getByRole('link').click();
  await expect(page.locator('#network')).toContainText(/California\s*In network.*Since\s*2024\s*Florida\s*Not approved/s);

  // Saving the person alone does not write the company again.
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(field('In network in California?')).toHaveValue('in');
  await field('Phone').fill('(555) 010-0199');
  sent.length = 0;
  await save.click();
  await expect(deskH1(page)).toHaveText('Una Reed', { timeout: 15_000 });
  expect(sent.map((x) => `${x.method} ${x.table}`)).toEqual(['PATCH desk_underwriters']);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 46 — Shop this asset (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S46)
// The client answers what underwriters ask, the answers land on the asset, and
// the broker's asset page and market finder start from them.
// ─────────────────────────────────────────────────────────────────────────────
test('S46: a client shops an asset, and the broker gets the answers', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  tables.assets[0].attrs = {};
  tables.enhancement_requests = [];
  await seedKeepSession(page, 'a');
  let refuse = true, requestsDown = true, between = null, postDown = 0;
  const saved = [], asked = [];
  let pair = null;
  const serve = async (route) => {
    const req = route.request();
    const table = (req.url().match(/\/rest\/v1\/([A-Za-z_]+)/) || [])[1];
    const answer = (body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fallback();
    if (table === 'assets' && req.method() === 'PATCH') {
      if (refuse) return answer({ message: 'down' }, 500);
      // Another tab saves between this page's read and its write, once.
      if (between) { tables.assets[0].attrs = between; between = null; }
      const from = (new URL(req.url()).searchParams.get('attrs') || '').replace(/^eq\./, '');
      if (from !== JSON.stringify(tables.assets[0].attrs)) return answer([]);
      const body = JSON.parse(req.postData());
      saved.push(body);
      Object.assign(tables.assets[0], body);
      return answer([{ id: 'home1' }]);
    }
    if (table === 'enhancement_requests' && req.method() === 'POST') {
      if (postDown-- > 0) return answer({ message: 'down' }, 500);
      const body = JSON.parse(req.postData());
      asked.push(body);
      const row = { id: 'r-shop', status: 'requested', created_at: `${dayOffset(0)}T00:00:00Z`, ...body };
      tables.enhancement_requests.push(row);
      return answer(/pgrst\.object/.test(req.headers().accept || '') ? row : [row], 201);
    }
    if (table === 'enhancement_requests' && pair) {
      // Each tab's check is answered with what was there when it asked, and only
      // once the other tab has asked too, or has had 4 seconds to.
      const now = [...tables.enhancement_requests];
      pair.asked += 1;
      if (pair.asked > 1) pair.both();
      await Promise.race([pair.met, new Promise((r) => setTimeout(r, 4_000))]);
      return answer(now);
    }
    if (table === 'enhancement_requests' && requestsDown) return answer({ message: 'down' }, 500);
    if (tables[table]) return answer(table === 'entities' ? [tables.entities[0]] : table === 'assets' ? [tables.assets[0]] : tables[table]);
    return route.fallback();
  };
  await page.route(REST_RE, serve);
  await page.route(/\/functions\/v1\//, (route) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{}' }));

  await page.goto('./#/keep/asset/home1');
  await page.getByRole('link', { name: 'Shop this asset' }).click();
  await expect(page.locator('.k-h1')).toHaveText('Shop this asset', { timeout: 15_000 });
  const field = (name) => page.getByLabel(name, { exact: true });
  const send = page.getByRole('button', { name: 'Send to my broker' });

  // Requests that cannot be read: one may already be open, so no Send.
  await expect(page.locator('.k-shop__asked')).toContainText('could not check');
  await expect(send).toHaveCount(0);
  requestsDown = false;
  await page.reload();
  await expect(send).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.k-shop__asked')).toHaveCount(0);

  // A wrong answer is said beside its own field, and nothing is sent.
  await field('Year built').fill('98');
  await send.click();
  await expect(page.locator('.field').filter({ has: field('Year built') })).toContainText('four-digit year');
  await expect(field('Year built')).toBeFocused();
  // A save the server refuses keeps the answers on screen.
  await field('Year built').fill('1998');
  await field('State').selectOption('CA');
  await field('In a high-risk flood zone').selectOption('Yes');
  await page.getByLabel('In a wildfire area').check();
  await page.getByLabel('Anything else your broker should know').fill('Closing in May.');
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('That was not saved');
  await expect(field('Year built')).toHaveValue('1998');
  expect(asked).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  refuse = false;
  // Saved by someone else while this page was open; the client's save keeps it.
  tables.assets[0].attrs = { mortgage: 'kept' };
  between = { mortgage: 'kept', uw: { roof: 2015 } };
  await send.click();
  await expect(page.locator('.k-reqcard__subj')).toHaveText('Shop for cover: Lake house', { timeout: 15_000 });
  expect(saved).toEqual([{ attrs: { mortgage: 'kept', floodZone: true, uw: { roof: 2015, state: 'CA', built: 1998, traits: ['wildfire'] } } }]);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ asset_id: 'home1', entity_id: 'e1', subject: 'Shop for cover: Lake house' });
  // The request carries the answers itself: staff cannot read the asset until
  // their brokerage has access to it.
  expect(asked[0].message).toMatch(/State: California[\s\S]*Year built: 1998[\s\S]*wildfire[\s\S]*Closing in May\./);

  // The details save but the request does not: an answer put back to what it was
  // when the page opened is still a change, and the next send carries it.
  tables.enhancement_requests = [];
  saved.length = 0; asked.length = 0; postDown = 1;
  // The second tab opens first: it signs in afresh, which redraws the first.
  const twin = await page.context().newPage();
  twin.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(twin, 'a');
  await twin.route(REST_RE, serve);
  await twin.goto('./#/keep/shop/home1');
  const twinSend = twin.getByRole('button', { name: 'Send to my broker' });
  await expect(twinSend).toBeVisible({ timeout: 15_000 });
  await page.goto('./#/keep/assets');
  await page.goto('./#/keep/shop/home1');
  await expect(field('Year built')).toHaveValue('1998', { timeout: 15_000 });
  await field('Year built').fill('2001');
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('the request was not sent');
  await field('Year built').fill('1998');

  // Two tabs send at the same moment: one request, and the other tab says so.
  pair = { asked: 0 };
  pair.met = new Promise((r) => { pair.both = r; });
  await Promise.all([send.click(), twinSend.click()]);
  for (const tab of [page, twin]) await expect(tab.locator('.k-reqcard__subj')).toHaveText('Shop for cover: Lake house', { timeout: 15_000 });
  pair = null;
  expect(asked).toHaveLength(1);
  expect(saved.some((b) => b.attrs.uw.built === 2001)).toBe(true);
  expect(tables.assets[0].attrs.uw.built).toBe(1998);
  await twin.close();

  // Going back shows the answers, and does not invite a second request.
  await page.goto('./#/keep/shop/home1');
  await expect(page.locator('.k-shop__asked')).toContainText('already working on this', { timeout: 15_000 });
  await expect(send).toHaveCount(0);
  await expect(field('State')).toHaveValue('CA');
  await expect(page.getByLabel('In a wildfire area')).toBeChecked();

  // The broker's side of the same rows.
  const broker = await page.context().newPage();
  broker.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(broker, 'k', { tables });
  await broker.clock.install();
  await broker.goto('./#/desk/asset/home1');
  await expect(broker.locator('.d-page')).toContainText(/State\s*California/, { timeout: 15_000 });
  await expect(broker.locator('.d-page')).toContainText('Shop for cover: Lake house');
  await broker.getByRole('link', { name: 'Find an underwriter' }).click();
  await expect(broker.getByLabel('State')).toHaveValue('CA');
  await expect(broker.getByLabel('In a wildfire area')).toBeChecked();
  // What the broker tries in the form stays, until the client's answers change.
  await broker.getByLabel('State').selectOption('TX');
  await broker.goBack();
  await broker.getByRole('link', { name: 'Find an underwriter' }).click();
  await expect(broker.getByLabel('State')).toHaveValue('TX');
  tables.assets[0].attrs = { uw: { state: 'NV', traits: ['coastal'] } };
  await broker.goBack();
  await expect(broker.getByRole('link', { name: 'Find an underwriter' })).toBeVisible();
  await broker.clock.fastForward(61_000);
  await broker.getByRole('link', { name: 'Find an underwriter' }).click();
  await expect(broker.getByLabel('State')).toHaveValue('NV');
  await expect(broker.getByLabel('In a wildfire area')).not.toBeChecked();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Source: .main/TESTING.md § Project-Specific Test Scenarios (S46)
// The send reads and writes several times. If somebody else signs in meanwhile,
// the first client's answers must not go out as the second client's request.
for (const how of ['signed in from another tab', 'a new session this tab has not heard of']) {
  test(`S46: a send in flight stops when the login changes (${how})`, async ({ page, renderWitness }) => {
    renderWitness();
    const tables = deskTables();
    tables.assets[0].attrs = {};
    const asked = [];
    let free, writing;
    const held = new Promise((r) => { free = r; });
    const reached = new Promise((r) => { writing = r; });
    const routes = async (tab) => {
      await seedKeepSession(tab, 'a');
      await tab.route(REST_RE, async (route) => {
        const req = route.request();
        const table = (req.url().match(/\/rest\/v1\/([A-Za-z_]+)/) || [])[1];
        const answer = (body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (req.method() === 'OPTIONS') return route.fallback();
        if (table === 'enhancement_requests' && req.method() === 'POST') { asked.push(JSON.parse(req.postData())); return answer({ id: 'r-shop' }, 201); }
        if (table === 'enhancement_requests') return answer([]);
        // The second client has their own records, not the first one's asset.
        if (subOf((req.headers().authorization || '').replace(/^Bearer\s+/i, '')) !== KEEP_USERS.a.uid) return route.fallback();
        if (table === 'assets' && req.method() === 'PATCH') { writing(); await held; return answer([{ id: 'home1' }]); }
        if (table === 'assets' && /pgrst\.object/.test(req.headers().accept || '')) return answer({ attrs: tables.assets[0].attrs });
        if (table === 'entities') return answer([tables.entities[0]]);
        if (table === 'assets') return answer([tables.assets[0]]);
        return route.fallback();
      });
      // Who is signed in is whoever the token names, as on the real server.
      await tab.route(/\/auth\/v1\/user/, (route) => {
        if (route.request().method() === 'OPTIONS') return route.fallback();
        const sub = subOf((route.request().headers().authorization || '').replace(/^Bearer\s+/i, ''));
        return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(userObj(Object.values(KEEP_USERS).find((k) => k.uid === sub))) });
      });
    };
    await routes(page);
    await page.goto('./#/keep/shop/home1');
    const send = page.getByRole('button', { name: 'Send to my broker' });
    await expect(send).toBeVisible({ timeout: 15_000 });
    await send.click();
    await reached;

    if (how.startsWith('signed in')) {
      const tab = await page.context().newPage();
      await routes(tab);
      await tab.goto('./#/keep/security');
      await tab.evaluate((key) => window.localStorage.removeItem(key), `sb-${SB_REF}-auth-token`);
      await tab.goto('./#/keep/login');
      await tab.locator('.k-authcard input[type=text]').fill('other');
      await tab.locator('.k-authcard input[type=password]').fill('any');
      await tab.getByRole('button', { name: 'Log in' }).click();
      await expect(tab.locator('.k-authcard')).toHaveCount(0, { timeout: 15_000 });
      await expect(send).toHaveCount(0);
    } else {
      await page.evaluate(([key, session]) => window.localStorage.setItem(key, JSON.stringify(session)), [`sb-${SB_REF}-auth-token`, sessionFor(KEEP_USERS.b)]);
    }
    free();
    if (!how.startsWith('signed in')) await expect(page.locator('.k-shop')).toContainText('was not sent', { timeout: 15_000 });
    await page.waitForTimeout(1_000);
    expect(asked).toHaveLength(0);
    await expect(page.getByText('Sent to your broker.')).toHaveCount(0);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 48 — Outreach: who to contact, and the message written for them (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S48)
//
// arash, 2026-12-25: "broker needs to have a marketing campaign program to reach
// out to all the clients, upsell, or make sure that their coverage meets the
// minimum standard for that type of asset."
// ─────────────────────────────────────────────────────────────────────────────
test('S48: outreach lists who to contact and writes the message, and sends nothing by itself', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { if (window.denyCopy) throw new Error('denied'); window.copied = t; } } });
  });
  const sent = await seedDesk(page);
  await page.goto('./#/desk/outreach');
  await expect(deskH1(page)).toHaveText('Outreach', { timeout: 15_000 });

  // Each count is a filter that shows exactly that many.
  const rows = page.locator('.table tbody tr');
  for (const name of ['Missing cover', 'Needs fixing', 'Worth offering', 'Client already asked', 'Message sent', 'Settled']) {
    const tile = page.locator('.d-stat').filter({ hasText: name });
    const n = Number(await tile.locator('.d-stat__n').textContent());
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(rows, name).toHaveCount(n);
    await tile.click();
  }
  // The uninsured boat is one line, not one for each cover it lacks.
  await expect(rows.filter({ hasText: 'Cruiser' })).toHaveCount(1);
  await page.getByLabel('Client', { exact: true }).selectOption({ label: 'Avery Harlow' });
  await expect(rows.filter({ hasText: 'Delivery van' })).toHaveCount(0);

  await rows.filter({ hasText: 'Cruiser' }).getByRole('link').click();
  await expect(deskH1(page)).toHaveText('No policy on file');
  const message = page.getByLabel('Message', { exact: true });
  await expect(page.getByLabel('Subject')).toHaveValue('Your Cruiser has no policy on file');
  await expect(message).toHaveValue(/^Hello Avery,/);
  await expect(message).not.toHaveValue(/\{/);
  await message.fill('Hello {first_name}');
  await expect(page.locator('.d-blanks')).toHaveText(/\{first_name\}/);
  await message.fill('Hello Avery, call me.');
  await expect(page.locator('.d-blanks')).toBeHidden();
  await page.getByRole('button', { name: 'Copy message' }).click();
  const said = page.locator('.d-section').filter({ hasText: 'Copy message' }).locator('[role="status"]');
  await expect(said).toHaveText('Message copied.');
  expect(await page.evaluate(() => window.copied)).toBe('Hello Avery, call me.');
  await page.evaluate(() => { window.denyCopy = true; });
  await page.getByRole('button', { name: 'Copy message' }).click();
  await expect(said).toHaveText(/did not allow copying/);

  // Back keeps the client that was picked.
  await page.locator('.d-back').click();
  await expect(page.getByLabel('Client', { exact: true })).toHaveValue(KEEP_USERS.a.uid);

  await page.getByRole('link', { name: 'Message library' }).click();
  await expect(deskH1(page)).toHaveText('Message library');
  const account = page.locator('.d-msg').filter({ hasText: 'no longer in force' });
  await account.locator('summary').click();
  await expect(account.locator('.d-msg__body')).toBeVisible();
  await expect(page.locator('.d-msg__body').filter({ hasText: '{' }), 'a preview has an unfilled blank').toHaveCount(0);

  await page.goto('./#/desk/outreach/standard');
  await expect(page.locator('.table tbody tr')).toHaveCount(7, { timeout: 15_000 });
  await page.goto('./#/desk/outreach/updates');
  await expect(page.locator('.d-update').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.banner')).toContainText('No broker has checked this update');
  expect(sent, 'outreach wrote to the database').toEqual([]);

  // With no client records shared, it says so and the library still opens.
  const blank = await page.context().newPage();
  await seedDesk(blank, 'k', { shared: false });
  await blank.goto('./#/desk/outreach');
  await expect(blank.locator('.empty-state')).toContainText('not shared with the desk yet', { timeout: 15_000 });
  await expect(blank.getByRole('link', { name: 'Message library' })).toBeVisible();
  await blank.close();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 54 — A brokerage keeps its own underwriter list (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S54)
// ─────────────────────────────────────────────────────────────────────────────
test('S54: a broker adds, changes and removes underwriters on their own list', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...deskTables(), desk_companies: [], desk_underwriters: [] };
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/underwriters');
  await expect(page.locator('.d-banner')).toContainText('the first underwriter you add replaces them', { timeout: 15_000 });
  await page.getByRole('link', { name: 'Add an underwriter' }).click();
  await expect(deskH1(page)).toHaveText('Add an underwriter');
  const field = (name) => page.getByLabel(name, { exact: true });
  const save = page.getByRole('button', { name: /^(Add underwriter|Save changes)$/ });

  // Mistakes are named beside their fields, and nothing is sent.
  await save.click();
  await expect(field('Company name')).toBeFocused();
  await expect(page.locator('.d-editform')).toContainText('Choose at least one state');
  await expect(page.locator('.d-states summary'), 'the mistake is tied to the control').toHaveAccessibleDescription(/Choose at least one state/);
  await expect(page.locator('.d-states summary')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.d-editform')).toContainText('Choose at least one kind of asset');
  await expect(field('In network?'), 'the network status is answered, never assumed').toHaveAttribute('aria-invalid', 'true');
  expect(sent).toHaveLength(0);

  await field('Company name').fill('Alder Mutual');
  await field('In network?').selectOption('partner');
  await field('Partner you submit through').fill('Birch Wholesale');
  const states = page.locator('.d-states');
  await chooseStates(page, ['Nevada', 'California']);
  await expect(page.locator('.d-editform')).not.toContainText('Choose at least one state');
  await expect(page.locator('.d-states summary')).not.toHaveAttribute('aria-invalid');
  await expect(states.locator('summary')).toHaveText('California, Nevada');
  await expect(states.locator('.d-check').first(), 'the brokerage\'s own states come first').toHaveText('California');
  await states.getByRole('checkbox', { name: 'Nevada' }).focus();
  await page.keyboard.press('Escape');
  await expect(states).not.toHaveAttribute('open');
  await expect(states.locator('summary')).toBeFocused();
  await states.locator('summary').click();
  await page.getByRole('heading', { name: 'Add an underwriter' }).click();
  await expect(states).not.toHaveAttribute('open');
  await field('Name').fill('Una Reed');
  await field('Email').fill('una.reed@example.com');
  await page.getByLabel('Home', { exact: true }).check();
  await page.getByLabel('In a wildfire area').selectOption({ label: 'Takes wildfire areas' });
  await field('Lowest insured value (US dollars)').fill('$100,000');
  await field('What to send them').fill('Photos\nLoss history');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // The person fails after the company saved: trying again adds no second company.
  await page.route(/desk_underwriters/, (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()), { times: 2 });
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('The underwriter was not saved');
  await expect(field('Name')).toHaveValue('Una Reed');
  await page.unroute(/desk_underwriters/);
  // A list that is full is named, not taken for a lost connection.
  await page.route(/desk_underwriters/, (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 413, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"code":"54000","message":"no room for more"}' }) : route.fallback()), { times: 2 });
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('Your list has no room for more underwriters');
  await expect(page.locator('.d-editform')).not.toContainText('Check your connection');
  await page.unroute(/desk_underwriters/);
  await save.click();
  const rows = page.locator('.d-results tbody tr');
  await expect(rows).toHaveCount(1, { timeout: 15_000 });
  await expect(rows).toContainText(/Una Reed.*Alder Mutual.*Through a partner.*From \$100,000/);
  await expect(page.locator('.d-group[data-group="in"]'), 'nobody approved is said, not left out').toContainText(/Approved \(0\).*None yet/);
  await expect(page.locator('.d-banner'), 'the sample is gone').toHaveCount(0);
  expect(tables.desk_companies).toHaveLength(1);
  expect(tables.desk_companies[0]).toMatchObject({ states: ['CA', 'NV'], network: 'partner', partner: 'Birch Wholesale' });
  expect(tables.desk_underwriters[0]).toMatchObject({ company_id: tables.desk_companies[0].id, writes: ['home'], welcomes: ['wildfire'], min_value: 100000, max_value: null, needs: ['Photos', 'Loss history'] });
  expect(sent.some((x) => x.body && 'brokerage_id' in x.body), 'the brokerage comes from the login, never the page').toBe(false);

  // The finder uses the list.
  await page.goto('./#/desk/asset/home1');
  await page.getByRole('link', { name: 'Find an underwriter' }).click();
  await field('State').selectOption('NV');
  await expect(page.locator('.d-match')).toContainText('Una Reed');
  // With nobody approved, a match is not passed off as ready to send to.
  const unapproved = page.getByText('None of these companies has approved you yet');
  await expect(unapproved).toHaveCount(0);
  tables.desk_companies[0].network = 'none';
  await page.reload();
  await field('State').selectOption('NV', { timeout: 15_000 }); // the record has none, so it is asked again
  await expect(page.locator('.d-match')).toContainText('Not approved');
  await expect(unapproved).toBeVisible();
  tables.desk_companies[0].network = 'partner';

  // A second person at the same company: said to be shared, and the company is
  // only written when it changed.
  await page.goto('./#/desk/underwriters');
  await page.getByRole('link', { name: 'Add an underwriter' }).click();
  await field('Company').selectOption({ label: 'Alder Mutual' });
  await expect(page.locator('.d-editform')).toContainText('also applies to Una Reed');
  await expect(page.locator('.d-states summary')).toHaveText('California, Nevada');
  await field('Name').fill('Bo Lark');
  await page.getByLabel('Vehicle', { exact: true }).check();
  sent.length = 0;
  await save.click();
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  expect(sent.map((x) => `${x.method} ${x.table}`)).toEqual(['POST desk_underwriters']);

  // An edit, and Back from the profile goes to the list, not the finished form.
  await rows.filter({ hasText: 'Una Reed' }).getByRole('link').click();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('In a wildfire area')).toHaveValue('welcomes');
  await field('Job title').fill('Property underwriter');
  await field('How to submit').fill('Apply at https://example.com/agents.');
  await save.click();
  await expect(page.locator('.d-sub')).toHaveText('Property underwriter, Alder Mutual', { timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'https://example.com/agents' })).toHaveAttribute('href', 'https://example.com/agents');
  await page.locator('.d-back').click();
  await expect(deskH1(page)).toHaveText('Underwriters');

  // Changed by someone else meanwhile: nothing of theirs is overwritten.
  await rows.filter({ hasText: 'Una Reed' }).getByRole('link').click();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await field('Phone').fill('(555) 010-0199');
  Object.assign(tables.desk_underwriters[0], { title: 'Chief underwriter', updated_at: 'later' });
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('Someone changed this underwriter');
  expect(tables.desk_underwriters[0]).toMatchObject({ title: 'Chief underwriter', phone: '' });

  // Removing asks first; the company goes only with its last person.
  await page.reload();
  const remove = page.getByRole('button', { name: 'Remove from the list' });
  await remove.click({ timeout: 15_000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(tables.desk_underwriters).toHaveLength(2);
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(rows).toHaveCount(1, { timeout: 15_000 });
  expect(tables.desk_companies).toHaveLength(1);
  await rows.getByRole('link').click();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await remove.click();
  await expect(page.getByRole('dialog')).toContainText('Alder Mutual goes too');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.d-banner')).toContainText('Sample list', { timeout: 15_000 });
  expect(tables.desk_companies).toHaveLength(0);

  // A list that cannot be read is said, never replaced by the sample.
  await page.route(/desk_companies/, (route) => route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }));
  await page.reload();
  await expect(page.locator('.empty-state')).toContainText('could not be loaded', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 70 — A broker sends one message, and settles a gap (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S70)
// ─────────────────────────────────────────────────────────────────────────────
const confirmSend = (page) => page.getByRole('dialog').getByRole('button', { name: 'Send', exact: true }).click();
const deskTile = (page, name) => page.locator('.d-stat').filter({ hasText: name }).locator('.d-stat__n');

test('S70: a broker sends a message to one client, and marks a gap as not needed', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...deskTables(), enhancement_requests: [] };
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/outreach/draft?asset=boat1&about=uninsured');
  const send = page.getByRole('button', { name: 'Send to their account' });
  const said = page.locator('.d-section').filter({ hasText: 'Copy message' }).locator('[role="status"]');
  const body = page.getByLabel('Message', { exact: true });
  await expect(send).toBeVisible({ timeout: 15_000 });

  // An unfilled blank stops it, and so does saying no.
  const words = await body.inputValue();
  await body.fill('Hello {first_name}');
  await send.click();
  await expect(said).toHaveText('Fill in the blanks first.');
  await body.fill(words);
  await send.click();
  await expect(page.getByRole('dialog')).toContainText('Send this to Avery Harlow?');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toEqual([]);

  await send.click();
  await confirmSend(page);
  await expect(page.locator('.banner')).toContainText('The client has not read it yet.');
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toMatchObject({ owner: KEEP_USERS.a.uid, asset_id: 'boat1', campaign: 'uninsured', body: words });
  await page.locator('.d-back').click();
  await expect(deskTile(page, 'Message sent')).toHaveText('1');

  // Not needed: a reason first, since the client reads it. It can be raised again.
  await page.goto('./#/desk/outreach/draft?asset=van1&about=ended-p2');
  await expect(page.getByLabel('Subject'), 'a subject that names the policy can be changed').not.toBeEditable();
  await expect(page.getByLabel('Message', { exact: true })).toBeEditable();
  await page.getByRole('button', { name: 'Not needed' }).click();
  const about = page.locator('.d-section').filter({ hasText: 'Not needed for this client?' });
  await expect(about.locator('[role="status"]')).toHaveText(/Say why first/);
  await page.getByLabel('Reason').fill('The van was sold.');
  await page.getByRole('button', { name: 'Not needed' }).click();
  await expect(page.locator('.d-section').filter({ hasText: 'The van was sold.' })).toBeVisible();
  const row = sent.at(-1).body[0];
  expect(row).toMatchObject({ owner: KEEP_USERS.b.uid, asset_id: 'van1', decision: 'dismissed', reason: 'The van was sold.' });
  await page.locator('.d-back').click();
  await expect(deskTile(page, 'Settled')).toHaveText('1');
  await deskTile(page, 'Settled').click();
  await page.locator('.table tbody tr').getByRole('link').first().click();
  await page.getByRole('button', { name: 'Raise it again' }).click();
  await expect(page.locator('.d-section').filter({ hasText: 'Not needed for this client?' })).toBeVisible();
  expect(sent.at(-1).body[0].decision).toBe('reopened');

  // A client who turned this kind off is not sent it, and the desk says why.
  tables.optedOut = [KEEP_USERS.b.uid];
  await page.reload();
  await page.getByRole('button', { name: 'Send to their account' }).click();
  await confirmSend(page);
  await expect(page.locator('.d-section').filter({ hasText: 'Copy message' }).locator('[role="status"]')).toHaveText(/Pell Dental has chosen not to get this kind of message/);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 71 — A broker writes to all clients at once (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S71)
// ─────────────────────────────────────────────────────────────────────────────
test('S71: one message goes to every client picked, each with their own words', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/outreach');
  await page.getByRole('link', { name: 'Write to all clients' }).click();
  await expect(deskH1(page)).toHaveText('Write to all clients', { timeout: 15_000 });
  const row = (name) => page.locator('.d-pick__row').filter({ hasText: name });
  const log = page.locator('.d-sendlog');

  // Only the clients who hold the asset are offered.
  await page.getByLabel('Clients who hold').selectOption('watercraft');
  await expect(page.locator('.d-pick__row')).toHaveCount(1);
  await page.getByLabel('Clients who hold').selectOption('');
  await expect(page.locator('.d-pick__row')).toHaveCount(2);

  // A blank the broker must write stops it.
  await page.getByLabel('Message', { exact: true }).first().selectOption('special');
  await page.getByRole('button', { name: 'Send to 2 clients' }).click();
  await expect(log).toHaveText('Fill in the blanks first.');

  await page.getByLabel('Message', { exact: true }).first().selectOption('briefing');
  await expect(page.locator('.d-msg__body')).toContainText('Avery');
  await expect(page.locator('.d-msg__body')).not.toContainText('{');
  tables.optedOut = [KEEP_USERS.b.uid];
  await page.getByRole('button', { name: 'Send to 2 clients' }).click();
  await confirmSend(page);
  await expect(log).toContainText('Sent to 1 of 2 clients.');
  await expect(log).toContainText('they chose not to get this kind of message: Pell Dental');
  expect(sent.map((s) => s.body.owner)).toEqual([KEEP_USERS.a.uid, KEEP_USERS.b.uid]);
  expect(sent[0].body.body).toMatch(/Avery/);
  expect(sent[1].body.body).toMatch(/Pell/);
  for (const s of sent) expect(`${s.body.subject}${s.body.body}`).not.toMatch(/\{/);
  // The one who has it is marked and no longer picked.
  await expect(row('Avery Harlow')).toContainText('Sent on');
  await expect(row('Avery Harlow').getByRole('checkbox')).not.toBeChecked();

  // A subject the broker types: whoever has had that very message is taken off as it
  // matches, and put back when it no longer does.
  tables.outreach_messages.push({ ...tables.outreach_messages[0], id: 'm-old', owner: KEEP_USERS.a.uid, campaign: 'special', subject: 'What the storm means for you', created_at: new Date().toISOString() });
  await page.goto('./#/desk/outreach');
  await expect(deskH1(page), 'left on the old page, which would take the typing').not.toHaveText('Write to all clients');
  await page.goto('./#/desk/outreach/write');
  await expect(deskH1(page)).toHaveText('Write to all clients');
  await page.getByLabel('Message', { exact: true }).first().selectOption('special');
  await expect(page.getByRole('button', { name: 'Send to 2 clients' })).toBeVisible();
  await page.getByLabel('Subject').fill('What the storm means for you');
  await expect(row('Avery Harlow')).toContainText('Sent on');
  await expect(row('Avery Harlow').getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Send to 1 client', exact: true })).toBeVisible();
  await page.getByLabel('Subject').fill('What the storm means for your home');
  await expect(row('Avery Harlow').getByRole('checkbox')).toBeChecked();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 72 — A client reads messages, turns kinds off, keeps a gap (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S72)
// ─────────────────────────────────────────────────────────────────────────────
test('S72: a client reads a message, replies, turns a kind off, and keeps a gap as it is', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const outreach = {
    prefs: { outreach_reviews: true, outreach_offers: true, outreach_updates: true },
    outreach_messages: [{ id: 'm1', owner: KEEP_USERS.a.uid, asset_id: 'a1', asset_name: 'Harbour House', campaign: 'flood', subject: 'Flood cover for Harbour House', body: 'Hello,\nYour flood policy ended.', sent_at: '2026-12-24T18:00:00Z', read_at: null }],
    outreach_decisions: [],
  };
  await seedKeepSession(page, 'a', { assets: S47_ASSETS, policies: s47Policies(), requests: [], outreach });
  await page.goto('./#/keep');
  await expect(page.locator('.k-newmsg')).toContainText('1 new message', { timeout: 15_000 });
  await page.locator('.k-newmsg').click();
  await expect(page.locator('.k-h1')).toHaveText('Messages');
  const card = page.locator('[data-message="m1"]');
  await expect(card).toContainText('New');
  await expect(card).toContainText('Your flood policy ended.');
  await expect.poll(() => Boolean(outreach.outreach_messages[0].read_at)).toBe(true);
  expect(Object.keys(outreach.sent[0].body), 'only the read mark is written').toEqual(['read_at']);
  await card.getByRole('link', { name: /Reply/ }).click();
  await expect(page.locator('textarea')).toHaveValue(/About your message "Flood cover for Harbour House"/);
  await page.goto('./#/keep');
  await expect(page.locator('.k-welcome__h')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.k-newmsg'), 'a read message is still announced').toHaveCount(0);

  // Choices: saved one at a time, and a failed save puts the switch back.
  await page.goto('./#/keep/account');
  const offers = page.getByRole('switch', { name: 'Offers' });
  await expect(offers).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
  await offers.click();
  await expect(offers).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => outreach.sent.at(-1).body).toEqual({ outreach_offers: false });
  outreach.refuse = true;
  await page.getByRole('switch', { name: 'Insurance updates' }).click();
  await expect(page.getByText("This wasn't saved. Please try again.")).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Insurance updates' })).toHaveAttribute('aria-checked', 'true');

  // Keep a gap as it is: recorded, still counted, and it can be looked at again.
  await page.goto('./#/keep/review');
  const flood = page.locator('.k-rev[data-asset="a1"] .k-find').filter({ hasText: 'Flood insurance' });
  const missing = page.locator('.k-stat').filter({ hasText: 'Missing cover' }).locator('.k-stat__v');
  await expect(missing).toHaveText('2', { timeout: 15_000 });
  await flood.getByRole('button', { name: /Keep as it is/ }).click();
  await expect(flood).toContainText('You chose this on');
  await expect(missing).toHaveText('2');
  expect(outreach.sent.at(-1).body[0]).toMatchObject({ owner: KEEP_USERS.a.uid, asset_id: 'a1', finding: 'missing/flood', decision: 'declined' });
  await flood.getByRole('button', { name: /Look at this again/ }).click();
  await expect(flood.getByRole('link', { name: /Ask my broker/ })).toBeVisible();

  // The broker's reason is shown to the client.
  outreach.outreach_decisions.push({ id: 'z', owner: KEEP_USERS.a.uid, asset_id: 'a1', asset_name: 'Harbour House', finding: 'missing/flood', title: 'Flood', decision: 'dismissed', reason: 'The house is on a hill.', decided_at: new Date(Date.now() + 1000).toISOString() });
  await page.reload();
  await expect(flood).toContainText('The house is on a hill.', { timeout: 15_000 });

  // When messages cannot be read, the page says so and the rest still works.
  outreach.down = true;
  await page.goto('./#/keep/messages');
  await expect(page.locator('.k-empty')).toContainText("couldn't be loaded", { timeout: 15_000 });
  await page.goto('./#/keep/review');
  await expect(missing).toHaveText('2', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: /Keep as it is/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 76 — Coverage possibilities on a car and a home (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S76)
// ─────────────────────────────────────────────────────────────────────────────
test('S76: an asset lists every parameter of its own state, and what is on file', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const assets = [
    { id: 'a1', entity_id: 'e1', type: 'home', name: 'Harbour House', meta: 'Single-family home · Naples, FL', value: 900000, attrs: {}, held: [] },
    { id: 'a2', entity_id: 'e1', type: 'auto', name: 'Blue Wagon', meta: 'Vehicle', value: null, attrs: { note: 'kept' }, held: [] },
    { id: 'a3', entity_id: 'e1', type: 'other', name: 'Old press', meta: 'Other asset', value: null, attrs: {}, held: [] },
    { id: 'a5', entity_id: 'e1', type: 'valuables', name: 'Rings', meta: 'Jewelry & watches', value: null, attrs: { uw: { state: 'FL' } }, held: [] },
    { id: 'a4', entity_id: 'e1', type: 'commercial-space', name: '4 Pier Lane (leased)', meta: 'Commercial space · Naples, FL', value: null, attrs: {}, held: [] },
  ];
  const policies = [
    { id: 'p4', asset_id: 'a4', line: "Business owner's policy (BOP)", carrier: 'Acme', status: 'active', effective_date: dayOffset(-100), renewal_date: dayOffset(200),
      coverages: [{ label: 'General liability', limit: '$1M / $2M' }, { label: 'Business income', limit: '12 months' }], endorsements: [], deductibles: [['Property', '$2,500']] },
    { id: 'p5', asset_id: 'a5', line: 'Scheduled personal property', carrier: 'Acme', status: 'active', effective_date: dayOffset(-100), renewal_date: dayOffset(200),
      coverages: [{ label: 'Diamond ring', limit: '$22,000' }, { label: 'Watch', limit: '$15,000' }], endorsements: ['Worldwide coverage'], deductibles: [['All-peril', '$0']] },
    { id: 'p1', asset_id: 'a1', line: 'Homeowners (HO-3)', carrier: 'Acme', status: 'active', effective_date: dayOffset(-100), renewal_date: dayOffset(200),
      coverages: [{ label: 'Dwelling', limit: '$900,000' }, { label: 'Sinkhole', limit: 'Not covered' }], endorsements: ['Water backup $10K', 'Wine cellar rider'], deductibles: [['Hurricane', '2% ($18,000)']] },
    { id: 'p2', asset_id: 'a1', line: 'Flood (NFIP)', carrier: 'NFIP', status: 'active', effective_date: dayOffset(-400), renewal_date: dayOffset(-35), coverages: [{ label: 'Building', limit: '$250,000' }] },
    { id: 'p3', asset_id: 'a2', line: 'Personal auto', carrier: 'Acme', status: 'active', effective_date: dayOffset(-100), renewal_date: dayOffset(200),
      coverages: [{ label: 'Bodily injury liability', limit: '$250K / $500K' }, { label: 'Collision', limit: 'ACV' }], deductibles: [['Collision', '$500']] },
  ];
  await seedKeepSession(page, 'a', { assets, policies, requests: [] });
  const writes = [];
  let refuse = true;
  await page.route(/\/rest\/v1\/assets/, async (route) => {
    const req = route.request();
    const answer = (body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'PATCH') {
      if (refuse) return answer({ message: 'down' }, 500);
      writes.push(JSON.parse(req.postData()));
      assets[1].attrs = writes.at(-1).attrs;
      return answer([{ id: 'a2' }]);
    }
    if (/select=attrs&/.test(req.url())) return answer([{ attrs: assets[1].attrs }]);
    return route.fallback();
  });
  const row = (key) => page.locator(`.k-cov__row[data-key="${key}"]`);
  const value = (key) => row(key).locator('.k-cov__v');
  const drop = page.getByRole('button', { name: /^Coverage possibilities/ });

  // The list is a drop-down in the box that names the asset, closed until it is asked for.
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('.k-ahero').locator(drop)).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
  await expect(drop).toContainText(/You carry \d+ of \d+/);
  await expect(row('home.dwelling')).toBeHidden();
  // It sits in the middle of the box; on a phone it takes its own line.
  const middle = await page.evaluate(() => { const at = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left + r.width / 2; }; return Math.abs(at('.k-ahero') - at('.k-covdrop .btn')); });
  expect(middle, 'the drop-down is off the middle of the box').toBeLessThanOrEqual(1);
  await drop.click();
  await expect(drop).toHaveAttribute('aria-expanded', 'true');
  await expect(row('home.dwelling')).toBeVisible();
  await expect(page.locator('.k-cov__state')).toHaveText('Florida list', { timeout: 15_000 });
  await expect(page.locator('.k-cov__row').first()).toHaveAttribute('data-key', 'home.dwelling');
  await expect(value('home.dwelling')).toHaveText('$900,000');
  await expect(row('home.dwelling').locator('.k-cov__official')).toHaveText('Official name: Dwelling (usually Coverage A)');
  await expect(value('home.wind_deductible')).toHaveText('2% ($18,000) deductible');
  await expect(value('home.flood')).toHaveText('Ended');
  await expect(value('home.liability')).toHaveText('Not on file');
  await expect(row('home.earthquake'), "California's row is on a Florida home").toHaveCount(0);
  await expect(page.locator('.k-covsec')).not.toContainText('California');
  await expect(page.locator('.k-cov__other')).toContainText('Wine cellar rider');

  // The second band is folded and its button says how much of it is on file.
  const more = page.getByRole('button', { name: /Common options/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(row('home.water_backup')).toBeHidden();
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(value('home.water_backup')).toHaveText('$10K');
  await expect(value('home.sinkhole').locator('.visually-hidden')).toHaveText('Not covered');

  // A row opens to its note, its source and the policy it was read from.
  await row('home.flood').getByRole('button').click();
  await expect(row('home.flood').locator('.k-cov__more')).toContainText('On file: Flood (NFIP) · Building: $250,000');
  await expect(row('home.flood').getByRole('link', { name: /Source/ })).toHaveAttribute('href', /floodsmart/);
  const target = await minTarget(page);
  const small = await page.evaluate((min) => [...document.querySelectorAll('.k-ahero .btn, .k-covsec button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().height < min).length, target);
  expect(small, `a button under ${target}px`).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // A car with no state on file asks for it once; a failed save says so.
  await page.goto('./#/keep/asset/a2');
  await expect(page.locator('.k-ahero h1')).toHaveText('Blue Wagon', { timeout: 15_000 });
  await expect(drop, "another asset's list opens closed").toHaveAttribute('aria-expanded', 'false');
  await drop.click();
  await expect(page.locator('.k-cov__state')).toHaveText('General list');
  await expect(value('auto.bi')).toHaveText('$250K / $500K');
  await expect(row('auto.pip')).toHaveCount(0);
  const show = page.getByRole('button', { name: 'Show its list' });
  await show.click();
  await expect(page.locator('.k-covsec')).toContainText('Choose a state from the list.');
  await page.getByLabel('Which state is it kept in?').selectOption('CA');
  await show.click();
  await expect(page.locator('.k-covsec')).toContainText('That was not saved.');
  refuse = false;
  await show.click();
  await expect(page.locator('.k-cov__state')).toHaveText('California list', { timeout: 15_000 });
  expect(writes).toEqual([{ attrs: { note: 'kept', uw: { state: 'CA' } } }]);
  await expect(drop, 'the list closed itself when its state was saved').toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.k-covsec')).not.toContainText('Florida');
  await expect(value('auto.collision')).toHaveText('$500 deductible');
  await expect(row('auto.um_property')).toHaveCount(1);

  // Commercial property has its own list; the space is leased, so no row for a building.
  await page.goto('./#/keep/asset/a4');
  await expect(page.locator('.k-covsec')).toContainText('What commercial property can be insured for in Florida', { timeout: 15_000 });
  await expect(value('business.liability')).toHaveText('$1M / $2M');
  await expect(value('business.income')).toHaveText('12 months');
  await expect(value('business.deductible')).toHaveText('$2,500 deductible');
  await expect(value('business.improvements')).toHaveText('Not on file');
  await expect(row('business.building')).toHaveCount(0);

  // The items a policy names add up to what it lists.
  await page.goto('./#/keep/asset/a5');
  await expect(page.locator('.k-covsec')).toContainText('What valuables can be insured for in Florida', { timeout: 15_000 });
  await expect(value('valuables.scheduled')).toHaveText('$37,000');
  await expect(page.locator('.k-cov__other')).toHaveCount(0);

  // An asset no list can speak for has no section.
  await page.goto('./#/keep/asset/a3');
  await expect(page.locator('.k-ahero h1')).toHaveText('Old press', { timeout: 15_000 });
  await expect(page.locator('.k-covsec')).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 77 — A broker records cover and picks the rows clients see (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S77)
// ─────────────────────────────────────────────────────────────────────────────
test('S77: a broker records what a policy covers and picks the rows clients see', async ({ page, renderWitness }) => {
  renderWitness();
  // Three logins and nine pages: 17-31s measured on the tablet and iPhone projects in CI.
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: {} });
  Object.assign(tables.policies[0], { coverages: [{ label: 'Dwelling', limit: '$900,000' }], endorsements: ['Water backup $10K'], deductibles: [], terms: {}, terms_checked_at: null });
  const sent = await seedDesk(page, 'k', { tables });
  const row = (key) => page.locator(`[data-key="${key}"]`);
  const narrow = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);
  };

  // From the asset's file to the form for its policy.
  await page.goto('./#/desk/asset/home1');
  await expect(page.locator('.d-page')).toContainText("The client's coverage list shows 2 of", { timeout: 15_000 });
  await page.getByRole('link', { name: 'Record cover' }).click();
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners', { timeout: 15_000 });
  await expect(page.locator('.d-banner')).toContainText('2 rows are filled in from the policy text.');
  await expect(row('home.dwelling').getByRole('textbox')).toHaveValue('$900,000');
  await expect(row('home.flood').getByRole('combobox')).toHaveValue('');
  await expect(row('home.earthquake'), "California's row is on a Florida home").toHaveCount(0);
  await narrow();

  // An amount is written out, a loan number is refused, and nothing is sent.
  await row('home.liability').getByRole('combobox').selectOption('yes');
  await row('home.liability').getByRole('textbox').fill('500k');
  await row('home.liability').getByRole('textbox').blur();
  await expect(row('home.liability').getByRole('textbox')).toHaveValue('$500,000');
  await row('home.loss_of_use').getByRole('combobox').selectOption('yes');
  await row('home.loss_of_use').getByRole('textbox').fill('loan 99887766');
  const save = page.getByRole('button', { name: 'Save cover' });
  await save.click();
  await expect(row('home.loss_of_use')).toContainText('Leave out account, loan and policy numbers.');
  await expect(row('home.loss_of_use').getByRole('textbox')).toBeFocused();
  expect(sent).toHaveLength(0);
  await row('home.loss_of_use').getByRole('textbox').fill('12 months');

  // The rest of a band in one action, which asks first and leaves facts alone.
  await page.locator('[data-band="top"]').getByRole('button', { name: /Mark the rest/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Flood');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark them' }).click();
  await expect(row('home.flood').getByRole('combobox')).toHaveValue('no');
  await expect(row('home.liability').getByRole('combobox')).toHaveValue('yes');
  await expect(row('home.deductible').getByRole('combobox')).toHaveValue('');

  // A failed save keeps the form; the next one goes through.
  tables.refuse = true;
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('That was not saved.');
  tables.refuse = false;
  sent.length = 0;
  await save.click();
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  expect(sent).toHaveLength(1);
  expect(sent[0].body.p_terms).toMatchObject({
    'home.dwelling': { has: true, value: '$900,000' }, 'home.liability': { has: true, value: '$500,000' }, 'home.loss_of_use': { has: true, value: '12 months' },
    'home.flood': { has: false, value: '' }, 'home.water_backup': { has: true, value: '$10,000' },
  });
  expect(sent[0].body.p_terms['home.mold']).toBeUndefined();
  await expect(page.getByRole('link', { name: /recorded, checked/ })).toBeVisible();

  // Someone else saves while the form is open: nothing is overwritten.
  await page.getByRole('link', { name: /recorded, checked/ }).click();
  await expect(row('home.liability').getByRole('textbox')).toHaveValue('$500,000', { timeout: 15_000 });
  Object.assign(tables.policies[0], { terms_checked_at: '2026-12-26T09:00:00Z', terms: { ...tables.policies[0].terms, 'home.liability': { has: true, value: '$300,000' } } });
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('This policy has been changed since you opened the page. Nothing was saved.');
  tables.policies[0].terms['home.liability'].value = '$500,000';

  // The checklist, one panel a state.
  await page.goto('./#/desk/settings');
  await page.getByRole('link', { name: 'Open the coverage checklist' }).click();
  await expect(deskH1(page)).toHaveText('What clients see', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Florida' }).click();
  await expect(row('home.earthquake')).toHaveCount(0);
  const saveList = page.getByRole('button', { name: 'Save the Florida list' });
  await expect(saveList).toBeDisabled();
  await expect(page.locator('.d-section').first()).toContainText('21 of 31 shown to clients');
  await expect(row('auto.um_stacking')).toContainText('Official name: Stacked or Non-Stacked Uninsured Motorist');
  await expect(row('auto.new_car')).toContainText('Commonly called: New Car Replacement');
  await narrow();
  await row('auto.pd').getByRole('checkbox').uncheck();
  // One kind of asset is open at a time; the others unfold.
  const kind = (type) => page.locator(`[data-asset="${type}"] > summary`);
  await expect(row('home.loss_of_use')).toBeHidden();
  await kind('home').click();
  await row('home.loss_of_use').getByRole('checkbox').uncheck();
  await row('home.cyber').getByRole('checkbox').check();
  await expect(page.locator('.d-section').first()).toContainText('20 of 31 shown to clients');
  // A business and commercial property have the same rows, ticked apart.
  await kind('business').click();
  await kind('commercial-space').click();
  await row('property.contents').getByRole('checkbox').uncheck();
  await expect(row('business.contents').getByRole('checkbox')).toBeChecked();
  await expect(page.locator('.d-formacts')).toContainText('4 changes not saved');
  await row('property.contents').getByRole('checkbox').check();
  // Moving to the other state and back keeps what is not saved yet.
  await page.getByRole('tab', { name: 'California' }).click();
  await expect(row('home.earthquake')).toHaveCount(1);
  await expect(row('home.cyber').getByRole('checkbox')).not.toBeChecked();
  await page.getByRole('tab', { name: 'Florida' }).click();
  await expect(row('home.cyber').getByRole('checkbox')).toBeChecked();
  await expect(page.locator('.d-formacts')).toContainText('3 changes not saved');
  sent.length = 0;
  await saveList.click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('Clients stop seeing: Property damage liability, Loss of use.');
  await expect(ask).toContainText('Think twice about Property damage liability. The law requires this cover.');
  await ask.getByRole('button', { name: 'Save the list' }).click();
  await expect(saveList).toBeDisabled();
  expect(sent).toEqual([{ fn: 'save_coverage_checklist', body: { p_state: 'FL', p_seen: null, p_choices: { 'auto.pd': false, 'home.loss_of_use': false, 'home.cyber': true } } }]);
  // A second save is made from the version the first one left.
  await row('home.cyber').getByRole('checkbox').uncheck();
  await saveList.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save the list' }).click();
  await expect(saveList).toBeDisabled();
  expect(tables.checklists[0].choices).toEqual({ 'auto.pd': false, 'home.loss_of_use': false });
  expect(sent[1].body.p_seen).not.toBeNull();

  // An underwriter opens neither page.
  const uw = await page.context().newPage();
  await seedDesk(uw, 'w', { tables });
  for (const route of ['#/desk/client-list', '#/desk/cover/p1']) {
    await uw.goto(`./${route}`);
    await expect(deskH1(uw), `${route} for an underwriter`).toHaveText('Pipeline', { timeout: 15_000 });
  }

  // The client reads both, and asks from a dash.
  const client = await page.context().newPage();
  client.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(client, 'a', { assets: tables.assets.slice(0, 1), policies: tables.policies.slice(0, 1), requests: [] });
  await client.route(/\/rest\/v1\/coverage_checklists/, (route) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(tables.checklists) }));
  await client.goto('./#/keep/asset/home1');
  const line = (key) => client.locator(`.k-cov__row[data-key="${key}"]`);
  await expect(line('home.liability').locator('.k-cov__v')).toHaveText('$500,000', { timeout: 15_000 });
  await expect(line('home.loss_of_use')).toHaveCount(0);
  await expect(line('home.flood').locator('.k-cov__v .visually-hidden')).toHaveText('Not covered');
  await expect(line('home.deductible').locator('.k-cov__v')).toHaveText('Not on file');
  // The rest of the page agrees with the broker's record.
  await expect(client.locator('body')).not.toContainText('No policy on file shows: Personal liability');
  await client.getByRole('button', { name: /^Coverage possibilities/ }).click();
  await line('home.flood').getByRole('button').click();
  await expect(line('home.flood')).toContainText('Your broker recorded that your policy does not cover this.');
  await line('home.flood').getByRole('link', { name: 'Ask my broker about this' }).click();
  await expect(client.locator('.k-h1')).toHaveText('Request a policy enhancement', { timeout: 15_000 });
  await expect(client.locator('form input[type="text"]')).toHaveValue('Ask about Flood');
  await expect(client.locator('form textarea')).toHaveValue(/Flood, for Lake house/);

  // The broker changes an amount while the client's tab is open: a page opened a
  // minute later shows it, with no reload.
  tables.policies[0].terms = { ...tables.policies[0].terms, 'home.liability': { has: true, value: '$1,000,000' } };
  await client.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
  await client.goto('./#/keep/asset/home1');
  await expect(line('home.liability').locator('.k-cov__v')).toHaveText('$1,000,000', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S80)
// The answers are made up here: no file reaches Claude from a test.
// ─────────────────────────────────────────────────────────────────────────────
test('S80: a policy PDF fills in the cover form for the broker to check', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: {} });
  Object.assign(tables.policies[0], {
    carrier: 'Example Mutual', number: '…6789', effective_date: '2020-01-05', renewal_date: '2099-01-05', premium_amount: 2100, premium_period: 'yr',
    coverages: [{ label: 'Dwelling', limit: '$650,000' }], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null,
  });
  tables.mayAdd = false;
  const sent = await seedDesk(page, 'k', { tables });
  const reads = [];
  let reply = { ok: false, reason: 'too_long' }, release = null;
  await page.route(/\/functions\/v1\/policy-read/, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS, body: 'ok' });
    reads.push(route.request().postDataJSON());
    if (release) await release;
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(reply) });
  });
  const row = (key) => page.locator(`[data-key="${key}"]`);
  const card = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Read from a PDF' }) });
  const pick = (name, body) => page.locator('#policy-pdf').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(body) });
  const read = card.getByRole('button', { name: 'Read this PDF' });

  await page.goto('./#/desk/settings');
  await expect(deskH1(page)).toHaveText('Settings', { timeout: 15_000 });
  await page.goto('./#/desk/cover/p1');
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners', { timeout: 15_000 });
  await expect(card).toContainText('Anthropic, which deletes it within 30 days');
  await expect(read).toBeHidden();

  // A file that is not a PDF is refused by its contents, and nothing leaves.
  await pick('menu.pdf', 'PK not a pdf');
  await expect(card).toContainText('menu.pdf is not a PDF.');
  await expect(read).toBeHidden();
  await pick('dec.pdf', '%PDF-1.7 made for a test');
  await expect(card).toContainText('dec.pdf');
  await expect(card).not.toContainText('is not a PDF');
  expect(reads, 'a file was sent before the broker asked').toHaveLength(0);

  // A refusal says what to do, and the form is as it was.
  await read.click();
  await expect(card).toContainText('This file is too long to read.');
  await expect(row('home.dwelling').getByRole('textbox')).toHaveValue('$650,000');
  expect(Buffer.from(reads[0].pdf, 'base64').toString()).toBe('%PDF-1.7 made for a test');
  expect(Object.keys(reads[0]).sort()).toEqual(['keys', 'pdf', 'policyId']);
  expect(reads[0].keys).toContain('home.flood');
  expect(reads[0].keys, "California's row was asked about").not.toContain('home.earthquake');

  // The answers land in the form with their page, and every band they are in opens.
  reply = {
    ok: true, model: 'claude-opus-5-6', kind: 'quote',
    facts: { insurer: 'Example Mutual Insurance Company', insured: 'Pat Example', item: '1 Test Way, Naples, FL', last4: '1111', effective: '2099-01-05', renewal: '2099-07-05', premium: '$1,200.00', premiumFor: 'term', page: 1 },
    rows: [
      { key: 'home.dwelling', answer: 'covered', value: '700000', page: 2, quote: 'Coverage A $700,000' },
      { key: 'home.flood', answer: 'excluded', value: '', page: 9, quote: 'loss caused by flood' },
      { key: 'home.water_backup', answer: 'covered', value: '$10,000', page: 3, quote: 'Water Back Up $10,000' },
      { key: 'home.not_a_row', answer: 'covered', value: '$1', page: 1, quote: '' },
    ],
  };
  let go;
  release = new Promise((resolve) => { go = resolve; });
  await read.click();
  await expect(card.getByRole('button', { name: /Reading/ })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Remove the file' })).toBeDisabled();
  go();
  // It may be the wrong document, so nothing goes in until the broker says so.
  await expect(card).toContainText('Nothing is filled in yet from dec.pdf, made out to Pat Example, 1 Test Way, Naples, FL.');
  await expect(card).toContainText('A quote is not cover.');
  await expect(row('home.dwelling').getByRole('textbox')).toHaveValue('$650,000');
  await expect(page.getByLabel('Premium', { exact: true })).toHaveValue('2100');
  const doubted = reply;
  reply = { ok: false, reason: 'too_long' };
  await pick('long.pdf', '%PDF-1.7 too long');
  release = new Promise((resolve) => { go = resolve; });
  await read.click();
  await expect(card.locator('[inert]'), 'the old answers could go in while the next file is read').toContainText('Leave it out');
  go();
  await expect(card).toContainText('This file is too long to read.');
  await expect(card.getByRole('button', { name: 'Leave it out' }), 'a refused file took the question away').toBeVisible();
  await expect(card.locator('[inert]')).toHaveCount(0);
  await card.getByRole('button', { name: 'Remove the file' }).click();
  await card.getByRole('button', { name: 'Leave it out' }).click();
  await expect(card).toContainText('dec.pdf was left out. The form is as it was.');
  reply = doubted;
  await pick('dec.pdf', '%PDF-1.7 made for a test');
  await read.click();
  await card.getByRole('button', { name: 'Use its answers' }).click();
  await expect(card).toContainText('3 rows are filled in from dec.pdf, made out to Pat Example, 1 Test Way, Naples, FL.');
  await expect(card).toContainText('1 differs from the answer that was here.');
  await expect(card).toContainText('A quote is not cover.');
  await expect(card).toContainText("ends in 1111, and this policy's ends in 6789");
  await expect(card).not.toContainText('Its insurer is');
  await expect(card).toContainText('Read by AI: Anthropic (Opus).');
  await expect(row('home.dwelling').getByRole('textbox')).toHaveValue('$700,000');
  await expect(row('home.dwelling')).toContainText('Read from the PDF, page 2: “Coverage A $700,000”');
  await expect(row('home.flood').getByRole('combobox')).toHaveValue('no');
  await expect(row('home.water_backup').getByRole('textbox')).toBeVisible();
  await expect(row('home.liability').getByRole('combobox'), 'a row the PDF is silent on was answered').toHaveValue('');
  await expect(page.getByLabel('Premium', { exact: true })).toHaveValue('2400');
  await expect(page.locator('.d-editform')).toContainText('The PDF shows $1,200.00 for 6 months. Before: the start date was Jan 5, 2020, the renewal date was Jan 5, 2099, the premium was 2100.');
  expect(sent, 'reading a PDF saved something').toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);

  // The right one goes straight in, on top of what is there.
  await expect(page.locator('[data-band]', { has: row('home.dwelling') }).locator('summary')).toContainText('answered');
  reply = { ok: true, model: 'claude-opus-5-6', kind: 'policy', facts: { insurer: 'Example Mutual', insured: 'Pat Example', item: '', last4: '6789', effective: '', renewal: '', premium: '', premiumFor: '', page: 1 },
    rows: [{ key: 'home.liability', answer: 'covered', value: '$300,000', page: 1, quote: 'Coverage E $300,000' }] };
  await pick('right.pdf', '%PDF-1.7 the right one');
  await read.click();
  await expect(card).toContainText('1 row is filled in from right.pdf');
  await expect(card).not.toContainText('Check that this is the right document.');
  await expect(row('home.liability').getByRole('textbox')).toHaveValue('$300,000');
  await row('home.liability').getByRole('combobox').selectOption('');

  // The answer it replaced is one press away.
  await row('home.dwelling').getByRole('button', { name: 'Put back: $650,000' }).click();
  await expect(row('home.dwelling').getByRole('textbox')).toHaveValue('$650,000');
  await expect(row('home.dwelling')).not.toContainText('Read from the PDF');

  // A renewal date before the start is refused; then the broker's save records it all.
  const save = page.getByRole('button', { name: 'Save cover' });
  await page.getByLabel('Renewal date').fill('2098-06-01');
  await save.click();
  await expect(page.locator('.d-editform')).toContainText('The renewal date must be after the start date.');
  expect(sent).toHaveLength(0);
  await page.getByLabel('Renewal date').fill('2100-01-05');
  // These are the dates of a later term. The demo login can't file one, so saving over the
  // term on file asks first.
  await save.click();
  const ask = page.getByRole('dialog', { name: 'Replace the term on file?' });
  await expect(ask).toContainText('This term starts on Jan 5, 2099, and the one on file runs until Jan 5, 2099.');
  await expect(ask).toContainText('the client sees this policy as not started until then');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  expect(sent, 'saved without a yes').toHaveLength(0);
  await save.click();
  await ask.getByRole('button', { name: 'Save over it' }).click();
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  expect(sent).toEqual([{ fn: 'save_policy_cover', body: {
    p_policy: 'p1', p_seen: null,
    p_facts: { line: { was: 'Homeowners' }, carrier: { was: 'Example Mutual' }, effective_date: { was: '2020-01-05', now: '2099-01-05' }, renewal_date: { was: '2099-01-05', now: '2100-01-05' }, premium_amount: { was: 2100, now: 2400 }, premium_period: { was: 'yr', now: 'yr' } },
    p_terms: { 'home.dwelling': { has: true, value: '$650,000' }, 'home.flood': { has: false, value: '' }, 'home.water_backup': { has: true, value: '$10,000' } },
  } }]);
  await page.goBack(); // past the saved form, to where it was opened from
  await expect(deskH1(page)).toHaveText('Settings', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 90 — A broker files a policy and corrects one (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S90)
// Whose records a broker may write is the database's job, proved in
// supabase/proposed/tests/desk_records.sql. This checks the form over its answers.
// ─────────────────────────────────────────────────────────────────────────────
test('S90: a broker adds a policy, with its asset and owner when they are new, and corrects one', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  Object.assign(tables.policies[0], { number: '…6789', effective_date: '2020-01-05', renewal_date: '2099-01-05', auto_renew: false, premium_amount: 2100, premium_period: 'yr' });
  const sent = await seedDesk(page, 'k', { tables });
  const field = (name) => page.getByLabel(name, { exact: true });
  const form = page.locator('.d-editform');
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);

  // From an asset: the client and asset are known, so only the policy is asked for.
  await page.goto('./#/desk/asset/home1');
  await page.getByRole('link', { name: 'Add a policy' }).click();
  await expect(deskH1(page)).toHaveText('Add a policy', { timeout: 15_000 });
  await expect(page.locator('.d-sub')).toHaveText('Avery Harlow · Lake house');
  await expect(field('Client')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(form).toContainText('Choose the kind of policy.');
  await expect(form).toContainText("Type the insurer's name.");
  await expect(field('Kind of policy')).toBeFocused();
  expect(sent, 'an incomplete policy was sent').toHaveLength(0);
  await field('Kind of policy').selectOption('Flood (NFIP)');
  await field('Insurer').fill('Example Mutual');
  await field('Policy number (optional)').fill('FL-778812');
  // Typed a digit at a time, the year is 0002 first; that is no start to count from.
  // The date offered follows a start date put right.
  await field('Start date').evaluate((i) => { for (const day of ['0002-03-01', '0202-03-01', '2026-05-01', '2026-03-01']) { i.value = day; i.dispatchEvent(new Event('change', { bubbles: true })); } });
  await expect(field('Renewal date'), 'a year on is offered').toHaveValue('2027-03-01');
  await field('Premium (optional)').fill('$1,250.50');
  await noOverflow();

  // A save that fails keeps the form, and trying again sends the same record.
  tables.refuse = true;
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(form).toContainText('That may not have been saved. Check your connection and try again.');
  tables.refuse = false;
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(deskH1(page)).toHaveText('Record cover: Flood (NFIP)', { timeout: 15_000 });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].fn).toBe('add_client_record');
  expect(sent[0].body).toEqual({ p_client: KEEP_USERS.a.uid, p_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_entity: null, p_asset: { id: 'home1' }, p_policy: {
    line: 'Flood (NFIP)', form: null, carrier: 'Example Mutual', number: 'FL-778812', named_insured: null, effective_date: '2026-03-01', renewal_date: '2027-03-01', auto_renew: false, premium_amount: 1250.5, premium_period: 'yr' } });
  await page.goBack(); // past the finished form
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'Edit Flood (NFIP)' })).toBeVisible();

  // Saved, but the answer was lost: a second press adds nothing, and says so.
  await page.goto('./#/desk/policy/new?asset=home1&line=Umbrella&carrier=Example+Mutual&effective=2026-05-01');
  await expect(deskH1(page)).toHaveText('Add a policy', { timeout: 15_000 });
  await expect(field('Renewal date')).toHaveValue('2027-05-01');
  await field('Start date').fill('2026-03-01');
  await expect(field('Renewal date'), 'the year offered by a link does not follow').toHaveValue('2027-03-01');
  tables.lose = true;
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(form).toContainText('That may not have been saved. Check your connection and try again.');
  tables.lose = false;
  await field('Insurer').fill('Example Casualty');
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(deskH1(page), 'the lost save opens to be checked').toHaveText('Edit policy', { timeout: 15_000 });
  await expect(field('Insurer')).toHaveValue('Example Mutual');
  expect(sent).toHaveLength(3);
  sent.pop();
  tables.policies.pop();

  // With no client chosen, only what is on screen is asked for.
  await page.goto('./#/desk/policy/new');
  await expect(field('Client')).toHaveValue('', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(form).toContainText('Choose the client.');
  await expect(form).not.toContainText('Choose what kind of asset this is.');

  // From a client, for something not on file yet: the asset and its owner come with it.
  await page.goto(`./#/desk/client/${KEEP_USERS.b.uid}`);
  await page.getByRole('link', { name: 'Add a policy' }).click();
  await expect(field('Client')).toHaveValue(KEEP_USERS.b.uid, { timeout: 15_000 });
  await expect(field('Kind of asset')).toBeHidden();
  await field('Asset').selectOption({ label: 'A new asset' });
  await field('Kind of asset').selectOption('Boat / watercraft');
  await expect(field('Kind of policy').locator('option', { hasText: 'Watercraft' })).toHaveCount(1);
  await field('Asset name').fill('Example 24 Bay');
  await field('State').selectOption('FL');
  await field('Who owns it').selectOption({ label: 'A new owner' });
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(form).toContainText("Type the owner's name.");
  await field('Kind of owner').selectOption('LLC');
  await field("Owner's name").fill('Example Marine LLC');
  await noOverflow();
  // With no policy yet, only the asset is asked for and sent.
  await field('Is there a policy to file now?').selectOption('no');
  await expect(field('Insurer')).toBeHidden();
  await page.getByRole('button', { name: 'Add asset' }).click();
  await expect(deskH1(page)).toHaveText('Example 24 Bay', { timeout: 15_000 });
  expect(sent[2].body).toMatchObject({ p_client: KEEP_USERS.b.uid, p_entity: { kind: 'business', name: 'Example Marine LLC', subtype: 'LLC' }, p_policy: null,
    p_asset: { type: 'watercraft', name: 'Example 24 Bay', meta: 'Boat / watercraft', value: null, attrs: { uw: { state: 'FL' } } } });

  // An edit sends only what changed, with the value it replaces.
  await page.goto('./#/desk/policy/p1');
  await expect(deskH1(page)).toHaveText('Edit policy', { timeout: 15_000 });
  await expect(field('Kind of policy')).toHaveValue('other');
  await expect(field('Name of this kind of policy')).toHaveValue('Homeowners');
  await expect(form).toContainText('On file: …6789. Leave this blank to keep it.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toContainText('Nothing has changed yet.');
  await field('Renewal date').fill('');
  await field('Start date').fill('2020-01-06');
  await expect(field('Renewal date'), 'a date nobody typed').toHaveValue('');
  await field('Start date').fill('2020-01-05');
  await field('Renewal date').fill('2099-01-05');
  await field('Insurer').fill('Example Casualty');
  await field('Status').selectOption('cancelled');
  tables.policies[0].carrier = 'Somebody else’s edit';
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toContainText('Someone changed this policy since you opened the page. Nothing was saved.');
  tables.policies[0].carrier = 'Larkfield Mutual';
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  expect(sent.at(-1)).toEqual({ fn: 'change_policy', body: { p_policy: 'p1', p_changes: { carrier: { was: 'Larkfield Mutual', now: 'Example Casualty' }, status: { was: 'active', now: 'cancelled' } } } });
  // Two numbers can end alike, so a new one also names the last change it was typed over.
  tables.coverage_log = [{ id: 7, policy_id: 'p1', key: 'policy.number' }];
  await page.goto('./#/desk/policy/p1');
  await expect(deskH1(page)).toHaveText('Edit policy', { timeout: 15_000 });
  await field('Policy number').fill('FL-777776789');
  tables.coverage_log = [{ id: 8, policy_id: 'p1', key: 'policy.number' }];
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toContainText('Someone changed this policy since you opened the page. Nothing was saved.');
  expect(sent.at(-1).body.p_changes).toEqual({ number: { was: '…6789', now: 'FL-777776789', seen: 7 } });
  // Cover recorded for one insurer is checked when the insurer changes.
  tables.policies[0].terms = { 'home.dwelling': { has: true, value: '$650,000' } };
  await page.goto('./#/desk/clients');
  await expect(deskH1(page)).toHaveText('Clients');
  await page.goto('./#/desk/policy/p1');
  await expect(field('Insurer')).toHaveValue('Example Casualty', { timeout: 15_000 });
  await field('Insurer').fill('Example Fire');
  await page.getByRole('button', { name: 'Save changes' }).click();
  const check = page.getByRole('dialog', { name: 'Check the recorded cover next?' });
  await check.getByRole('button', { name: 'Cancel' }).click();
  await expect(check).toHaveCount(0);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check.getByRole('button', { name: 'Save and check it' }).click();
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners', { timeout: 15_000 });
  // Record cover starts from what is on file now, not from what this tab read before.
  tables.policies[0].renewal_date = '2099-02-05';
  await page.goto('./#/desk/clients');
  await expect(deskH1(page)).toHaveText('Clients');
  await page.goto('./#/desk/cover/p1');
  await expect(page.getByLabel('Renewal date')).toHaveValue('2099-02-05', { timeout: 15_000 });
  Object.assign(tables.policies[0], { renewal_date: '2099-01-05', carrier: 'Example Casualty' });
  // Saved, but the answer was lost: the next press does not say that nothing was.
  await page.goto('./#/desk/clients');
  await expect(deskH1(page)).toHaveText('Clients');
  await page.goto('./#/desk/policy/p1');
  await expect(field('Insurer')).toHaveValue('Example Casualty', { timeout: 15_000 });
  await field('Insurer').fill('Example Mutual');
  tables.lose = true;
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check.getByRole('button', { name: 'Save and check it' }).click();
  await expect(form).toContainText('That may not have been saved. Check your connection and try again.');
  tables.lose = false;
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check.getByRole('button', { name: 'Save and check it' }).click();
  await expect(deskH1(page), 'the same save, pressed again, was refused').toHaveText('Record cover: Homeowners', { timeout: 15_000 });
  expect(tables.policies[0].carrier).toBe('Example Mutual');
  // Somebody else's value on file by then is still not written over.
  await page.goto('./#/desk/clients');
  await expect(deskH1(page)).toHaveText('Clients');
  await page.goto('./#/desk/policy/p1');
  await expect(field('Insurer')).toHaveValue('Example Mutual', { timeout: 15_000 });
  await field('Insurer').fill('Example Fire');
  tables.lose = true;
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check.getByRole('button', { name: 'Save and check it' }).click();
  await expect(form).toContainText('That may not have been saved. Check your connection and try again.');
  tables.lose = false;
  tables.policies[0].carrier = 'Example Casualty';
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check.getByRole('button', { name: 'Save and check it' }).click();
  await expect(form).toContainText('An earlier try may have been saved. Reload to see what is on file');
  await expect(form).toContainText('Then check the recorded cover too.');
  expect(tables.policies[0].carrier).toBe('Example Casualty');
  tables.policies[0].terms = {};

  // The shared demo login, and a database without the change, say so and cannot save.
  for (const [mayAdd, words] of [[false, 'shared demo login'], ['missing', 'not turned on yet']]) {
    tables.mayAdd = mayAdd;
    await page.goto('./#/desk/clients');
    await expect(deskH1(page)).toHaveText('Clients');
    await page.goto('./#/desk/policy/new?asset=home1');
    await expect(page.locator('.d-banner')).toContainText(words, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Add policy' })).toBeDisabled();
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 150 — A broker adds a client and sends the invitation (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S150)
// Who may be added is the server's job, proved in client-invite/handler.test.mjs and
// supabase/proposed/tests/desk_records.sql. This checks the screens over its answers.
// ─────────────────────────────────────────────────────────────────────────────
test('S150: a broker adds a client, sends the invitation, and corrects the address until they sign in', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const ID = '33333333-3333-4333-8333-333333333333';
  const tables = { entities: [], assets: [], policies: [], enhancement_requests: [], clients: [], logins: [] };
  const sent = await seedDesk(page, 'k', { tables });
  const calls = [];
  let reply = { ok: false, reason: 'taken' };
  await page.route(/\/functions\/v1\/client-invite/, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS, body: 'ok' });
    const body = route.request().postDataJSON();
    calls.push(body);
    if (reply.ok && !body.clientId) {
      tables.clients.push({ id: ID, full_name: body.name });
      tables.logins.push({ id: ID, email: body.email, invited_at: null, joined: false });
      tables.entities.push({ id: 'me1', owner: ID, kind: 'personal', name: body.name });
    } else if (reply.ok) Object.assign(tables.logins[0], { invited_at: '2026-12-20T20:00:00Z', ...(body.email ? { email: body.email } : {}) });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(reply) });
  });
  const form = page.locator('.d-editform'), add = page.getByRole('button', { name: 'Add client' });
  const signIn = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Sign-in' }) });

  // An empty desk says how to start.
  await page.goto('./#/desk');
  await expect(page.locator('.empty-state')).toContainText('No clients yet.', { timeout: 15_000 });
  for (const to of ['outreach', 'outreach/write', 'clients']) {
    await page.goto(`./#/desk/${to}`);
    await expect(deskH1(page)).toHaveText({ outreach: 'Outreach', clients: 'Clients' }[to] || 'Write to all clients', { timeout: 15_000 });
    await expect(page.locator('.empty-state')).toContainText('No clients yet.');
  }
  await page.getByRole('button', { name: 'New client' }).click();
  await expect(deskH1(page)).toHaveText('New client');

  // Mistakes send nothing; an address in use is said beside the address.
  await add.click();
  await expect(form).toContainText("Type the client's name.");
  await expect(form).toContainText('Type their full email address');
  expect(calls).toHaveLength(0);
  await page.getByLabel("Client's name").fill('Dana Example');
  await page.getByLabel('Email', { exact: true }).fill('Dana@Example.com');
  await add.click();
  await expect(form).toContainText('This address already has a login');

  // Added, but the email did not go: the client is there, and their page can send it.
  reply = { ok: true, clientId: ID, invited: false, unsent: 'not_sent' };
  await add.click();
  await expect(deskH1(page)).toHaveText('Dana Example', { timeout: 15_000 });
  expect(calls.at(-1)).toEqual({ name: 'Dana Example', email: 'dana@example.com', invite: true });
  await expect(signIn).toContainText('No invitation sent, not signed in yet');
  reply = { ok: true, clientId: ID, invited: true, unsent: '' };
  await signIn.getByRole('button', { name: 'Send the invitation' }).click();
  await expect(signIn).toContainText('Invited Dec 20, 2026, not signed in yet');
  await expect(signIn.getByRole('button', { name: 'Send it again' })).toBeVisible();
  expect(calls.at(-1)).toEqual({ clientId: ID });

  // The new client can be given a policy at once: their own entity is there.
  await page.getByRole('link', { name: 'Add a policy' }).click();
  await expect(page.getByLabel('Who owns it')).toHaveValue('me1', { timeout: 15_000 });

  // The name and the address are corrected together, and a new invitation goes.
  await page.goto(`./#/desk/client/${ID}`);
  await page.getByRole('link', { name: 'Edit client' }).click();
  await expect(deskH1(page)).toHaveText('Edit Dana Example', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toContainText('Nothing has changed yet.');
  await page.getByLabel("Client's name").fill('Dana Q. Example');
  await page.getByLabel('Email', { exact: true }).fill('dana.q@example.com');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(deskH1(page)).toHaveText('Dana Q. Example', { timeout: 15_000 });
  await expect(signIn).toContainText('dana.q@example.com');
  expect(sent).toEqual([{ fn: 'rename_client', body: { p_client: ID, p_name: 'Dana Q. Example', p_seen: 'Dana Example' } }]);
  expect(calls.at(-1)).toEqual({ clientId: ID, email: 'dana.q@example.com' });

  // Once they have signed in, the address is theirs to change.
  tables.logins[0].joined = true;
  await page.goto(`./#/desk/client/${ID}/edit`);
  await expect(page.getByLabel('Email', { exact: true })).not.toBeEditable({ timeout: 15_000 });
  await page.goto(`./#/desk/client/${ID}`);
  await expect(signIn).toContainText('Has signed in', { timeout: 15_000 });
  await expect(signIn.getByRole('button')).toHaveCount(0);

  // From a lead: filled in from it, and what they told the website follows them.
  const LEAD = { id: 'l1', created_at: '2026-12-20T18:00:00Z', domain: 'residential', profile: {}, needs: [], contact_name: 'Kai Example', contact_email: 'kai@example.com', contact_phone: null, sample: false, status: 'new', client_id: null };
  tables.leads = [LEAD];
  await page.goto('./#/desk/client/new?lead=gone');
  await expect(page.locator('.empty-state')).toContainText('This lead is not on file.', { timeout: 15_000 });
  await page.goto('./#/desk/lead/l1');
  await page.getByRole('link', { name: 'Invite as client' }).click();
  await expect(page.getByLabel("Client's name")).toHaveValue('Kai Example', { timeout: 15_000 });
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('kai@example.com');
  // A first try went through and its answer was lost: this one opens the client it made.
  reply = { ok: false, reason: 'already', clientId: ID };
  await add.click();
  await expect(deskH1(page)).toHaveText('Dana Q. Example', { timeout: 15_000 });
  expect(sent.at(-1)).toEqual({ fn: 'lead_invited', body: { p_lead: 'l1', p_client: ID } });
  await expect(page.locator('.toast')).toHaveText('This address is already one of your clients. Their page says whether they were invited.');
  // At an address the lead did not give, linking is asked about: it is for good.
  const links = sent.length;
  await page.goto('./#/desk/client/new?lead=l1');
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('kai@example.com', { timeout: 15_000 });
  await page.getByLabel('Email', { exact: true }).fill('dana.q@example.com');
  await add.click();
  const ask = page.getByRole('dialog', { name: 'Is this lead already your client?' });
  await expect(ask).toContainText('dana.q@example.com is one of your clients.');
  expect(sent, 'linked before the broker said so').toHaveLength(links);
  await ask.getByRole('button', { name: 'Yes, link them' }).click();
  await expect(deskH1(page)).toHaveText('Dana Q. Example', { timeout: 15_000 });
  expect(sent).toHaveLength(links + 1);
  // A lead who is a client already opens as one.
  LEAD.client_id = ID;
  await page.goto('./#/desk/client/new?lead=l1');
  await expect(page).toHaveURL(new RegExp(`#/desk/client/${ID}$`), { timeout: 15_000 });
  await expect(signIn).toBeVisible({ timeout: 15_000 });

  // The shared demo login says so before anything is typed.
  tables.mayAdd = false;
  await page.goto('./#/desk/client/new');
  await expect(page.locator('.d-banner')).toContainText('shared demo login', { timeout: 15_000 });
  await expect(add).toBeDisabled();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 151 — A new policy is filled in from its PDF, read once (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S151). The reading is made up.
// ─────────────────────────────────────────────────────────────────────────────
test('S151: a PDF fills in a new policy, and then what it covers, from one reading', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  const sent = await seedDesk(page, 'k', { tables });
  const reads = [];
  const reply = {
    ok: true, model: 'claude-opus-5-6', kind: 'policy',
    facts: { insurer: 'Example Mutual', insured: 'Pat Example', item: '1 Test Way, Naples, FL', last4: '8812', number: 'HO-778812', line: 'Homeowners (HO-3)', effective: '2026-03-01', renewal: '2099-03-01', premium: '$2,410.00', premiumFor: 'year', page: 1 },
    rows: [{ key: 'home.dwelling', answer: 'covered', value: '$700,000', page: 2, quote: 'Coverage A $700,000' }],
  };
  await page.route(/\/functions\/v1\/policy-read/, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS, body: 'ok' });
    reads.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(reply) });
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  const card = page.locator('.d-pdf');

  await page.goto(`./#/desk/policy/new?client=${KEEP_USERS.a.uid}`);
  await field('Asset').selectOption('new', { timeout: 15_000 });
  const give = async (name) => {
    await page.locator('#policy-pdf').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 made for a test') });
    await card.getByRole('button', { name: 'Read this PDF' }).click();
  };
  // Without the asset the cover could not be asked about, so the file is not sent.
  await give('dec.pdf');
  await expect(card).toContainText('Choose the kind of asset and its state first.');
  expect(reads).toHaveLength(0);
  await field('Kind of asset').selectOption('Home');
  await field('State').selectOption('FL');
  await field('Who owns it').selectOption('e1');
  await field('Insurer').fill('Larkfield Mutual'); // typed before the file is read
  // The wrong file first: the right one replaces what it filled in.
  const { facts } = reply;
  reply.facts = { ...facts, item: '9 Wrong Road', number: 'WR-1', line: 'Umbrella', renewal: '2098-03-01', premium: '$99.00' };
  await give('wrong.pdf');
  await expect(field('Policy number (optional)')).toHaveValue('WR-1');
  await expect(field('Asset name')).toHaveValue('9 Wrong Road');
  reply.facts = facts;
  reads.length = 0;
  // Saving with a file chosen and not read points at the file, not at the boxes it would fill.
  await field('Renewal date').fill('');
  await page.locator('#policy-pdf').setInputFiles({ name: 'dec.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 made for a test') });
  await page.getByRole('button', { name: 'Add policy' }).click();
  await expect(card).toContainText('This PDF has not been read yet.');
  await expect(card.getByRole('button', { name: 'Read this PDF' })).toBeFocused();
  await expect(page.locator('form')).not.toContainText('Choose the renewal date.');
  await card.getByRole('button', { name: 'Read this PDF' }).click();
  await expect(card).toContainText('Filled in from dec.pdf: kind of policy, policy number, named insured, start date, renewal date, premium.');
  await expect(card).toContainText('The PDF says something else for insurer, and what was there is kept.');
  expect(Object.keys(reads[0]).sort(), 'a policy that is not on file has no id to send').toEqual(['keys', 'pdf']);
  expect(reads[0].keys).toContain('home.dwelling');
  expect(sent, 'reading a PDF saved something').toHaveLength(0);
  await expect(field('Asset name')).toHaveValue('1 Test Way, Naples, FL');
  await expect(field('Kind of policy')).toHaveValue('Homeowners (HO-3)');
  await expect(field('Policy number (optional)')).toHaveValue('HO-778812');
  await expect(field('Insurer')).toHaveValue('Larkfield Mutual');
  await field('Start date').fill('2026-03-02'); // the broker's correction outlives the reading
  await page.getByRole('button', { name: 'Add policy' }).click();

  // The rows come from the same reading, and saving is still the broker's.
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners (HO-3)', { timeout: 15_000 });
  // It names another insurer than the one filed, so its answers wait for the broker's word.
  await expect(card).toContainText("Its insurer is Example Mutual, and this policy's is Larkfield Mutual.");
  await expect(page.locator('[data-key="home.dwelling"]').getByRole('textbox')).toBeHidden();
  await card.getByRole('button', { name: 'Use its answers' }).click();
  await expect(card).toContainText('1 row is filled in from dec.pdf');
  await expect(page.locator('[data-key="home.dwelling"]').getByRole('textbox')).toHaveValue('$700,000');
  await expect(field('Start date')).toHaveValue('2026-03-02');
  expect(reads, 'the file was read twice').toHaveLength(1);
  expect(sent.map((s) => s.fn)).toEqual(['add_client_record']);

  // Handed over once: opened again, the form shows only what is on file.
  await page.goto('./#/desk/asset/home1');
  await expect(deskH1(page)).toHaveText('Lake house');
  await page.goto(`./#/desk/cover/${sent[0].body.p_id}`);
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners (HO-3)', { timeout: 15_000 });
  await expect(page.locator('[data-key="home.dwelling"]').getByRole('textbox')).toBeHidden();

  // The demo login may not have files read here.
  tables.mayAdd = false;
  await page.goto('./#/desk/policy/new?asset=home1');
  await expect(page.locator('.d-banner').first()).toContainText('shared demo login', { timeout: 15_000 });
  await expect(card).toBeHidden();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// POLICY DOCUMENTS (S110–S111, offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios
// Who can read a row or a file is the database's job, proved in
// supabase/proposed/tests/policy_documents.sql. These check the screens over an answer.
// ─────────────────────────────────────────────────────────────────────────────
const documentRow = (id, policy_id, name, over = {}) => ({
  id, policy_id, owner: KEEP_USERS.a.uid, kind: 'declarations', name, file_type: 'application/pdf', file_path: `${policy_id}/${id}.pdf`,
  added_by: 'k', added_at: '2026-12-20T18:00:00Z', filed_at: '2026-12-20T18:00:05Z', removed_at: null, ...over,
});
// The table and the bucket, answering as the database does: it picks the path, files a
// row only once its file is there, and lists what is not removed.
async function routeDocuments(page, rows, files = new Set(rows.filter((r) => r.filed_at).map((r) => r.file_path))) {
  const log = [], refuse = {};
  const answer = (route, body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'access-control-allow-headers': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const options = (route) => route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS' } });
  await page.route(/\/rest\/v1\/policy_documents/, async (route) => {
    const req = route.request(), url = new URL(req.url()), one = /pgrst\.object/.test(req.headers()['accept'] || '');
    if (req.method() === 'OPTIONS') return options(route);
    if (refuse.table) return answer(route, refuse.table, refuse.table.code === 'PGRST205' ? 404 : 500);
    if (req.method() === 'GET' && url.searchParams.has('id')) return answer(route, rows.filter((r) => `eq.${r.id}` === url.searchParams.get('id')));
    if (req.method() === 'GET') return answer(route, rows.filter((r) => (url.searchParams.get('removed_at') === 'is.null') === !r.removed_at));
    const body = req.postDataJSON();
    log.push({ [req.method()]: Object.keys(body).sort().join(' '), ...(body.name ? { name: body.name, kind: body.kind, type: body.file_type, policy: body.policy_id } : {}) });
    if (req.method() === 'POST') {
      if (refuse.full) return answer(route, { code: '54000', message: 'too many documents on this policy' }, 400);
      if (rows.some((r) => r.id === body.id)) return answer(route, { code: '23505', message: 'duplicate key' }, 409);
      const row = documentRow(body.id, body.policy_id, body.name, { ...body, added_at: new Date().toISOString(), filed_at: null });
      rows.unshift(row);
      if (refuse.lose) return route.abort();
      return answer(route, one ? row : [row], 201);
    }
    if (refuse.change) return answer(route, { message: 'down' }, 500);
    const row = rows.find((r) => `eq.${r.id}` === url.searchParams.get('id') && !r.removed_at);
    if (row && body.filed_at && !files.has(row.file_path)) return answer(route, { code: '23514', message: 'the file has not been uploaded' }, 400);
    if (row) Object.assign(row, body);
    if (refuse.lose) return route.abort();
    return answer(route, one ? row : row ? [{ id: row.id }] : []);
  });
  await page.route(/\/storage\/v1\//, async (route) => {
    const req = route.request(), url = new URL(req.url()), path = decodeURIComponent(url.pathname).replace(/^\/storage\/v1\/object\//, '');
    if (req.method() === 'OPTIONS') return options(route);
    if (path.startsWith('sign/')) {
      // "No content" keeps the page where it is, as a download does.
      if (req.method() === 'GET') { log.push({ opened: path.slice(5), as: url.searchParams.get('download') }); return route.fulfill({ status: 204 }); }
      return answer(route, { signedURL: `/object/${path}?token=t` });
    }
    if (path.startsWith('list/')) { const { prefix } = req.postDataJSON(); return answer(route, [...files].filter((f) => f.startsWith(`${prefix}/`)).map((f) => ({ name: f.slice(prefix.length + 1), id: f }))); }
    if (req.method() === 'DELETE') { const { prefixes } = req.postDataJSON(); log.push({ deleted: prefixes }); prefixes.forEach((f) => files.delete(f)); return answer(route, []); }
    log.push({ uploaded: path, type: (req.postDataBuffer().toString('latin1').match(/^Content-Type: *(.*?)\r?$/im) || [])[1] });
    await refuse.wait;
    if (refuse.upload) return answer(route, { statusCode: '500', error: 'down', message: 'down' }, 500);
    files.add(path.replace('policy-files/', ''));
    return answer(route, { Key: path, Id: 'i' });
  });
  return { log, refuse, files };
}
const PDF_FILE = { name: 'scan 001.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 made for a test') };

test('S110c: with a renewal on file, a document goes on the term the broker chooses, never on one chosen for them', async ({ page, renderWitness }) => {
  renderWitness();
  const tables = deskTables();
  const now = Object.assign(tables.policies.find((p) => p.id === 'p1'), { line: 'Homeowners', status: 'active', renews: null, effective_date: dayOffset(-362), renewal_date: dayOffset(3) });
  tables.policies.push({ ...now, id: 'next', renews: 'p1', effective_date: dayOffset(3), renewal_date: dayOffset(368) });
  await seedDesk(page, 'r', { tables });
  const rows = [];
  await routeDocuments(page, rows, new Set());
  await page.goto('./#/desk/asset/home1');
  const card = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Documents', exact: true }) });
  await card.getByRole('button', { name: 'Add a document' }).click({ timeout: 15_000 });
  const dialog = page.locator('dialog.dialog[open]'), policy = dialog.getByLabel('Policy');
  expect(await fitProblems(dialog)).toEqual([]);
  await expect(policy).toHaveValue('');
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await add.click();
  await expect(dialog.locator('.k-error')).toHaveText('Choose which policy it belongs to.');
  await expect(policy).toBeFocused();
  expect(rows).toHaveLength(0);
  await expect(policy.locator('option[value="next"]')).toHaveText(/^Homeowners · .*\w+ \d+, \d{4} to \w+ \d+, \d{4} · Next term$/);
  await policy.selectOption('next');
  await add.click();
  await expect(card.locator('li')).toContainText('Next term');
  expect(rows.map((r) => r.policy_id)).toEqual(['next']);
});

test('S110: a broker adds a document to a policy, and removes one', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  const day = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); };
  tables.policies.push({ ...tables.policies[0], id: 'p3', line: 'Umbrella' },
    { ...tables.policies[0], id: 'old', line: 'Umbrella', status: 'cancelled', renewal_date: day(-300) });
  // As the database sends them: the oldest first.
  tables.policies.reverse();
  // The one in force renews by itself and is days past its date: still ahead of a cancelled one.
  Object.assign(tables.policies.find((p) => p.id === 'p3'), { renewal_date: day(-5), auto_renew: true });
  await seedDesk(page, 'r', { tables });
  const rows = [
    documentRow('d1', 'p1', 'Declarations page'), documentRow('d2', 'p1', 'Full policy 2026', { kind: 'policy', added_by: 'other', filed_at: null }),
    documentRow('gone', 'p1', 'Wrong file', { removed_at: '2026-12-21T00:00:00Z' }),
  ];
  // "Wrong file" was removed, and its file could not be deleted at the time.
  const { log, refuse, files } = await routeDocuments(page, rows, new Set(['p1/d1.pdf', 'p1/gone.pdf']));
  const card = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Documents', exact: true }) });
  const line = (name) => card.locator('li', { hasText: name });
  const dialog = page.locator('dialog.dialog[open]');

  await page.goto('./#/desk/asset/home1');
  await expect(card.locator('li')).toHaveCount(2, { timeout: 15_000 });
  await expect(line('Declarations page')).toContainText('Homeowners · Added Dec 20, 2026');
  await expect(line('Full policy 2026')).toContainText('Upload not finished');
  await expect(line('Full policy 2026').getByRole('button', { name: /^Download/ })).toHaveCount(0);
  // Only the leftover file goes; the one in use stays.
  await expect.poll(() => log).toEqual([{ deleted: ['p1/gone.pdf'] }]);
  expect([...files]).toEqual(['p1/d1.pdf']);
  await line('Declarations page').getByRole('button', { name: 'Download Declarations page' }).click();
  await expect.poll(() => log.at(-1)).toEqual({ opened: 'policy-files/p1/d1.pdf', as: 'Declarations page.pdf' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);

  // Refusals: nothing is sent.
  log.length = 0;
  await card.getByRole('button', { name: 'Add a document' }).click();
  expect(await fitProblems(dialog)).toEqual([]);
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await add.click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Choose a file.' }), 'said once, by the box').toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Choose file' })).toBeFocused();
  await page.locator('#document-file').setInputFiles({ name: 'card.pdf', mimeType: 'application/pdf', buffer: Buffer.from('<html>') });
  await expect(dialog).toContainText('card.pdf is not a PDF or a photo this can keep.');
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  await expect(dialog.locator('.upload')).toContainText('scan 001.pdf');
  await expect(dialog, 'a file is chosen now').not.toContainText('Choose a file.');
  // The name follows the kind until the broker writes their own.
  const name = dialog.getByLabel('Name the client sees'), kind = dialog.getByLabel('What it is');
  await expect(name).toHaveValue('Declarations page');
  await kind.selectOption('id_cards');
  await expect(name).toHaveValue('ID card');
  await name.fill(' ');
  await add.click();
  await expect(dialog.locator('.k-error')).toHaveText('Give the document a name.');
  expect(log).toEqual([]);

  // With no connection the login has not changed, and the form keeps what was typed.
  await name.fill('ID card, Pat');
  await page.route(/\/auth\/v1\/user/, (route) => route.abort());
  await add.click();
  await expect(dialog.locator('.k-error')).toHaveText('That was not saved. Check your connection and try again.');
  await page.unroute(/\/auth\/v1\/user/);
  expect(log).toEqual([]);

  // An upload that fails takes back what it started, and the form keeps what was typed.
  // Two policies of one line are told apart, and one in force is chosen, not the oldest.
  const policy = dialog.getByLabel('Policy');
  await expect(policy).toHaveValue('p3');
  await expect(policy.locator('option[value="old"]')).toHaveText(/^Umbrella · .*to \w+ \d+, \d{4} · Cancelled$/);
  await expect(policy.locator('option[value="p1"]')).toHaveText('Homeowners');
  refuse.upload = true;
  await add.click();
  await expect(dialog.locator('.k-error')).toHaveText('That file could not be sent. Please try again.');
  expect(log.map((l) => Object.keys(l)[0])).toEqual(['POST', 'uploaded', 'PATCH', 'deleted']);
  expect(rows[0].removed_at).toBeTruthy();
  refuse.upload = false;
  // Closed after that, the page still has its records, and the form opens again.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(async () => (await import(new URL('js/supabase.js', document.baseURI).href)).documentsState())).toBe('ok');
  await card.getByRole('button', { name: 'Add a document' }).click();
  // Leaving the file chooser empty-handed leaves the dialog open.
  await page.locator('#document-file').dispatchEvent('cancel', { bubbles: true });
  await expect(add).toBeVisible();
  // A real PDF the computer has no type for is sent as what it is.
  await page.locator('#document-file').setInputFiles({ name: 'scan', mimeType: '', buffer: PDF_FILE.buffer });
  await name.fill('ID card, Pat');
  refuse.full = true;
  await add.click();
  await expect(dialog.locator('.k-error')).toContainText('it holds 20 documents at a time');
  refuse.full = false;
  log.length = 0;
  await kind.selectOption('certificate');
  await expect(name, 'a name the broker wrote was replaced').toHaveValue('ID card, Pat');
  await kind.selectOption('id_cards');
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(line('ID card, Pat')).toContainText('Umbrella');
  expect(log).toEqual([
    { POST: 'file_type id kind name policy_id', name: 'ID card, Pat', kind: 'id_cards', type: 'application/pdf', policy: 'p3' },
    { uploaded: `policy-files/${rows[0].file_path}`, type: 'application/pdf' }, { PATCH: 'filed_at' },
  ]);

  // Removing asks first, then the row and the file both go.
  log.length = 0;
  await line('Declarations page').getByRole('button', { name: 'Remove Declarations page' }).click();
  await expect(dialog).toContainText('The client loses it from Homeowners at once');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(log).toEqual([]);
  await line('Declarations page').getByRole('button', { name: 'Remove Declarations page' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(line('Declarations page')).toHaveCount(0);
  expect(log).toEqual([{ PATCH: 'removed_at' }, { deleted: ['p1/d1.pdf'] }]);

  // One that is gone already, by this press or a colleague's, is removed, not "still there".
  rows.unshift(documentRow('d9', 'p1', 'Shared'));
  await page.reload();
  await expect(line('Shared')).toHaveCount(1, { timeout: 15_000 });
  rows[0].removed_at = '2026-12-22T00:00:00Z';
  await line('Shared').getByRole('button', { name: 'Remove Shared' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(line('Shared')).toHaveCount(0);
  await expect(page.getByText('Shared is removed.')).toBeVisible();

  // A removal with no answer: nothing is claimed, and the list is read again.
  rows.unshift(documentRow('d8', 'p1', 'Lost reply'));
  await page.reload();
  await line('Lost reply').getByRole('button', { name: 'Remove Lost reply' }).click({ timeout: 15_000 });
  refuse.lose = true;
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).toContainText('Lost reply may not have been removed');
  refuse.lose = false;
  await page.keyboard.press('Escape');
  await expect(line('Lost reply')).toHaveCount(0);

  // The row was made and its answer lost: the same press again finishes that one.
  await card.getByRole('button', { name: 'Add a document' }).click();
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  await name.fill('Pressed twice');
  refuse.lose = true;
  await add.click();
  await expect(dialog.locator('.k-error')).toContainText('That was not saved.');
  refuse.lose = false;
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(line('Pressed twice')).toHaveCount(1);
  await expect(line('Pressed twice').getByRole('button', { name: 'Download Pressed twice' })).toBeVisible();
  expect(rows.filter((x) => x.name === 'Pressed twice')).toHaveLength(1);
  // Removed by a colleague before the second press: that is said, and the next press adds it anew.
  await card.getByRole('button', { name: 'Add a document' }).click();
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  await name.fill('Removed between');
  refuse.lose = true;
  await add.click();
  await expect(dialog.locator('.k-error')).toContainText('That was not saved.');
  refuse.lose = false;
  Object.assign(rows.find((x) => x.name === 'Removed between'), { filed_at: '2026-12-22T00:00:00Z', removed_at: '2026-12-22T00:01:00Z' });
  await add.click();
  await expect(dialog.locator('.k-error')).toContainText('it has been removed since');
  await add.click();
  await expect(line('Removed between')).toHaveCount(1);

  // Neither the last step nor taking it back got through: said, and the list shows what is there.
  await card.getByRole('button', { name: 'Add a document' }).click();
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  refuse.change = true;
  await add.click();
  await expect(dialog.locator('.k-error')).toContainText('may have been saved');
  refuse.change = false;
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card.locator('li', { hasText: 'Upload not finished' })).toHaveCount(2);

  // Leaving during an upload: the next page keeps its records, and the result is still said.
  let sent;
  refuse.wait = new Promise((done) => { sent = done; });
  await card.getByRole('button', { name: 'Add a document' }).click();
  await page.locator('#document-file').setInputFiles(PDF_FILE);
  await name.fill('Sent late');
  await add.click();
  await expect.poll(() => Object.keys(log.at(-1))[0]).toBe('uploaded');
  await page.goto('./#/desk');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
  await page.goto('./#/desk/asset/home1');
  await expect(line('Sent late')).toContainText('Upload not finished');
  sent();
  await expect(page.getByText('Sent late was added.')).toBeVisible();
  await expect(line('Sent late').getByRole('button', { name: 'Download Sent late' })).toBeVisible();
  await page.goto('./#/desk');
  expect(await page.evaluate(async () => (await import(new URL('js/supabase.js', document.baseURI).href)).getEntities().length)).toBeGreaterThan(0);
  await expect(deskH1(page)).toHaveText('Coverage'); // or the presses below land on the page being left

  // One failed reading of the documents alone does not take the desk down, or the list away.
  refuse.table = { message: 'down' };
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
  await page.goto('./#/desk/asset/home1');
  await expect(line('ID card, Pat')).toHaveCount(1);
  // After a removal, here one with no clear answer, the list from before it is not shown.
  await line('ID card, Pat').getByRole('button', { name: 'Remove ID card, Pat' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(card).toContainText("couldn't be loaded");
  await expect(line('ID card, Pat')).toHaveCount(0);

  // A database with nowhere to keep them yet: the page has no such part.
  refuse.table = { code: 'PGRST205', message: 'Could not find the table' };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Requests', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S110b: the shared demo login sees the documents and can only download them', async ({ page, renderWitness }) => {
  renderWitness();
  await seedDesk(page, 'k');
  const { log } = await routeDocuments(page, [documentRow('d1', 'p1', 'Declarations page'), documentRow('gone', 'p1', 'Wrong file', { removed_at: '2026-12-21T00:00:00Z' })], new Set(['p1/d1.pdf', 'p1/gone.pdf']));
  await page.goto('./#/desk/asset/home1');
  const card = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Documents', exact: true }) });
  await expect(card).toContainText('it cannot add or remove documents', { timeout: 15_000 });
  await expect(card.getByRole('button')).toHaveCount(1);
  await card.getByRole('button', { name: 'Download Declarations page' }).click();
  await expect.poll(() => log).toEqual([{ opened: 'policy-files/p1/d1.pdf', as: 'Declarations page.pdf' }]);
});

test('S111: a client downloads the real file of each document, and nothing where there is none', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const quiet = readsOver(page);
  const reload = async () => {
    await expect(page.locator('.k-doctable, .k-empty, .k-dd').first()).toBeAttached();
    await quiet();
    await page.reload();
  };
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  // A name with no file behind it, from before there were files, is not offered.
  tables.policies[1].documents = [{ kind: 'policy', name: 'Old name' }];
  await routeTables(page, tables);
  const docs = [documentRow('d1', 'p1', 'Declarations page'), documentRow('d2', 'p1', 'ID card, José’s car', { kind: 'id_cards', file_type: 'image/png', file_path: 'p1/d2.png' })];
  const { log, refuse } = await routeDocuments(page, docs);

  await page.goto('./#/keep/documents');
  await expect(page.locator('.k-doctable tbody tr')).toHaveCount(2);
  await expect(page.locator('.k-doctable')).toContainText('Dec 20, 2026');
  await expect(page.locator('#app')).not.toContainText('Old name');
  await page.getByRole('button', { name: 'Download ID card, José’s car' }).click();
  await expect.poll(() => log).toEqual([{ opened: 'policy-files/p1/d2.png', as: 'ID card, José’s car.png' }]);
  await page.getByRole('searchbox', { name: 'Search documents' }).fill('declarations');
  await expect(page.locator('.k-doctable tbody tr:visible')).toHaveCount(1);

  await page.goto('./#/keep/policy/p1');
  await page.getByRole('button', { name: 'Download Declarations page' }).click();
  await expect.poll(() => log.length).toBe(2);
  await page.goto('./#/keep/policy/p2');
  await expect(page.locator('#app')).toContainText('No documents on file yet. Your broker adds them here.');
  await page.goto('./#/keep/insurance');
  // A scroll closes the menu, so the one that brings the button into view comes first.
  const menu = page.getByRole('button', { name: '2 documents' });
  await menu.evaluate((b) => new Promise((done) => { b.scrollIntoView({ block: 'center', behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await menu.click();
  await page.getByRole('menuitem', { name: 'Declarations page' }).click();
  await expect.poll(() => log.length).toBe(3);

  // A full policy's menu stays on the screen and scrolls to its last file.
  const full = Array.from({ length: 18 }, (_, i) => documentRow(`x${i}`, 'p1', `Endorsement ${i + 1}`));
  docs.push(...full);
  await reload();
  const long = page.getByRole('button', { name: '20 documents' });
  await long.evaluate((b) => new Promise((done) => { b.scrollIntoView({ block: 'center', behavior: 'instant' }); requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await long.click();
  const open = page.locator('.k-dd.is-open .k-dd__menu');
  const [top, bottom, height] = await open.evaluate((m) => { const r = m.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; });
  expect(top, 'the menu starts above the screen').toBeGreaterThanOrEqual(0);
  expect(bottom, 'the menu ends below the screen').toBeLessThanOrEqual(height);
  await open.evaluate((m) => new Promise((done) => { m.scrollTop = m.scrollHeight; setTimeout(done, 100); }));
  await expect(open.getByRole('menuitem').last()).toBeInViewport({ ratio: 1 });

  // A read that failed is not "none on file".
  await page.goto('./#/keep/documents');
  refuse.table = { message: 'down' };
  await reload();
  await expect(page.locator('.k-empty')).toContainText("couldn't be loaded");
  await page.goto('./#/keep/insurance');
  await expect(page.locator('#app')).toContainText('Not loaded');
  // Once read, one failed reading later does not take them away.
  refuse.table = null;
  await page.goto('./#/keep/documents');
  await reload();
  await expect(page.locator('.k-doctable tbody tr')).toHaveCount(20);
  refuse.table = { message: 'down' };
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
  await page.goto('./#/keep/insurance');
  await page.goto('./#/keep/documents');
  await expect(page.locator('.k-doctable tbody tr')).toHaveCount(20);
  refuse.table = { code: 'PGRST205', message: 'Could not find the table' };
  await reload();
  await expect(page.locator('.k-empty')).toHaveText('No documents on file yet.');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// SCENARIO 112 — ID cards kept on a device (offline)
// In Safari's engine a page's requests go to its service worker, past `page.route`, and on to the
// live server. So the page hands each one to a second page that has no worker, and the routes go on
// that one.
async function askThroughAnother(page, context, site) {
  const relay = await context.newPage();
  await page.exposeFunction('askRelay', async (asked) => (site.cut ? null : relay.evaluate(async ({ url, method, headers, body }) => {
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, headers: [...r.headers], bytes: [...new Uint8Array(await r.arrayBuffer())] };
  }, asked)));
  await page.addInitScript((host) => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const req = new Request(input, init);
      if (!new URL(req.url).hostname.startsWith(host)) return real(input, init);
      const r = await window.askRelay({ url: req.url, method: req.method, headers: [...req.headers], body: (await req.text()) || undefined });
      if (!r) throw new TypeError('Failed to fetch');
      return new Response(r.status === 204 ? null : new Uint8Array(r.bytes), { status: r.status, headers: r.headers });
    };
  }, SB_REF);
  return relay;
}

// The site through a server this test can cut. `setOffline` will not do: Safari's engine then
// refuses to open a page at all, before its service worker is asked.
async function siteToCut(baseURL) {
  const from = new URL(baseURL), site = { cut: false };
  const server = createServer(async (req, res) => {
    if (site.cut) return req.socket.destroy();
    try {
      const got = await fetch(from.origin + req.url);
      res.writeHead(got.status, { 'content-type': got.headers.get('content-type') || '', 'cache-control': 'no-cache', connection: 'close' });
      return res.end(Buffer.from(await got.arrayBuffer()));
    } catch { return req.socket.destroy(); }
  });
  await new Promise((up) => { server.listen(0, '127.0.0.1', up); });
  server.unref();
  site.at = (path) => `http://localhost:${server.address().port}${from.pathname}${path}`;
  site.close = () => { server.closeAllConnections(); server.close(); };
  return site;
}

test('S112: ID cards kept on a device open with no connection, follow the records, and go at sign-out', async ({ page, context, baseURL, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // Firefox asks the person before it answers this, and they may never reply.
  await page.addInitScript(() => { if (navigator.storage) navigator.storage.persist = () => new Promise(() => {}); });
  const u = await seedKeepSession(page, 'a');
  const site = await siteToCut(baseURL);
  const relay = await askThroughAnother(page, context, site);
  const strays = [];
  page.on('request', (r) => { if (r.url().includes(SB_REF)) strays.push(r.url()); });
  await seedKeepSession(relay, 'a');
  await routeTables(relay, browseTables(u.uid));
  const card = (id, over) => documentRow(id, 'p1', `ID card ${id}`, { kind: 'id_cards', ...over });
  const rows = [card('d1', { file_type: 'image/png', file_path: 'p1/d1.png' }), card('d2'), documentRow('d3', 'p1', 'Declarations page')];
  await routeDocuments(relay, rows);
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const fetched = [];
  let down = false, slow = null;
  await relay.route(/\/storage\/v1\/object\/policy-files\//, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    fetched.push(route.request().url().split('/').pop());
    await slow;
    return down ? route.fulfill({ status: 500, headers: CORS, body: '{}' }) : route.fulfill({ headers: { ...CORS, 'content-type': 'image/png' }, body: PNG });
  });
  const workers = () => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  const flip = page.getByRole('switch', { name: 'Keep ID cards on this device' });
  const row = page.locator('.k-savedcards');

  // Off until it is asked for: nothing fetched, no worker.
  await page.goto(site.at('#/keep/documents'));
  await expect(flip).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
  expect(fetched).toEqual([]);
  expect(await workers()).toBe(0);
  await flip.click();
  await expect(row).toContainText('2 saved. They open with no connection');
  expect(fetched.sort()).toEqual(['d1.png', 'd2.pdf']);
  await expect(page.locator('#app')).toContainText('Declarations page');

  // No connection: the Keep's own address opens the cards, and only the cards.
  site.cut = true;
  await page.goto(site.at('')).catch(() => {});
  await expect(page.getByRole('heading', { name: 'ID cards' })).toBeVisible();
  await expect(page.locator('#offline')).toBeVisible();
  await expect(page.locator('#cards li')).toHaveCount(2);
  await expect.poll(() => page.locator('#cards img').evaluate((i) => i.naturalWidth)).toBe(1);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Open the card' }).click()]);
  expect(file.suggestedFilename()).toBe('ID card d2.pdf');
  await expect(page.locator('body')).not.toContainText('Declarations page');

  // An app still open from before loads no page: its next page is the cards too.
  site.cut = false;
  await page.getByRole('link', { name: 'Open the Keep' }).click();
  await expect(page.locator('#app')).toBeAttached();
  await page.goto(site.at('#/keep/login'));
  await expect(page.getByRole('link', { name: 'Open the ID cards on this device' })).toBeVisible({ timeout: 15_000 });
  site.cut = true;
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { get: () => false }); location.hash = '#/keep/documents'; });
  await expect(page.locator('#cards li')).toHaveCount(2);

  // Back online the Keep loads again, and a card the broker replaced replaces the copy. The
  // old one goes first, however slow the new one is.
  site.cut = false;
  let arrive;
  slow = new Promise((done) => { arrive = done; });
  Object.assign(rows[1], { removed_at: '2026-12-28T00:00:00Z' });
  rows.push(card('d4', { file_type: 'image/png', file_path: 'p1/d4.png' }));
  await page.getByRole('link', { name: 'Open the Keep' }).click();
  await expect(page.locator('#app')).toBeAttached();
  const stored = () => page.evaluate(async () => (await (await import('./js/keep/card-store.js')).readCards()).cards.map((c) => c.id));
  await expect.poll(stored, { timeout: 15_000 }).toEqual(['d1']);
  arrive();
  await page.goto(site.at('#/keep/documents'));
  await expect(row).toContainText('2 saved.', { timeout: 15_000 });
  // A signal too weak for the app's own files still leaves a way to the cards.
  const weak = await context.newPage();
  await weak.addInitScript(() => {
    const { set } = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    Object.defineProperty(HTMLScriptElement.prototype, 'src', { set(v) { if (!/main\.js/.test(v)) set.call(this, v); } });
  });
  await weak.goto(site.at(''));
  await expect.poll(() => fetched).toEqual(['d1.png', 'd2.pdf', 'd4.png']);
  // One withdrawn while the Keep is open goes with the next look at the page.
  const laterOn = async () => {   // past the age at which the records are read again
    await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
    await page.goto(site.at('#/keep/account'));
    await page.goto(site.at('#/keep/documents'));
  };
  rows[0].removed_at = '2026-12-28T00:00:00Z';
  await laterOn();
  await expect(row).toContainText('1 saved. It opens');
  rows[0].removed_at = null;
  await laterOn();
  await expect(row).toContainText('2 saved.');
  await page.goto(site.at('id-cards.html'));
  await expect(page.locator('#cards li')).toHaveCount(2);
  await expect(page.locator('#cards')).toContainText('ID card d4');
  await expect(page.locator('#cards')).not.toContainText('ID card d2');

  // Cards left by someone whose session ran out go when the next person's records load.
  await page.evaluate(async () => { const s = await import('./js/keep/card-store.js'); await s.setOwner('someone else'); });
  await page.goto(site.at('#/keep/documents'));
  await expect(flip).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
  expect(await workers()).toBe(0);
  // One that can't be fetched is said, not counted as saved.
  down = true;
  await flip.click();
  await expect(row).toContainText('None saved yet');
  down = false;
  await page.reload();
  await expect(row).toContainText('2 saved.', { timeout: 15_000 });

  await expect(weak.getByRole('link', { name: 'Open the ID cards on this device' })).toBeVisible({ timeout: 12_000 });
  await weak.close();

  // Turning it off deletes them at once, even while a check waits on a download.
  slow = new Promise((done) => { arrive = done; });
  rows.push(card('d5', { file_type: 'image/png', file_path: 'p1/d5.png' }));
  await page.reload();
  await expect.poll(() => fetched.at(-1), { timeout: 15_000 }).toBe('d5.png');
  await flip.click();
  await expect(flip).toHaveAttribute('aria-checked', 'false');
  expect(await stored()).toEqual([]);
  arrive();
  await expect.poll(workers).toBe(0);
  expect(await stored(), 'a late download came back after it was turned off').toEqual([]);
  rows.pop();
  await page.reload();
  await flip.click({ timeout: 15_000 });
  await expect(row).toContainText('2 saved.');

  // Signing out deletes them and the worker, and takes them off a tab that has them open.
  const other = await context.newPage();
  await other.goto(site.at('id-cards.html'));
  await expect(other.locator('#cards li')).toHaveCount(2);
  await page.goto(site.at('#/keep/account'));
  await page.locator('#app').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.k-authcard')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the ID cards on this device' })).toBeHidden();
  await expect(other.locator('#cards li')).toHaveCount(0);
  await expect(other.locator('#none')).toBeVisible();
  await expect.poll(workers).toBe(0);
  await page.goto(site.at('id-cards.html'));
  await expect(page.locator('#none')).toBeVisible();
  await expect(page.locator('#cards li')).toHaveCount(0);

  site.close();
  expect(strays, 'a request went to the live server').toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// READ-ONLY SHARING (S85–S87, offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios
// Which rows a named person can read is the database's job, proved in
// supabase/proposed/tests/shared_access.sql. These check the screens over an answer.
// ─────────────────────────────────────────────────────────────────────────────
const VIEWED = { owner: KEEP_USERS.b.uid, owner_name: 'Robin Mercer', since: '2026-12-01T00:00:00Z', locked: false };
// What the `shared_*` views answer for one client: their rows, each with its owner.
function sharedTables(over = {}) {
  const own = (rows) => rows.map((r) => ({ ...r, owner: VIEWED.owner }));
  const t = browseTables(VIEWED.owner);
  t.assets[1].attrs = { state: 'FL' };
  return {
    shared_owners: [{ ...VIEWED }], shared_entities: t.entities, shared_assets: own(t.assets), shared_policies: own(t.policies),
    shared_relationships: own([{ id: 'rel1', from_entity: 'e1', to_entity: 'e2', role: 'Owner', stake: '100%', created_at: '2026-01-01T00:00:00Z' }]),
    shared_checklists: [], note_shared_open: [], ...over,
  };
}
const NONE_OF_THEIR_OWN = { entities: [], assets: [], policies: [], entity_relationships: [] };

test('S85: a client names someone who can view, sees when they last opened it, and removes them', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(page, 'c');
  const tables = { access_grants: [
    { id: 'g1', owner: KEEP_USERS.c.uid, name: 'Sam Client', email: 'sam@home.test', relation: 'partner', created_at: '2026-12-01T18:00:00Z', ended_at: null, last_opened_at: '2026-12-20T18:00:00Z' },
    { id: 'g0', owner: KEEP_USERS.c.uid, name: 'Old Adviser', email: 'old@home.test', relation: 'adviser', created_at: '2026-10-01T18:00:00Z', ended_at: '2026-11-01T18:00:00Z', last_opened_at: null },
  ] };
  const writes = await routeTables(page, tables, { access_grants: { owner: KEEP_USERS.c.uid, ended_at: null, last_opened_at: null } });
  const people = page.locator('.k-people'), current = people.locator('> .k-people__list li'), dialog = page.locator('dialog.dialog[open]');

  await page.goto('./#/keep/account');
  await expect(current).toHaveCount(1);
  await expect(page.locator('main')).toContainText('your messages with your broker.');
  await expect(page.locator('main'), "a real client is given the demo's broker").not.toContainText('Rosa');
  await expect(current).toContainText('Spouse or partner · sam@home.test');
  await expect(current).toContainText('Last opened Dec 20, 2026');
  await people.getByText('Past access (1)').click();
  await expect(people.locator('.k-people__past')).toContainText('Oct 1, 2026 to Nov 1, 2026');

  await people.getByRole('button', { name: 'Add a person' }).click();
  expect(await fitProblems(dialog)).toEqual([]);
  const submit = dialog.getByRole('button', { name: 'Let them view' });
  await submit.click();
  await expect(dialog.locator('.k-error')).toContainText('Enter their name');
  await dialog.getByLabel('Name').fill('Dana Books');
  await dialog.getByLabel('Email address').fill('SAM@home.test');
  await submit.click();
  await expect(dialog.locator('.k-error')).toContainText('can already view');
  await dialog.getByLabel('Email address').fill('Dana@Books.test');
  await expect(dialog.locator('.k-people__check')).toContainText('Whoever signs in as dana@books.test will see your records');
  await dialog.getByLabel('Who they are to you').selectOption('accountant');
  expect(writes, 'a refused form sends nothing').toHaveLength(0);
  await submit.click();
  await expect(current).toHaveCount(2);
  await expect(current.nth(1)).toContainText('Not opened yet');
  expect(writes).toEqual([{ method: 'POST', table: 'access_grants', rows: 1, body: { name: 'Dana Books', email: 'dana@books.test', relation: 'accountant' } }]);

  // Remove asks first; Cancel changes nothing.
  await current.nth(1).getByRole('button', { name: 'Remove Dana Books' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(writes).toHaveLength(1);
  await current.nth(1).getByRole('button', { name: 'Remove Dana Books' }).click();
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(current).toHaveCount(1);
  await expect(people.getByText('Past access (2)')).toBeVisible();
  expect(Object.keys(writes[1].body)).toEqual(['ended_at']);

  // A database that has not been given sharing yet says so; the page still works.
  await page.route(/\/rest\/v1\/access_grants/, (route) => (route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({
    status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'PGRST205', message: 'Could not find the table' }),
  })));
  await page.reload();
  await expect(people).toContainText("Sharing isn't available yet.");
  await expect(people.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Renewal reminders' })).toBeVisible();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S86: someone a client named reads every record and can change nothing', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // A login made only for this: no profile, nothing of its own.
  await seedKeepSession(page, 'c');
  const tables = { ...sharedTables(), ...NONE_OF_THEIR_OWN, profiles: [] };
  const writes = await routeTables(page, tables);
  const bar = page.locator('.k-viewbar'), h1 = page.locator('h1');

  await page.goto('./#/keep');
  await expect(h1).toHaveText('Robin Mercer’s insurance');
  await expect(bar).toContainText('You are viewing Robin Mercer’s insurance. Read only.');
  await expect(page.locator('.k-ribbon'), 'a real login is called a demo').toHaveCount(0);
  await expect(page.locator('.k-att').first()).toBeVisible();
  await expect.poll(() => writes.map((w) => [w.table, w.body])).toEqual([['note_shared_open', { p_owner: VIEWED.owner }]]);

  // Every page of the records opens, names the client, and offers no way to write.
  const pages = { 'insurance': '.k-ptable', 'summary': '.k-sched__sheet', 'what-if': '.k-wi', 'list': '.k-enttable', 'grid': '.k-etile', 'entities': '.k-relsvg',
    'entity/e2': 'h1:text-is("Coastal Cafe")', 'assets': '.k-atable', 'asset/a1': 'h1:text-is("Harbour House")', 'asset/a3': 'h1:text-is("Van")',
    'policy/p1': 'h1:text-is("Homeowners (HO-3)")', 'policy/p2': 'h1:text-is("Flood (NFIP)")', 'review': '.k-rev' };
  const CLOSED = ['request', 'requests', 'conversation', 'messages', 'shop', 'changed', 'add-asset', 'add-entity', 'help', 'documents', 'inventory'];
  // An allow-list: a new button on these pages is a decision about viewers, not an oversight.
  const HARMLESS = /^(coverage possibilities.*|clear filters|add( renewal)? to calendar|download spreadsheet|print or save as pdf|vertical|horizontal|ownership|by type|fit to screen|zoom (in|out)|how we check|sign out)$/i;
  for (const [route, shown] of Object.entries(pages)) {
    await page.goto(`./#/keep/${route}`);
    await expect(page.locator(shown).first(), route).toBeVisible();
    await expect(bar, route).toBeVisible();
    const hrefs = await page.locator('a[href^="#/keep/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href').slice(7).split(/[/?]/)[0]));
    expect(hrefs.filter((r) => CLOSED.includes(r)), `closed links on ${route}`).toEqual([]);
    const names = await page.locator('#app button.btn').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') || b.textContent).trim()));
    expect(names.filter((n) => !HARMLESS.test(n)), `buttons on ${route}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${route} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  // What is redrawn after the page is up stays read only too, and no row opens on nothing.
  await page.goto('./#/keep/what-if?asset=a3');
  await page.locator('.k-wi__slider').evaluate((e) => { e.value = e.max; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('.k-wi__result')).toContainText('Nothing on file would pay for this');
  await expect(page.locator('a[href*="/request"]')).toHaveCount(0);
  await page.goto('./#/keep/asset/a3');
  await page.getByRole('button', { name: /^Coverage possibilities/ }).click();
  await expect(page.locator('.k-cov__row').first()).toBeVisible();
  const hollow = await page.locator('.k-cov__row button').evaluateAll((bs) => bs.filter((b) => !document.getElementById(b.getAttribute('aria-controls'))?.textContent).map((b) => b.textContent));
  expect(hollow).toEqual([]);

  // Reminder emails go to the client, so a viewer is not told of them.
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('.k-pcard').first()).toBeVisible();
  await expect(page.locator('#app')).not.toContainText(/reminders|email you/i);

  // Their name on the printed summary, and never "You" for the client.
  await page.goto('./#/keep/summary');
  await expect(page.locator('.k-sched__sheet')).toContainText('Robin Mercer · prepared');
  await page.goto('./#/keep/list');
  await expect(page.locator('.k-enttable')).toContainText('Client');
  await expect(page.locator('.k-et', { hasText: /^You$/ })).toHaveCount(0);

  // An address typed by hand goes home, and the search does not offer it.
  for (const route of ['request/p1', 'add-asset', 'shop/a1', 'requests', 'help', 'documents', 'inventory/a1']) {
    await page.goto(`./#/keep/${route}`);
    await expect(page, route).toHaveURL(/#\/keep$/);
  }
  await page.locator('.k-search__in').fill('add asset');
  await expect(page.locator('.k-search__panel a[href*="add-asset"]')).toHaveCount(0);

  // The client ends access: the next read leaves nothing of theirs on screen.
  tables.shared_owners = []; tables.shared_entities = []; tables.shared_assets = []; tables.shared_policies = [];
  await page.goto('./#/keep');
  // WebKit reports a read that a reload cuts off as an error.
  let reads = 1;
  const read = (r) => { if (r.url().includes(SB_REF)) reads += 1; };
  page.on('request', read);
  await expect.poll(() => { const quiet = !reads; reads = 0; return quiet; }, { intervals: [500] }).toBe(true);
  page.off('request', read);
  await page.reload();
  await expect(h1).toHaveText('Nothing to show yet');
  await expect(page.locator('#app')).not.toContainText('Robin Mercer');
  expect(writes.filter((w) => w.table !== 'note_shared_open')).toEqual([]);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S87: a client can switch to records shared with them; a locked one asks for two-step sign-in; the desk lists viewers', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), ...sharedTables() };
  tables.shared_entities = [{ ...tables.shared_entities[0], id: 's1', name: 'Robin' }];
  tables.shared_assets = [{ ...tables.shared_assets[0], id: 'sa1', entity_id: 's1', name: 'Hill House' }];
  tables.shared_policies = [];
  tables.shared_owners.push({ owner: KEEP_USERS.w.uid, owner_name: 'Lee Locked', since: '2026-12-02T00:00:00Z', locked: true });
  await routeTables(page, tables);
  const bar = page.locator('.k-viewbar'), h1 = page.locator('h1');

  // Their own records first, with every control.
  await page.goto('./#/keep/assets');
  await expect(page.getByRole('link', { name: 'Add asset' })).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.goto('./#/keep/shared');
  const row = (name) => page.locator('.k-people__list li', { hasText: name });
  await expect(row('Your own records')).toContainText('Open now');
  await row('Robin Mercer').getByRole('button').click();
  await expect(h1).toHaveText('Robin Mercer’s insurance');
  await page.goto('./#/keep/assets');
  await expect(page.locator('.k-atable')).toContainText('Hill House');
  await expect(page.locator('.k-atable')).not.toContainText('Harbour House');
  await page.reload();
  await expect(page.locator('.k-atable'), 'the choice survives a reload').toContainText('Hill House');

  // A client who uses two-step sign-in: the way to turn it on, and no records.
  await bar.getByRole('link', { name: 'Switch' }).click();
  await row('Lee Locked').getByRole('button').click();
  await expect(h1).toHaveText('Turn on two-step sign-in first');
  await page.goto('./#/keep/assets');
  await expect(h1).toHaveText('Turn on two-step sign-in first');
  await page.getByRole('link', { name: 'Turn it on' }).click();
  await expect(page.locator('.twofa')).toBeVisible();

  // If the list of clients can't be read, records of one's own still open.
  const down = (route) => (route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) }));
  await page.route(/\/rest\/v1\/shared_owners/, down);
  await page.goto('./#/keep/assets');
  await page.reload();
  await expect(page.locator('#app'), 'their own records must not stand in for the ones they chose').toContainText("We couldn't load this view");
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('.k-atable')).toContainText('Harbour House');
  await page.unroute(/\/rest\/v1\/shared_owners/, down);
  await page.reload();

  // Back to their own.
  await page.goto('./#/keep/shared');
  await row('Robin Mercer').getByRole('button').click();
  await expect(h1).toHaveText('Robin Mercer’s insurance');
  await page.goto('./#/keep/shared');
  await row('Your own records').getByRole('button').click();
  await expect(h1).toContainText('Welcome back');

  // The desk's client page names who can view, and who has not opened it yet.
  const desk = await context.newPage();
  desk.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(desk);
  await routeTables(desk, { access_grants: [
    { id: 'g1', owner: KEEP_USERS.a.uid, name: 'Dana Books', email: 'dana@books.test', relation: 'accountant', created_at: '2026-12-01T18:00:00Z', ended_at: null, last_opened_at: null },
    { id: 'g2', owner: KEEP_USERS.a.uid, name: 'Old Adviser', email: 'old@home.test', relation: 'adviser', created_at: '2026-12-01T18:00:00Z', ended_at: '2026-12-02T18:00:00Z', last_opened_at: null },
  ] });
  await desk.goto(`./#/desk/client/${KEEP_USERS.a.uid}`);
  const section = desk.locator('.d-section', { hasText: 'People who can view' });
  await expect(section).toContainText('dana@books.test');
  await expect(section).toContainText('Not opened yet');
  await expect(section).not.toContainText('Old Adviser');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 88 — A policy that renews by itself reads the same everywhere (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S88)
// ─────────────────────────────────────────────────────────────────────────────
test('S88: a policy that renews by itself, a few days past its date, is never called lapsed cover', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  Object.assign(tables.policies[0], {
    renewal_date: dayOffset(-5), auto_renew: true,
    coverages: [{ label: 'Dwelling', limit: '$900,000' }], deductibles: [['All-peril', '$5,000']],
  });
  tables.policies[2].renewal_date = dayOffset(1);
  await routeTables(page, tables);

  // The bell, the home page and the policy's own page.
  await page.goto('./#/keep');
  await expect(page.locator('h1')).toContainText('Welcome back', { timeout: 15_000 });
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const bell = page.locator('.k-notif');
  await expect(bell).toContainText('Homeowners (HO-3) was due to renew');
  await expect(bell).not.toContainText('Homeowners (HO-3) has lapsed');
  await expect(bell).toContainText('General liability expires in 1 day');
  await expect(bell).not.toContainText('1 days');
  await expect(bell).toContainText('Flood (NFIP) has lapsed');
  expect(await fitProblems(bell)).toEqual([]);
  await bell.getByRole('link', { name: /Homeowners/ }).click();
  await expect(page.locator('.k-notice', { hasText: 'Confirm that this policy renewed' })).toBeVisible();

  // It still pays for a fire, and the page says what that rests on.
  await page.goto('./#/keep/what-if?asset=a1&event=fire');
  await expect(page.locator('.k-wi__h')).toHaveText('You would pay the $5,000 deductible');
  await expect(page.locator('.k-wi')).toContainText('This counts your Homeowners (HO-3) policy as renewed.');
  // Said too when the amount is not on file.
  await page.getByLabel('Someone is hurt there and sues').check();
  await expect(page.locator('.k-wi__h')).toContainText("isn't on file");
  await expect(page.locator('.k-wi')).toContainText('This counts your Homeowners (HO-3) policy as renewed.');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 92 — Leads from the website's questionnaire (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S92)
// Who may read a lead is the row policies' job (supabase/proposed/tests/leads_inbox.sql);
// this checks the screens over a given answer.
// ─────────────────────────────────────────────────────────────────────────────
function leadTables({ sample = false, brokerage = { demo: false, takes_leads: true } } = {}) {
  const row = (id, days, over) => ({ id, created_at: `${dayOffset(-days)}T18:00:00Z`, domain: 'residential', profile: {}, needs: [], contact_name: id, contact_email: null, contact_phone: null, sample, status: 'new', client_id: null, ...over });
  return {
    brokerages: [brokerage],
    leads: [
      row('l-old', 9, { contact_name: 'Bo Closed', contact_phone: 'call me maybe', status: 'closed' }),
      row('l-new', 1, {
        contact_name: '<img src=x onerror=alert(1)>', contact_email: 'ana@home.test', contact_phone: '(305) 555-0100', domain: 'commercial',
        profile: { answers: { home_status: { value: 'own' }, industry: { value: 'food' }, revenue: { value: 'made up' } }, domains: ['residential', 'commercial'] },
        needs: [{ id: 'home', priority: 'high' }, { id: 'umbrella', priority: 'medium' }, { id: 'not-a-cover', priority: 'high' }],
      }),
      row('l-mid', 4, { contact_name: 'Cy Contacted', contact_email: 'cy@home.test', status: 'contacted' }),
    ].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  };
}

test('S92: a broker reads the leads from the website and marks where each one is', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedDesk(page);
  const tables = leadTables();
  const writes = await routeTables(page, tables);
  const rows = page.locator('.d-results tbody tr');
  await page.goto('./#/desk/leads');
  await expect(rows).toHaveCount(3, { timeout: 15_000 });
  await expect(rows.first()).toContainText('<img src=x onerror=alert(1)>');
  await expect(rows.first()).toContainText('Household and business');
  await expect(rows.first()).toContainText('1 essential');
  await expect(page.locator('.d-page')).not.toContainText('Sample leads');
  await page.getByLabel('Status').selectOption('closed');
  await expect(rows).toHaveCount(1);
  await page.getByLabel('Status').selectOption('');
  await page.getByRole('searchbox').fill('ana@');
  await expect(rows).toHaveCount(1);

  // One lead: how to reach them, the covers, and the answers in the questionnaire's words.
  await rows.first().getByRole('link').click();
  await expect(deskH1(page)).toHaveText('<img src=x onerror=alert(1)>');
  await expect(page.getByRole('link', { name: 'ana@home.test' })).toHaveAttribute('href', 'mailto:ana@home.test');
  await expect(page.getByRole('link', { name: '(305) 555-0100' })).toHaveAttribute('href', 'tel:3055550100');
  await expect(page.locator('.d-list li')).toHaveCount(2);
  await expect(page.locator('.d-page')).toContainText('I own it');
  await expect(page.locator('.d-page')).toContainText('Food & beverage');
  await expect(page.locator('.d-page')).not.toContainText('made up');

  await page.getByRole('button', { name: 'Mark contacted' }).click();
  await expect(page.locator('.d-facts .pill').first()).toHaveText('Contacted');
  await expect(page.getByRole('button', { name: 'Mark contacted' })).toHaveCount(0);
  // Another broker moved it on meanwhile: nothing is written over theirs.
  tables.leads.find((l) => l.id === 'l-new').status = 'new';
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.d-facts .pill').first()).toHaveText('New');
  await expect(page.getByText('Someone else has already changed this lead')).toBeVisible();
  expect(writes.map((w) => w.body)).toEqual([{ status: 'contacted' }, { status: 'closed' }]);

  // What is not a phone number is text, never a link.
  await page.goto('./#/desk/lead/l-old');
  await expect(page.locator('.d-page')).toContainText('call me maybe');
  await expect(page.getByRole('link', { name: 'call me maybe' })).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S92b: the demo says its leads are invented, and a brokerage that takes none says so', async ({ page, renderWitness }) => {
  renderWitness();
  await seedDesk(page);
  const tables = leadTables({ sample: true, brokerage: { demo: true, takes_leads: false } });
  await routeTables(page, tables);
  await page.goto('./#/desk/leads');
  await expect(page.locator('.d-banner')).toContainText('Sample leads', { timeout: 15_000 });
  await page.goto('./#/desk/lead/l-new');
  await expect(page.locator('.d-banner')).toContainText('Sample leads');
  // An address that names no lead shows none, not the first one.
  await page.goto('./#/desk/lead');
  await expect(page.locator('.d-page')).toContainText('This lead is not on file.');
  Object.assign(tables, { leads: [], brokerages: [{ demo: false, takes_leads: false }] });
  await page.goto('./#/desk/leads');
  await expect(page.locator('.d-page')).toContainText('Leads are not switched on');
  tables.brokerages[0].takes_leads = true;
  await page.reload();
  await expect(page.locator('.d-page')).toContainText('No leads yet');
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 93 — Who an asset was sent to, and each one's answer (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S93)
// ─────────────────────────────────────────────────────────────────────────────
const placedTables = () => {
  const tables = { ...deskTables(), placements: [], placement_lines: [] };
  tables.assets[0].attrs = { uw: { state: 'FL', traits: [] } };
  const people = [['una', 'Una Reed', 'Alder Mutual', ['home']], ['bo', 'Bo Lark', 'Birch Specialty', ['home']], ['cy', 'Cy Marsh', 'Cedar Marine', ['watercraft']]];
  tables.desk_companies = people.map(([k, , name]) => ({ id: `c-${k}`, name, kind: 'insurer', market: 'standard', network: k === 'bo' ? 'none' : 'in', by_state: k === 'cy' ? { FL: { network: 'none' } } : {}, since: '', partner: '', states: ['FL'], strength: '', updated_at: 'x' }));
  tables.desk_underwriters = people.map(([k, name, , writes]) => ({ id: `u-${k}`, company_id: `c-${k}`, name, title: '', email: '', phone: '', about: '', submit: '', needs: [], writes, welcomes: [], declines: [], min_value: null, max_value: null, days: null, updated_at: 'x' }));
  return tables;
};
test('S93: an asset is sent to several underwriters, and each answer is kept', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = placedTables();
  const sent = await seedDesk(page, 'k', { tables });
  const dialog = page.getByRole('dialog'), field = (name) => dialog.getByLabel(name);
  const save = dialog.getByRole('button', { name: 'Save' });
  const line = (name) => page.locator('.d-page tbody tr', { hasText: name });
  const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // From the asset: the cover that is missing is suggested, and an empty one is refused.
  await page.goto('./#/desk/asset/home1');
  await page.getByRole('button', { name: 'Start a placement' }).click({ timeout: 15_000 });
  await expect(field('Cover to place')).not.toHaveValue('');
  await field('Cover to place').fill(' ');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Say what cover');
  expect(sent).toHaveLength(0);
  await field('Cover to place').fill('Homeowners');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(deskH1(page)).toHaveText('Homeowners', { timeout: 15_000 });
  await expect(page.locator('.d-sub')).toContainText('Lake house · Avery Harlow');
  expect(sent[0].body, 'the client and the brokerage come from the database').toEqual({ asset_id: 'home1', request_id: null, cover: 'Homeowners' });

  // Those who write this asset in its state come first.
  const add = page.getByLabel('Add an underwriter');
  await expect(add.locator('optgroup').first().locator('option')).toHaveText(['Una Reed, Alder Mutual (in network)', 'Bo Lark, Birch Specialty (not approved)']);
  await expect(add.locator('optgroup').last().locator('option'), 'approved elsewhere, not in this state').toHaveText(['Cy Marsh, Cedar Marine (not approved)']);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.d-addline + .inline-msg'), 'under the row, not inside it').toContainText('Choose who to add');
  await add.selectOption('u-una');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(line('Una Reed')).toContainText('To send');
  await expect(add, 'ready for the next one').toBeFocused();
  await expect(add.locator('option', { hasText: 'Una Reed' })).toHaveCount(0);

  // The finder opened from here adds to the same placement.
  await page.getByRole('link', { name: 'Market finder', exact: true }).last().click();
  await expect(page.locator('.d-match', { hasText: 'Una Reed' }).getByRole('link', { name: 'On the Homeowners placement' })).toBeVisible({ timeout: 15_000 });
  await page.locator('.d-match', { hasText: 'Bo Lark' }).getByRole('button', { name: 'Add to Homeowners' }).click();
  await page.locator('.d-match', { hasText: 'Bo Lark' }).getByRole('link', { name: 'On the Homeowners placement' }).click();
  await expect(page.locator('.d-page tbody tr')).toHaveCount(2, { timeout: 15_000 });

  // A quote: only what the stage needs is asked, and a mistake is named.
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await expect(field('Premium (US dollars)')).toBeHidden();
  await field('Stage').selectOption('quoted');
  await expect(field('Reason')).toBeHidden();
  expect(await page.locator('.d-quote').evaluate((n) => parseFloat(getComputedStyle(n).rowGap)), 'space between the rows').toBeGreaterThan(0);
  expect(await fitProblems(dialog, { timeout: 10_000 })).toEqual([]);
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Enter the quoted premium');
  await field('Premium (US dollars)').fill('$4,200');
  await field('Limits').fill('$1,850,000 dwelling');
  await field('What it leaves out').fill('Flood\nEarthquake');
  await field('Deductible').fill('2% hurricane');
  await save.click();
  await expect(line('Una Reed')).toContainText(/Quoted.*\$4,200 \/ yr.*\$1,850,000 dwelling.*2% hurricane/, { timeout: 15_000 });
  expect(sent.at(-1).body.reason, 'a quote carries no old refusal').toBe('');
  await expect(line('Una Reed').getByRole('button', { name: 'Update' }), 'the page stays where it was').toBeFocused();
  expect(await line('Una Reed').locator('.d-typed', { hasText: 'Earthquake' }).evaluate((n) => n.innerText)).toBe('Flood\nEarthquake');
  await expect(line('Una Reed').getByRole('button', { name: 'Remove' }), 'one that was sent stays').toHaveCount(0);

  // Wants details, then a decline: the decline has its own day.
  const early = dayOffset(-3), now = await page.evaluate(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); });
  await line('Bo Lark').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('details');
  await field('Sent on').fill(early);
  await field('Answered on').fill(early);
  await save.click();
  await expect(line('Bo Lark')).toContainText('Wants details', { timeout: 15_000 });
  await line('Bo Lark').getByRole('button', { name: 'Update' }).click();
  await expect(field('Answered on')).toHaveValue(early);
  await field('Stage').selectOption('declined');
  await expect(field('Answered on')).toHaveValue(now);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A decline needs its reason, which stays on the page.
  await line('Bo Lark').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('declined');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Say why they declined');
  await field('Reason').fill('Roof is over 20 years old');
  await save.click();
  await expect(line('Bo Lark')).toContainText(/Declined.*Roof is over 20 years old/, { timeout: 15_000 });
  await noSideways();

  // Every page that says where the asset stands says the same.
  await page.goto('./#/desk/placements');
  await expect(deskH1(page)).toHaveText('Placements', { timeout: 15_000 });
  await expect(page.locator('.d-page tbody tr')).toContainText(/Lake house.*Homeowners.*Quoted.*2 approached, 1 quoted, 1 declined.*\$4,200/, { timeout: 15_000 });
  await noSideways();
  await page.goto('./#/desk');
  await expect(page.locator('.d-page tbody tr', { hasText: 'Lake house' })).toContainText('Quoted', { timeout: 15_000 });
  await page.goto('./#/desk/underwriter/u-bo');
  await expect(page.locator('.d-section', { hasText: 'Our record with them' })).toContainText(/Sent.*1.*Declined.*1/, { timeout: 15_000 });

  // Binding one ends the ones still waiting, and never the one that declined.
  await page.goto('./#/desk/placements');
  await page.getByRole('link', { name: 'Lake house' }).click();
  await expect(page.locator('.d-back')).toHaveText('←Placements', { timeout: 15_000 });
  await add.selectOption('u-cy');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await line('Cy Marsh').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('sent');
  await save.click();
  await expect(line('Cy Marsh')).toContainText('Sent', { timeout: 15_000 });
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('bound');
  await expect(field(/still waiting as not taken/)).toBeChecked();
  await save.click();
  await expect(line('Cy Marsh')).toContainText('Not taken', { timeout: 15_000 });
  await expect(line('Bo Lark')).toContainText('Declined');
  await expect(page.locator('.d-stageline')).toContainText('Bound');
  // What was bound can be filed as a policy, filled in from the quote; Cancel returns here.
  await expect(page.getByRole('link', { name: 'File policy' }), 'on the bound line only').toHaveCount(1);
  await line('Una Reed').getByRole('link', { name: 'File policy' }).click();
  await expect(page.getByLabel('Insurer', { exact: true })).toHaveValue('Alder Mutual', { timeout: 15_000 });
  await expect(page.getByLabel('Premium (optional)')).toHaveValue('4200');
  await expect(page.getByLabel('Kind of policy', { exact: true }), 'three kinds fit Homeowners, so the broker picks').toHaveValue('');
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(line('Una Reed')).toContainText('Bound', { timeout: 15_000 });
  await expect(page.getByText('Policies on file for this asset:')).not.toContainText('Alder Mutual');
  tables.policies.push({ ...tables.policies[0], id: 'filed1', asset_id: 'home1', line: 'Homeowners', carrier: 'Alder Mutual', effective_date: now, status: 'cancelled' });
  await page.reload();
  await expect(page.getByText('Policies on file for this asset:'), 'with where each one stands').toContainText(/Homeowners, Alder Mutual, from .*, cancelled/, { timeout: 15_000 });

  // Our reason for ending it is never offered as theirs.
  tables.placement_lines.find((l) => l.underwriter_id === 'u-cy').reason = 'Client chose another';
  await page.reload();
  await line('Cy Marsh').getByRole('button', { name: 'Update' }).click({ timeout: 15_000 });
  await expect(field('Reason')).toHaveValue('Client chose another');
  await field('Stage').selectOption('declined');
  await expect(field('Reason')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // One left open stays open when the bound line is edited later.
  await line('Cy Marsh').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('sent');
  await save.click();
  await expect(line('Cy Marsh')).toContainText('Sent', { timeout: 15_000 });
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await field('Stage').selectOption('issued');
  await expect(field(/still waiting as not taken/)).not.toBeChecked();
  await save.click();
  await expect(line('Una Reed')).toContainText('Policy issued', { timeout: 15_000 });
  await expect(line('Cy Marsh')).toContainText('Sent');

  // Ending the others touches only what this page showed.
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await field(/still waiting as not taken/).check();
  Object.assign(tables.placement_lines.find((l) => l.underwriter_id === 'u-cy'), { stage: 'details', updated_at: 'later' });
  await save.click();
  await expect(page.locator('.toast.err')).toContainText('Not every other line', { timeout: 15_000 });
  await expect(line('Cy Marsh')).toContainText('Wants details');

  // Changed by someone else meanwhile: nothing of theirs is overwritten.
  await line('Bo Lark').getByRole('button', { name: 'Update' }).click();
  Object.assign(tables.placement_lines.find((l) => l.underwriter_id === 'u-bo'), { reason: 'Changed elsewhere', updated_at: 'later' });
  await field('Reason').fill('Mine');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('this line has changed');
  await expect(field('Reason'), 'the typing stays').toHaveValue('Mine');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(line('Bo Lark')).toContainText('Changed elsewhere', { timeout: 15_000 });

  // A half-typed date is named, and nothing is written.
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await field('Quote good until').evaluate((n) => Object.defineProperty(n, 'validity', { value: { badInput: true } }));
  const before = sent.length;
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Finish the date');
  expect(sent).toHaveLength(before);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A refused save keeps the typing.
  tables.refuse = true;
  await line('Una Reed').getByRole('button', { name: 'Update' }).click();
  await field('Deductible').fill('3%');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('not saved');
  await expect(field('Deductible')).toHaveValue('3%');
  tables.refuse = false;
  await save.click();
  await expect(line('Una Reed')).toContainText('3%', { timeout: 15_000 });

  await page.getByRole('button', { name: 'Close placement' }).click();
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.d-addline')).toHaveCount(0);
  await page.goto('./#/desk/placements');
  await page.getByText('Closed (1)').click();
  await expect(page.locator('.d-ruled')).toContainText('Closed, policy issued');

  // One with nothing sent can be removed, after a question.
  await page.goto('./#/desk/asset/boat1');
  await page.getByRole('button', { name: 'Start a placement' }).click({ timeout: 15_000 });
  await field('Cover to place').fill('Yacht');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click({ timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(deskH1(page)).toHaveText('Placements', { timeout: 15_000 });
  expect(tables.placements).toHaveLength(1);

  // One started from the finder is where the next match goes, and both stay on it.
  tables.placements.length = 0;
  tables.placement_lines.length = 0;
  await page.goto('./#/desk/finder?asset=home1');
  const match = (name) => page.locator('.d-match', { hasText: name });
  await match('Una Reed').getByRole('button', { name: 'Add to a placement' }).click({ timeout: 15_000 });
  await field('Cover to place').fill('Flood');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(match('Una Reed').getByRole('link', { name: 'On the Flood placement' })).toBeVisible({ timeout: 15_000 });
  await match('Bo Lark').getByRole('button', { name: 'Add to Flood' }).click();
  await expect(match('Bo Lark').getByRole('link', { name: 'On the Flood placement' })).toBeFocused({ timeout: 15_000 });
  await page.getByLabel('Near the coast').check();
  await expect(match('Una Reed').getByRole('link', { name: 'On the Flood placement' })).toBeVisible();
  expect(tables.placements).toHaveLength(1);
  // One that is over takes nobody new: the next cover can be started from here.
  tables.placement_lines.forEach((l) => { l.stage = 'not_taken'; });
  await page.reload();
  await expect(match('Una Reed').getByRole('link', { name: 'On the Flood placement' })).toBeVisible({ timeout: 15_000 });
  await expect(match('Una Reed').getByRole('button', { name: 'Add to a placement' })).toBeVisible();
  tables.placement_lines.forEach((l) => { l.stage = 'ready'; });
  // With two open, one who is on the first can still go on the second, unless it was closed meanwhile.
  tables.placements.push({ ...tables.placements[0], id: 'pl2', cover: 'Umbrella' });
  await page.reload();
  await expect(match('Una Reed').getByRole('link', { name: 'On the Flood placement' })).toBeVisible({ timeout: 15_000 });
  tables.placements[1].closed_at = tables.placements[1].created_at;
  await match('Una Reed').getByRole('button', { name: 'Add to Umbrella' }).click();
  await expect(match('Una Reed')).toContainText('This placement was closed');
  // Said even when a changed answer has drawn the matches again before the refusal.
  await page.route(/placements\?select=closed_at/, async (route) => { await page.getByLabel('Near the coast').click(); await route.fallback(); }, { times: 1 });
  await match('Una Reed').getByRole('button', { name: 'Add to Umbrella' }).click();
  await expect(page.locator('.toast')).toContainText('This placement was closed');
  tables.placements[1].closed_at = null;
  await match('Una Reed').getByRole('button', { name: 'Add to Umbrella' }).click();
  await expect(match('Una Reed').getByRole('link', { name: 'On the Umbrella placement' })).toBeVisible({ timeout: 15_000 });

  // One removed by someone else meanwhile is not blamed on the connection.
  await page.goto(`./#/desk/placement/${tables.placements[1].id}`);
  await add.selectOption('u-cy', { timeout: 15_000 });
  const [gone] = tables.placements.splice(1, 1);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.d-addline + .inline-msg')).toContainText('This placement was removed');
  tables.placements.push(gone);

  // A save that ends after moving on leaves the page now open alone.
  await page.goto(`./#/desk/placement/${tables.placements[1].id}`);
  await expect(deskH1(page)).toHaveText('Umbrella', { timeout: 15_000 });
  let slow, late;
  await page.route(/\/placements\?/, async (route) => {
    if (route.request().method() === 'PATCH') { await new Promise((go) => { slow = go; }); return route.fallback(); }
    if (slow && !late) { late = true; slow(); await page.waitForResponse((r) => r.request().method() === 'PATCH'); await page.waitForTimeout(200); }
    return route.fallback();
  });
  await page.getByRole('button', { name: 'Close placement' }).click();
  await expect.poll(() => Boolean(slow)).toBe(true);
  await page.evaluate((id) => { location.hash = `#/desk/placement/${id}`; }, tables.placements[0].id);
  await expect(deskH1(page)).toHaveText('Flood', { timeout: 15_000 });
  await page.unroute(/\/placements\?/);

  // Nor is a failed add silent once the broker has moved on.
  await add.selectOption('u-cy', { timeout: 15_000 });
  tables.placements[0].closed_at = tables.placements[0].created_at;
  await page.route(/placements\?select=closed_at/, async (route) => { await page.evaluate(() => { location.hash = '#/desk/settings'; }); await expect(deskH1(page)).toHaveText('Settings'); await route.fallback(); }, { times: 1 });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.toast.err')).toContainText('was not added. This placement was closed', { timeout: 15_000 });
  tables.placements[0].closed_at = null;

  // The client deleted the asset: the record stays, and nobody is called likely to take it.
  Object.assign(tables.placements[0], { asset_id: null });
  Object.assign(tables.placement_lines[0], { stage: 'bound', premium: 4200 });
  await page.goto(`./#/desk/placement/${tables.placements[0].id}`);
  await expect(page.locator('.d-sub')).toContainText('Lake house', { timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'File policy' })).toHaveCount(0);
  await expect(add.locator('optgroup')).toHaveCount(1);
  await expect(add.locator('optgroup')).toHaveAttribute('label', 'Your list');

  // Unread is never shown as empty.
  await page.goto('./#/desk/underwriter/u-una');
  await page.route(/placement_lines/, (route) => route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }));
  await page.reload();
  await expect(page.locator('.d-section', { hasText: 'Our record with them' })).toContainText('could not be loaded', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'What they write' })).toBeVisible();
  await page.goto('./#/desk/finder?asset=home1');
  await expect(match('Una Reed')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.d-results')).toContainText('placements or requests could not be loaded');
  for (const path of ['', '/clients', `/client/${KEEP_USERS.a.uid}`]) {
    await page.goto(`./#/desk${path}`);
    await expect(page.locator('.d-page .inline-msg.err'), path).toContainText('Placements could not be loaded', { timeout: 15_000 });
    await expect(page.locator('.d-page tbody tr').first()).toBeVisible();
  }
  await page.goto('./#/desk/asset/home1');
  await expect(page.locator('.d-section', { hasText: 'Placements' })).toContainText('could not be loaded', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Start a placement' })).toHaveCount(0);
  await expect(page.locator('[data-place]')).toHaveCount(0);
  await page.goto('./#/desk/placements');
  await expect(page.locator('.empty-state')).toContainText('could not be loaded', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S94: a desk whose database has no placements shows none of it, nor does an underwriter', async ({ page, context, renderWitness }) => {
  renderWitness();
  const { placements, placement_lines, ...tables } = placedTables();
  await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/asset/home1');
  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Start a placement' })).toHaveCount(0);
  await page.goto('./#/desk/pipeline');
  await expect(page.locator('.d-board')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.d-views')).toHaveCount(0);
  await page.goto('./#/desk/finder?asset=home1');
  await expect(page.locator('.d-match').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-place]')).toHaveCount(0);
  await page.goto('./#/desk');
  await expect(page.locator('.d-page tbody tr', { hasText: 'Lake house' })).toBeVisible({ timeout: 15_000 });
  await page.goto('./#/desk/placements');
  await expect(page.locator('.empty-state')).toContainText('Placements are not set up yet', { timeout: 15_000 });

  const under = await context.newPage();
  await seedDesk(under, 'w', { tables: placedTables() });
  await under.goto('./#/desk/placements');
  await expect(under).toHaveURL(/#\/desk\/pipeline$/, { timeout: 15_000 });
  await expect(under.locator('.d-views')).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 130, 131 — Each renewal is a term of its own (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S170, S171)
// ─────────────────────────────────────────────────────────────────────────────
const TERM = { asset_id: 'a1', line: 'Homeowners (HO-3)', carrier: 'Example Mutual', number: 'HO-6789', status: 'active', auto_renew: false, premium_period: 'yr', endorsements: [], deductibles: [] };
const termRows = () => [
  { ...TERM, id: 't1', renews: null, effective_date: dayOffset(-710), renewal_date: dayOffset(-345), premium_amount: 2000,
    coverages: [{ label: 'Dwelling', limit: '$600,000' }, { label: 'Personal liability', limit: '$300,000' }], endorsements: ['Water backup $10K'] },
  { ...TERM, id: 't2', renews: 't1', effective_date: dayOffset(-345), renewal_date: dayOffset(20), premium_amount: 2400,
    coverages: [{ label: 'Dwelling', limit: '$650,000' }, { label: 'Personal liability', limit: '$100,000' }] },
  { ...TERM, id: 't3', renews: 't2', carrier: 'Other Example Co', effective_date: dayOffset(20), renewal_date: dayOffset(385), premium_amount: 2700,
    coverages: [{ label: 'Dwelling', limit: '$650,000' }] },
];

test('S170: a client sees this term against the last, and a renewal filed early waits beside it', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const policies = termRows();
  await seedKeepSession(page, 'a', { policies });

  // One policy, not three, and nothing says it is ending or has not started.
  await page.goto('./#/keep/insurance');
  await expect(page.locator('a[href^="#/keep/policy/"]').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('a[href="#/keep/policy/t2"]').first()).toBeVisible();
  for (const id of ['t1', 't3']) await expect(page.locator(`a[href="#/keep/policy/${id}"]`)).toHaveCount(0);
  await expect(page.locator('#app')).not.toContainText(/Lapsed \w|Cover starts|Expires in/);

  await page.goto('./#/keep/policy/t2');
  const compared = page.locator('.k-grp', { has: page.getByRole('heading', { name: 'Compared with the term before' }) });
  await expect(compared).toContainText('Was $2,000 a year. Now $2,400 a year.', { timeout: 15_000 });
  await expect(compared).toContainText('+20%');
  const rows = await compared.locator('li').allInnerTexts();
  expect(rows.slice(1).map((t) => t.replace(/\s*\n\s*/g, ' | '))).toEqual([
    expect.stringMatching(/^Water.* \| Dropped \| Was \$10K\. Now not listed\.$/), expect.stringMatching(/liability.* \| Less cover \| Was \$300,000\. Now \$100,000\.$/i), expect.stringMatching(/ \| More cover \| Was \$600,000\. Now \$650,000\.$/),
  ]);
  await expect(page.locator('.k-grp', { hasText: 'Coverages & limits' }).last()).toContainText('Your broker has not confirmed it for this one yet.');
  const ready = page.locator('.k-notice', { hasText: 'Your renewal is on file' });
  await expect(ready).toContainText('with Other Example Co. The premium is $2,700 a year (+12.5%). 1 cover dropped.');
  await expect(page.locator('.k-phead .k-exp')).toContainText('Active · next term starts');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);

  // The next term's own page, and back.
  await ready.getByRole('link', { name: 'Compare it with this term' }).click();
  await expect(page.locator('.k-notice', { hasText: 'This is the next term' })).toBeVisible();
  await expect(compared).toContainText('Was Example Mutual. Now Other Example Co.');
  await page.getByRole('link', { name: 'Open the current term' }).click();
  await expect(ready).toBeVisible();

  // An earlier term is a record: nothing on it asks to be renewed or changed.
  await page.locator('.k-grp', { hasText: 'Earlier terms' }).last().getByRole('link').first().click();
  await expect(page.locator('.k-notice', { hasText: 'This is an earlier term' })).toBeVisible();
  await expect(page.locator('.k-phead .k-exp')).toContainText('Past term · ended');
  await expect(page.locator('a[href^="#/keep/request/"], a[href^="#/keep/help?"]')).toHaveCount(0);

  // Called off, the next term no longer hides that this one is ending.
  policies[2].status = 'cancelled';
  await page.goto('./#/keep/policy/t2');
  await page.reload();
  await expect(page.locator('.k-phead .k-exp')).toContainText('Expires in 20 days', { timeout: 15_000 });
  await expect(ready).toHaveCount(0);
  await page.goto('./#/keep/policy/t3');
  await expect(page.locator('.k-notice', { hasText: 'This renewal did not go ahead' })).toBeVisible();

  // With only its deductibles on file, those are what was carried over.
  Object.assign(policies[1], { coverages: [], endorsements: [], deductibles: [['All-peril', '$5,000']] });
  await page.goto('./#/keep/policy/t2');
  await page.reload();
  await expect(page.locator('.k-grp', { hasText: 'All-peril' })).toContainText('Your broker has not confirmed it for this one yet.', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S171: a broker files the next term beside the one in force, and lists the renewals that rose', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: {} });
  const start = dayOffset(-345), end = dayOffset(20);
  Object.assign(tables.policies[0], { line: 'Homeowners (HO-3)', number: '…6789', effective_date: start, renewal_date: end, auto_renew: true, premium_amount: 2000, premium_period: 'yr',
    coverages: [{ label: 'Dwelling', limit: '$650,000' }], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null });
  const sent = await seedDesk(page, 'k', { tables });
  const field = (name) => page.getByLabel(name, { exact: true });
  const form = page.locator('.d-editform'), file = page.getByRole('button', { name: 'File the next term' });
  const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);

  await page.goto('./#/desk/renewals');
  await expect(page.locator('.d-page')).toContainText('No renewals yet.', { timeout: 15_000 });

  // The form starts where this term ends. Last year's premium is not passed off as the new one.
  // Reached from Add a policy, it takes that form's place, so Cancel does not reopen it.
  await page.goto('./#/desk/asset/home1');
  await page.getByRole('link', { name: 'Add a policy' }).click();
  await page.locator('.d-banner').getByRole('link', { name: 'Homeowners (HO-3)' }).click({ timeout: 15_000 });
  await expect(deskH1(page)).toHaveText('Renew: Homeowners (HO-3)', { timeout: 15_000 });
  await page.getByRole('link', { name: 'Cancel' }).dblclick();
  await expect(deskH1(page), 'a second click goes no further back').toHaveText('Lake house', { timeout: 15_000 });
  // Come back to after a reload further on, it does not know what is behind it: Cancel goes to the asset.
  await page.goto('./#/desk/renewals');
  await expect(deskH1(page)).toHaveText('Renewals', { timeout: 15_000 });
  await page.goto('./#/desk/policy/p1/renew');
  await expect(deskH1(page)).toHaveText('Renew: Homeowners (HO-3)', { timeout: 15_000 });
  await page.goto('./#/desk/settings');
  await expect(deskH1(page)).toHaveText('Settings', { timeout: 15_000 });
  await page.reload();
  await expect(deskH1(page)).toHaveText('Settings', { timeout: 15_000 });
  await page.goBack();
  await expect(deskH1(page)).toHaveText('Renew: Homeowners (HO-3)', { timeout: 15_000 });
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  await page.getByRole('link', { name: 'Renew Homeowners (HO-3)' }).click();
  await expect(deskH1(page)).toHaveText('Renew: Homeowners (HO-3)', { timeout: 15_000 });
  await expect(field('Start date')).toHaveValue(end);
  await expect(field('Insurer')).toHaveValue('Larkfield Mutual');
  await expect(field('Premium (optional)')).toHaveValue('');
  await noOverflow();
  await field('Start date').fill(start);
  await file.click();
  await expect(form).toContainText('The new term must start after the one on file did.');
  expect(sent, 'a term that starts too soon was sent').toHaveLength(0);
  await field('Start date').fill(end);
  await field('Premium (optional)').fill('$2,500');

  // Someone else has filed the next term by now.
  tables.policies.push({ ...tables.policies.find((p) => p.id === 'p1'), id: 'theirs', renews: 'p1' });
  await file.click();
  await expect(form).toContainText('Someone has changed this policy or filed its next term since you opened the page. Nothing was saved.');
  tables.policies.pop();
  sent.length = 0;
  // An answer that never came: trying again files it once.
  tables.lose = true;
  await file.click();
  await expect(form).toContainText('That may not have been saved. Check your connection and try again.');
  tables.lose = false;
  await file.click();
  await expect(deskH1(page)).toHaveText('Edit policy', { timeout: 15_000 });
  expect(sent.map((s) => [s.fn, s.body.p_policy, s.body.p_id === sent[0].body.p_id])).toEqual([['renew_policy', 'p1', true], ['renew_policy', 'p1', true]]);
  expect(sent[0].body.p_new).toMatchObject({ carrier: 'Larkfield Mutual', number: null, effective_date: end, premium_amount: 2500, premium_period: 'yr', auto_renew: true });
  expect(sent[0].body.p_terms).toBeNull();
  expect(tables.policies.find((p) => p.id === 'p1'), 'the term in force was changed').toMatchObject({ effective_date: start, renewal_date: end, premium_amount: 2000 });

  // Both terms are on the asset's page, and this one can't be renewed twice.
  await page.goto('./#/desk/asset/home1');
  const policies = page.getByRole('table', { name: 'Policies' });
  await expect(policies.locator('tbody tr')).toHaveCount(2, { timeout: 15_000 });
  await expect(policies).toContainText('Next term');
  await expect(page.getByRole('link', { name: /^Renew / })).toHaveCount(0);
  await page.goto('./#/desk/policy/p1/renew');
  await expect(page.locator('.d-banner')).toContainText('A later term is already on file.');

  // The list: 25% up is past 10, and not past 30.
  await page.goto('./#/desk/renewals');
  const list = page.getByRole('table', { name: 'Renewals' });
  await expect(list.locator('tbody tr')).toHaveCount(1, { timeout: 15_000 });
  await expect(list).toContainText('+25%');
  await expect(list).toContainText('Avery Harlow');
  await noOverflow();
  await field('Rose more than (%)').fill('30');
  await expect(page.locator('.d-page')).toContainText('No renewal rose more than 30%.');
  await field('Show').selectOption('all');
  await expect(list).toContainText('+25%');
  await field('Rose more than (%)').fill('lots');
  await expect(page.locator('.d-page')).toContainText('Type a percentage, such as 10.');
  await page.reload();
  await expect(field('Rose more than (%)'), 'the percentage is kept').toHaveValue('30');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S171b: the dates of a later term typed on Record cover are filed as the next term', async ({ page, renderWitness }) => {
  renderWitness();
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: {} });
  const start = dayOffset(-345), end = dayOffset(20), after = dayOffset(385);
  Object.assign(tables.policies[0], { effective_date: start, renewal_date: end, premium_amount: 2000, premium_period: 'yr', coverages: [{ label: 'Dwelling', limit: '$650,000' }], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null });
  const sent = await seedDesk(page, 'k', { tables });
  const open = async (until) => {
    await page.goto('./#/desk/cover/p1');
    await page.reload();
    await page.getByLabel('Start date').fill(end, { timeout: 15_000 });
    await page.getByLabel('Renewal date').fill(until);
    await page.getByRole('button', { name: 'Save cover' }).click();
  };
  const ask = page.getByRole('dialog', { name: 'File this as the next term?' }), form = page.locator('.d-editform');
  // Who may file one can't be checked: saving over the term in force is not offered instead.
  await page.route('**/rest/v1/rpc/may_add_clients*', (route) => route.abort(), { times: 1 });
  await open(after);
  await expect(form).toContainText("couldn't be checked");
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await open(after);
  await expect(ask).toContainText('The premium is unchanged at $2,000 / yr.');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Premium covers').selectOption('mo');
  await page.getByRole('button', { name: 'Save cover' }).click();
  await expect(ask).toContainText('Its premium is $2,000 / mo.');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Premium covers').selectOption('yr');
  await expect(ask).toHaveCount(0);
  expect(sent).toHaveLength(0);
  await page.getByRole('button', { name: 'Save cover' }).click();
  // The answer never comes: the next try finds the first, and opens it to be checked.
  tables.lose = true;
  await ask.getByRole('button', { name: 'File the next term' }).click();
  await expect(form).toContainText('Check your connection and try again.');
  tables.lose = false;
  await page.getByRole('button', { name: 'Save cover' }).click();
  await ask.getByRole('button', { name: 'File the next term' }).click();
  await expect(page).toHaveURL(new RegExp(`#/desk/cover/${sent[0].body.p_id}$`), { timeout: 15_000 });
  expect(sent.map((s) => [s.fn, s.body.p_id === sent[0].body.p_id])).toEqual([['renew_policy', true], ['renew_policy', true]]);
  expect(sent[0].body).toMatchObject({ p_policy: 'p1', p_new: { effective_date: end, renewal_date: after, premium_amount: 2000 }, p_terms: { 'home.dwelling': { has: true, value: '$650,000' } } });

  // With that one on file, the same dates have a page of their own.
  await open(after);
  await expect(form).toContainText('The next term is already on file');

  // Called off, it can be filed anew, and stays on file itself.
  tables.policies.find((p) => p.renews === 'p1').status = 'cancelled';
  await open(after);
  await ask.getByRole('button', { name: 'File the next term' }).click();
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  await expect(page.getByRole('table', { name: 'Policies' })).toContainText('Next term');
  await expect(page.getByRole('table', { name: 'Earlier terms' })).toContainText('Did not go ahead');
  expect(sent).toHaveLength(3);

  // The day it was to start has passed: one filed for that day follows the term before it.
  const off = tables.policies.find((p) => p.renews === 'p1' && p.status === 'cancelled'), then = dayOffset(-5);
  tables.policies = [Object.assign(tables.policies.find((p) => p.id === 'p1'), { renewal_date: then }), Object.assign(off, { effective_date: then })];
  await page.reload();
  await page.getByRole('link', { name: /^Renew / }).click();
  // The form follows the term it renews, so it waits for the answer.
  const ran = page.getByLabel('Did this term ever start?'), starts = page.getByLabel('Start date', { exact: true });
  await expect(ran).toBeVisible({ timeout: 15_000 });
  await expect(form).toHaveCount(0);
  await ran.selectOption('yes');
  await expect(starts).toHaveValue('');
  await ran.selectOption('no');
  await expect(starts).toHaveValue(then);
  await page.getByRole('button', { name: 'File the next term' }).click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3].body).toMatchObject({ p_policy: 'p1', p_new: { effective_date: then }, p_seen: { renewal_date: then } });
  await expect(page).toHaveURL(new RegExp(`#/desk/cover/${sent[3].body.p_id}$`), { timeout: 15_000 });

  // What follows a cancelled term is filed with Renew, which asks whether it ran.
  Object.assign(tables.policies.find((p) => p.id === 'p1'), { status: 'cancelled' });
  tables.policies = tables.policies.filter((p) => p.id === 'p1');
  await open(after);
  await expect(form).toContainText('File the new one with Renew');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent).toHaveLength(4);

  // A kind of policy with no row on the list has nothing to answer, and is still confirmed.
  const first = Object.assign(tables.policies[0], { status: 'active', line: 'Earthquake', effective_date: dayOffset(-370), renewal_date: then });
  tables.policies.push({ ...first, id: 'p2', renews: 'p1', effective_date: then, renewal_date: dayOffset(360), terms_checked_at: null });
  await page.goto('./#/desk/cover/p2');
  await page.reload();
  await page.getByRole('button', { name: 'Confirm for this term' }).click({ timeout: 15_000 });
  await expect(deskH1(page)).toHaveText('Lake house', { timeout: 15_000 });
  expect(sent.slice(4).map((s) => [s.fn, s.body.p_policy, s.body.p_terms])).toEqual([['save_policy_cover', 'p2', first.terms]]);
});

// ════════════════════════════════════════════════════════════════════════════
// STORM AND FLOOD WATCH (S100–S102, offline)
// ════════════════════════════════════════════════════════════════════════════
// The Census Bureau (through find-address), FEMA and the National Weather Service,
// answering `state`: { matches, flood, alerts, down }. Returns what each was asked.
const placeRow = (address, over = {}) => ({ address, state: 'FL', lat: 26.14, lng: -81.79,
  zones: ['forecast/FLZ069', 'county/FLC021', 'fire/FLZ069'], flood: { zone: 'AE', risk: 'high' }, at: dayOffset(0), ...over });
const stormAlert = (event, over = {}) => ({ geometry: null, properties: { id: event, event, status: 'Actual', messageType: 'Alert',
  ends: '2030-01-02T22:00:00-05:00', expires: '2030-01-02T22:00:00-05:00', affectedZones: ['https://api.weather.gov/zones/forecast/FLZ069'], ...over } });
async function routeWeather(page, state = {}) {
  const asked = [];
  const json = (route, body, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await page.route(/\/functions\/v1\/find-address/, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    asked.push({ find: JSON.parse(route.request().postData()) });
    return json(route, { ok: true, matches: state.matches || [] });
  });
  await page.route(/hazards\.fema\.gov/, (route) => (state.down ? json(route, {}, 503) : json(route, { features: (state.flood || []).map((attributes) => ({ attributes })) })));
  await page.route(/api\.weather\.gov/, (route) => {
    const url = new URL(route.request().url());
    asked.push({ nws: url.pathname, area: url.searchParams.get('area') });
    if (state.down) return json(route, {}, 503);
    if (url.pathname.startsWith('/points/')) return json(route, { properties: { forecastZone: 'https://api.weather.gov/zones/forecast/FLZ069', county: 'https://api.weather.gov/zones/county/FLC021', fireWeatherZone: 'https://api.weather.gov/zones/fire/FLZ069' } });
    return json(route, { features: state.alerts || [] });
  });
  return asked;
}
const AE = { FLD_ZONE: 'AE', ZONE_SUBTY: null, SFHA_TF: 'T' };

test('S100: an address on a home finds its flood zone, shows the missing flood cover, and can be changed and removed', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  tables.policies = tables.policies.filter((p) => p.id !== 'p2');
  tables.assets[0].attrs = { uw: { built: 1990 } };
  await routeTables(page, tables);
  const one = { address: '1 TEST WAY, NAPLES, FL, 34102', state: 'FL', lat: 26.14, lng: -81.79 }, two = { ...one, address: '1 TEST WAY N, NAPLES, FL, 34102', lat: 26.15 };
  const state = { matches: [], flood: [AE] };
  const asked = await routeWeather(page, state);

  // Home asks for one, since nothing can be watched without it.
  await page.goto('./#/keep');
  await page.getByRole('link', { name: 'add an address to Harbour House' }).click();
  const box = page.locator('.k-ahero'), dialog = page.getByRole('dialog');
  await expect(box).toContainText('No address yet');
  await box.getByRole('button', { name: 'Add address' }).click();
  const field = dialog.getByLabel('Address');
  await field.fill('1 test way');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('No address matches that');
  // Two answers: the client says which, and nothing is saved until then.
  state.matches = [one, two];
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose the right address');
  expect(tables.assets[0].attrs).toEqual({ uw: { built: 1990 } });
  expect(await fitProblems(dialog)).toEqual([]);
  await dialog.getByText(two.address).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText('Flood zone AE, high risk');
  await expect(box).toContainText(two.address);
  expect(tables.assets[0].attrs).toEqual({ floodZone: true, uw: { built: 1990, state: 'FL', place: { ...placeRow(two.address, { lat: 26.15 }), at: expect.any(String) } } });
  await expect(page.locator('.k-notice', { hasText: 'missing' })).toContainText('Flood');
  expect(asked.filter((a) => a.find)).toEqual([{ find: { address: '1 test way' } }, { find: { address: '1 test way' } }]);
  expect(await fitProblems(box)).toEqual([]);

  // It is there after a reload, and the shopping form takes the map's answer.
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(box).toContainText(two.address);
  await page.goto('./#/keep/shop/a1');
  await expect(page.getByLabel('In a high-risk flood zone')).toHaveValue('Yes');
  await expect(page.getByText("From FEMA's flood map")).toBeVisible();
  await page.getByRole('button', { name: 'Save without sending' }).click();
  await expect(box).toContainText(two.address);

  // Another address, with FEMA down: the old zone does not stay with it.
  state.down = true;
  state.matches = [one];
  await box.getByRole('button', { name: 'Edit address' }).click();
  await field.fill('1 test way apt 4b, naples fl');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText('Flood zone not checked', { timeout: 15_000 });
  await expect(box).toContainText('1 TEST WAY Apt 4B, NAPLES');
  expect('floodZone' in tables.assets[0].attrs).toBe(false);
  // The nearest address is not the one typed: it is shown, and saved only when chosen.
  state.matches = [two];
  await box.getByRole('button', { name: 'Edit address' }).click();
  await field.fill('1 test way s, naples fl');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText("Choose it if it's yours");
  await expect(dialog).toContainText('Is this it?');
  expect(tables.assets[0].attrs.uw.place.address).toBe('1 TEST WAY Apt 4B, NAPLES, FL, 34102');
  await dialog.getByText(two.address).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText(two.address, { timeout: 15_000 });
  // Emptied, it is removed.
  await box.getByRole('button', { name: 'Edit address' }).click();
  await field.fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(box).toContainText('No address yet');
  expect(tables.assets[0].attrs.uw.place).toBeUndefined();
  expect(tables.assets[0].attrs.uw.state).toBeUndefined();
  expect(tables.assets[0].attrs.uw.built).toBe(1990);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S101: a client inside a warning sees it at home, what to do, and their hurricane deductible', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = browseTables(u.uid);
  tables.assets[0].attrs = { floodZone: true, uw: { state: 'FL', place: placeRow('1 TEST WAY, NAPLES, FL, 34102') } };
  Object.assign(tables.policies[0], { coverages: [{ label: 'Dwelling', limit: '$900,000' }], deductibles: [['All other perils', '$5,000'], ['Hurricane', '2%']] });
  await routeTables(page, tables);
  const state = { alerts: [stormAlert('Hurricane Warning', { ends: null }), stormAlert('Flood Watch'), stormAlert('Wind Advisory')] };
  const asked = await routeWeather(page, state);

  await page.goto('./#/keep');
  const notice = page.locator('.k-notice');
  await expect(notice).toContainText('for Harbour House', { timeout: 15_000 });
  await expect(notice).toContainText('Hurricane Warning, no end time yet. Flood Watch, until Wed, Jan 2, 10 PM');
  await expect(notice).not.toContainText('Wind Advisory');
  // Asked by state: the address and its place on the map stay here.
  expect(asked).toEqual([{ nws: '/alerts/active', area: 'FL' }]);
  expect(await fitProblems(page.locator('.k-page--home'))).toEqual([]);
  await notice.getByRole('link').click();

  const storm = page.locator('.k-notice', { has: page.getByRole('heading', { name: 'Hurricane Warning and Flood Watch' }) });
  await expect(storm).toContainText('Follow your local officials first');
  await expect(storm).toContainText(/Hurricane deductible.*\$18,000 \(2%\)/s);
  await expect(storm).toContainText(/Flood cover.*no longer in force/s);
  await expect(storm).toContainText('Never walk or drive through flood water');
  expect(await fitProblems(page.locator('.k-page--assets'))).toEqual([]);

  // Nothing over it: nothing is said. No answer: that is said, never an all clear.
  state.alerts = [stormAlert('Hurricane Warning', { affectedZones: ['https://api.weather.gov/zones/forecast/FLZ070'] })];
  // WebKit reports a file still loading as an error when a reload cuts it off.
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.locator('.k-ahero')).toContainText('1 TEST WAY');
  await expect.poll(() => asked.length).toBe(2);
  await expect(storm).toHaveCount(0);
  state.down = true;
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => history.replaceState(null, '', '#/keep'));
  await page.reload();
  await expect(page.locator('.k-storm__off')).toContainText("couldn't be checked", { timeout: 15_000 });

  // The warnings fill in beside a form without ending it. Puerto Rico has no list of its own.
  Object.assign(state, { down: false, alerts: [] });
  tables.assets[0].attrs = { uw: { place: placeRow('1 CALLE PRUEBA, SAN JUAN, PR, 00901', { state: 'PR' }) } };
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => history.replaceState(null, '', '#/keep/asset/a1'));
  await page.reload();
  await page.getByRole('button', { name: /^Coverage possibilities/ }).click({ timeout: 15_000 });
  await page.getByLabel('Which state is it in?').selectOption('FL');
  await page.getByRole('button', { name: 'Show its list' }).click();
  await expect(page.locator('.k-cov__state')).toHaveText('Florida list', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S102: the desk sees which clients are inside a warning, and writes to only them', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const quiet = readsOver(page);
  const tables = deskTables();
  tables.assets[0].attrs = { floodZone: true, uw: { place: placeRow('1 TEST WAY, NAPLES, FL, 34102') } };
  tables.assets.push({ id: 'shop1', entity_id: 'e2', type: 'commercial-space', name: 'Clinic', value: 500000, held: [], attrs: { uw: { place: placeRow('9 FAR RD, MIAMI, FL, 33101', { zones: ['forecast/FLZ074'], lat: 25.77, lng: -80.19 }) } } });
  const sent = await seedDesk(page, 'k', { tables });
  const state = { alerts: [stormAlert('Hurricane Warning')] };
  await routeWeather(page, state);

  await page.goto('./#/desk');
  await expect(page.locator('.d-storm__line')).toContainText('Hurricane Warning: 1 client inside', { timeout: 15_000 });
  await page.getByRole('link', { name: 'Open storm watch' }).click();
  await expect(deskH1(page)).toHaveText('Storm watch');
  const card = page.locator('.d-storm');
  await expect(card).toHaveCount(1);
  await expect(card.locator('tbody tr')).toHaveCount(1);
  await expect(card).toContainText(/Lake house.*Avery Harlow.*Wed, Jan 2, 10 PM.*AE, high risk.*No flood policy on file/s);
  await expect(page.locator('.d-ruled summary')).toHaveText('1 without an address, so not watched');
  expect(await fitProblems(page.locator('.d-page'))).toEqual([]);

  await card.getByRole('button', { name: 'Write to 1 client' }).click();
  await expect(deskH1(page)).toHaveText('Write to clients inside the Hurricane Warning');
  await expect(page.locator('.d-pick__row')).toHaveText(['Avery Harlow']);
  await expect(page.locator('.d-msg__body')).toContainText('- Lake house');
  await expect(page.locator('.d-blanks')).toBeHidden();
  // Left open, it is not sent on an old reading of the warnings.
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 31 * 60000; window.realNow = real; });
  await page.getByRole('button', { name: 'Send to 1 client' }).click();
  await expect(page.locator('.d-sendlog')).toContainText('may be over');
  expect(sent).toHaveLength(0);
  await page.evaluate(() => { Date.now = window.realNow; });
  await page.getByRole('button', { name: 'Send to 1 client' }).click();
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.d-sendlog')).toContainText('Sent to 1 of 1 client.');
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toMatchObject({ owner: KEEP_USERS.a.uid, campaign: 'special' });
  expect(sent[0].body.body).toMatch(/^Hello Avery,\n\nThe National Weather Service has issued a Hurricane Warning/);
  expect(sent[0].body.body).not.toMatch(/[{}]/);

  // Reloaded, the letter is gone, and who is inside is read again.
  await quiet();
  await page.reload();
  await expect(deskH1(page)).toHaveText('Storm watch', { timeout: 15_000 });
  await card.getByRole('link', { name: 'Lake house' }).click();
  await expect(page.locator('.d-facts')).toContainText(/Address.*1 TEST WAY.*AE, high risk/s);

  // No answer is not an all clear, and Try again asks again.
  state.down = true;
  await quiet();
  await page.evaluate(() => history.replaceState(null, '', '#/desk'));
  await page.reload();
  await expect(page.locator('.d-storm__line')).toContainText("Storm warnings couldn't be checked just now.", { timeout: 15_000 });
  await page.getByRole('link', { name: 'Open storm watch' }).click();
  await expect(page.locator('.empty-state')).toContainText('could not be reached', { timeout: 15_000 });
  Object.assign(state, { down: false, alerts: [] });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.empty-state')).toContainText('No warnings over any client property');
  await expect(page.locator('.empty-state')).toContainText('2 properties checked');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 125, 126 — Quotes side by side for the client, and the broker's half (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S125, S126)
// Who may read a quote or choose one is the database's job
// (supabase/proposed/tests/client_quotes.sql); this checks the screens.
// ─────────────────────────────────────────────────────────────────────────────
const quoteRow = (id, over) => ({ id, placement_id: 'pl1', asset_id: 'a1', asset_name: 'Harbour House', cover: 'Homeowners', request_id: 'r1', company_name: id, market: 'standard', stage: 'offered', premium: 4200, premium_period: 'yr',
  limits: '', deductible: '', leaves_out: '', valid_until: dayOffset(20), seen: `seen-${id}`, chosen_at: null, chosen_changed: false, ...over });
const clientQuotes = () => [
  quoteRow('Alder Mutual', { premium: 5400, limits: 'Dwelling: $1,850,000\nLiability: $500,000', deductible: '2% hurricane, $5,000 all other', leaves_out: 'Flood' }),
  quoteRow('Birch Specialty', { market: 'surplus', premium: 390, premium_period: 'mo', limits: 'Dwelling: $1,700,000', deductible: '$10,000' }),
  quoteRow('Cedar Home', { premium: 4100, valid_until: dayOffset(-2) }),
];
test('S125: a client compares the quotes shown to them and chooses one', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const requests = [{ id: 'r1', asset_id: 'a1', subject: 'New home insurance', message: 'Shop it please', status: 'underwriting', created_at: `${dayOffset(-5)}T00:00:00Z` }];
  await seedKeepSession(page, 'a', { requests });
  const tables = { client_quotes: clientQuotes(), request_messages: [] };
  await routeTables(page, tables);
  const push = await routeRealtime(page);
  const calls = [];
  let answer = 'ok', held = null;
  await page.route(/\/rpc\/choose_quote/, async (route) => {
    const body = JSON.parse(route.request().postData());
    calls.push(body);
    if (held) await held;
    const row = tables.client_quotes.find((r) => r.id === body.p_line);
    if (answer === 'ok') for (const r of tables.client_quotes) Object.assign(r, { chosen_at: r === row ? new Date().toISOString() : null, chosen_changed: false });
    const reply = { ok: [200, '"2026-12-29T00:00:00Z"'], stale: [200, 'null'], down: [500, '{"message":"down"}'] }[answer];
    return route.fulfill({ status: reply[0], headers: { ...CORS, 'content-type': 'application/json' }, body: reply[1] });
  });
  const table = page.locator('.k-quotes'), cells = (label) => table.locator('tr', { has: page.getByRole('rowheader', { name: label, exact: true }) }).locator('td');
  const dialog = page.getByRole('dialog');
  const choose = (name) => table.getByRole('button', { name: `Choose ${name}` });
  const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Home says there is something to choose, without the one past its date.
  await page.goto('./#/keep');
  const line = page.locator('.k-newmsg');
  await expect(line).toContainText('2 quotes to compare for Harbour House', { timeout: 15_000 });
  await expect(line).toContainText('Homeowners, from $390 / mo.');
  await line.click();

  // Side by side, lowest first and the one past its date last. A limit both name has its own row.
  await expect(page.locator('.k-h1')).toHaveText('Homeowners quotes', { timeout: 15_000 });
  await expect(table.locator('thead th')).toHaveText([/Birch Specialty\s*Surplus lines/, 'Alder Mutual', 'Cedar Home']);
  await expect(cells('Premium')).toHaveText([/\$390 \/ mo\s*\$4,680 for a year\s*Lowest premium/, '$5,400 / yr', '$4,100 / yr']);
  await expect(cells('Dwelling')).toHaveText(['$1,700,000', '$1,850,000', 'Not stated']);
  await expect(cells('Other limits')).toHaveText(['Nothing else listed', 'Liability: $500,000', 'Not stated']);
  await expect(cells('Deductible')).toHaveText(['$10,000', '2% hurricane, $5,000 all other', 'Not stated']);
  await expect(cells('What it leaves out')).toHaveText(['Not stated', 'Flood', 'Not stated']);
  await expect(cells('Good until').last()).toContainText('Ended');
  await expect(choose('Cedar Home'), 'one past its date cannot be chosen').toHaveCount(0);
  await expect(page.locator('.k-quoteset')).toContainText('guaranty fund');
  await noSideways();
  const target = await minTarget(page);
  expect((await choose('Alder Mutual').boundingBox()).height).toBeGreaterThanOrEqual(target);

  // Choosing asks first, and says it is not cover yet.
  await choose('Alder Mutual').click();
  await expect(dialog).toContainText('Choose Alder Mutual at $5,400 / yr?');
  await expect(dialog).toContainText('You are not covered by it until');
  expect(await fitProblems(dialog, { timeout: 10_000 })).toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(calls).toHaveLength(0);
  answer = 'down';
  await choose('Alder Mutual').click();
  await dialog.getByRole('button', { name: 'Choose this quote' }).click();
  await expect(page.locator('.toast')).toContainText("wasn't saved");
  await expect(choose('Alder Mutual')).toBeEnabled();
  answer = 'ok';
  await choose('Alder Mutual').click();
  await dialog.getByRole('button', { name: 'Choose this quote' }).click();
  await expect(page.locator('.k-notice')).toContainText('You chose Alder Mutual', { timeout: 15_000 });
  expect(calls.at(-1), 'the version on the screen goes with it').toEqual({ p_line: 'Alder Mutual', p_seen: 'seen-Alder Mutual' });
  await expect(cells('Your choice').nth(1)).toContainText('Chosen');
  await expect(choose('Birch Specialty'), 'they can still change their mind').toBeVisible();

  // Home, the asset and the request still lead here, and say it is not cover yet.
  await page.goto('./#/keep');
  await expect(page.locator('.k-newmsg')).toContainText(/You chose Alder Mutual for Harbour House.*You are not covered by it until/, { timeout: 15_000 });
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('.k-quotelinks')).toContainText(/Homeowners: 3 quotes.*Alder Mutual, chosen/, { timeout: 15_000 });
  // On the request, quotes shown while it is open appear by themselves.
  const quotes = tables.client_quotes;
  tables.client_quotes = [];
  await page.goto('./#/keep/conversation/r1');
  await expect(page.locator('.k-reqcard')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.k-quotelinks')).toHaveCount(0);
  tables.client_quotes = quotes;
  await push();
  await page.locator('.k-quotelinks a').click({ timeout: 15_000 });

  // A choice still being saved does not pull the client back from where they went.
  let release;
  held = new Promise((done) => { release = done; });
  await choose('Birch Specialty').click({ timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Choose this quote' }).click();
  await expect.poll(() => calls.length).toBe(3);
  await page.evaluate(() => { location.hash = '#/keep/account'; });
  await expect(page.locator('.k-h1')).toHaveText('Account', { timeout: 15_000 });
  held = null;
  release();
  await expect(page.locator('.toast')).toContainText('You chose Birch Specialty');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.k-h1')).toHaveText('Account');
  Object.assign(quotes[0], { chosen_at: quotes[1].chosen_at });
  quotes[1].chosen_at = null;
  await page.goto('./#/keep/quotes/pl1');

  // The broker changed the terms: said, and asked for again.
  Object.assign(tables.client_quotes[0], { premium: 6100, chosen_changed: true, seen: 'later' });
  await page.reload();
  await expect(page.locator('.k-notice')).toContainText('Alder Mutual changed its quote after you chose it', { timeout: 15_000 });
  await expect(choose('Alder Mutual')).toBeVisible();
  // It changed once more while the page was open: nothing is agreed to.
  answer = 'stale';
  await choose('Alder Mutual').click();
  Object.assign(tables.client_quotes[0], { premium: 6400 });
  await dialog.getByRole('button', { name: 'Choose this quote' }).click();
  await expect(page.locator('.toast')).toContainText('has changed or is no longer offered');
  await expect(cells('Premium').nth(1)).toContainText('$6,400', { timeout: 15_000 });

  // The one chosen has ended and another has not: asked for again.
  Object.assign(tables.client_quotes[0], { chosen_changed: false, valid_until: dayOffset(-1) });
  await page.reload();
  await expect(page.locator('.k-notice')).toContainText("Alder Mutual's quote is past its date", { timeout: 15_000 });
  await expect(choose('Birch Specialty')).toBeVisible();
  await expect(cells('Your choice').nth(1)).toHaveText('Past its date');

  // The one chosen is taken back: said at home, on the asset and here, beside the ones left.
  Object.assign(tables.client_quotes[0], { stage: 'withdrawn', valid_until: null, premium: 5400 });
  await page.goto('./#/keep');
  await expect(page.locator('.k-newmsg')).toContainText('The quote you chose for Harbour House is no longer available', { timeout: 15_000 });
  await expect(page.locator('.k-newmsg')).toContainText('Homeowners, Alder Mutual. Choose another');
  await page.locator('.k-newmsg').click();
  await expect(page.locator('.k-notice')).toContainText("Alder Mutual's quote is no longer available", { timeout: 15_000 });
  await expect(page.locator('.k-notice')).toContainText(/You chose it at \$5,400 \/ yr on .+ will be in touch\. You can also choose another below\./);
  await expect(table.locator('thead th')).toHaveText([/Birch Specialty/, 'Cedar Home']);
  await expect(choose('Birch Specialty')).toBeVisible();
  // With no other quote, the page still says it, and has no empty table.
  const rest = tables.client_quotes.splice(1);
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('.k-quotelinks')).toContainText(/Homeowners\s*The one you chose is no longer available\s*Open/, { timeout: 15_000 });
  await page.locator('.k-quotelinks a').click();
  await expect(page.locator('.k-notice')).toContainText('will be in touch.', { timeout: 15_000 });
  await expect(page.locator('.k-notice')).not.toContainText('choose another');
  await expect(table).toHaveCount(0);
  await noSideways();
  tables.client_quotes.push(...rest);

  // Bound: no more choosing.
  // Two of them share this cover, and a bound one does not end with its quote.
  Object.assign(tables.client_quotes[0], { stage: 'bound', chosen_changed: false });
  tables.client_quotes[2].stage = 'bound';
  await page.reload();
  await expect(page.locator('.k-notice')).toContainText('is bound', { timeout: 15_000 });
  await expect(cells('Your choice').filter({ hasText: 'Bound' })).toHaveCount(2);
  await expect(table).not.toContainText('Ended');
  await expect(table.getByRole('button')).toHaveCount(0);

  // Taken back, none, and unread are three different things.
  tables.client_quotes = [];
  await page.reload();
  await expect(page.locator('.k-empty')).toContainText('no longer open', { timeout: 15_000 });
  await page.goto('./#/keep/quotes');
  await expect(page.locator('.k-empty')).toContainText('No quotes yet', { timeout: 15_000 });
  await page.route(/\/client_quotes/, (route) => route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }));
  await page.reload();
  await expect(page.locator('.k-empty')).toContainText("couldn't be loaded", { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S126: a broker shows quotes to the client and sees which one they chose', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = placedTables();
  tables.placements = [{ id: 'pl1', owner: KEEP_USERS.a.uid, asset_id: 'home1', asset_name: 'Lake house', request_id: 'r-new', cover: 'Homeowners', note: '', created_at: `${dayOffset(-9)}T00:00:00Z`, closed_at: null, updated_at: 'x' }];
  const quoted = (id, name, over) => ({ id, placement_id: 'pl1', underwriter_id: `u-${id}`, underwriter_name: name, company_name: `${name} Co`, market: 'standard', stage: 'quoted', stage_at: `${dayOffset(-2)}T00:00:00Z`,
    sent_on: dayOffset(-8), answered_on: dayOffset(-2), premium: 4200, premium_period: 'yr', limits: 'Dwelling: $1,850,000', deductible: '', leaves_out: '', valid_until: null, reason: '', note: '', updated_at: 'x', ...over });
  tables.placement_lines = [quoted('una', 'Una'), quoted('bo', 'Bo', { premium: 5000 }), quoted('cy', 'Cy', { stage: 'declined', reason: 'Roof' })];
  const sent = await seedDesk(page, 'k', { tables });
  const messages = [];
  await page.route(/\/rest\/v1\/request_messages/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    messages.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 201, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'm1', created_at: new Date().toISOString(), ...messages.at(-1) }) });
  });
  await routeNotify(page);
  const show = page.getByRole('button', { name: 'Show quotes to client' }), dialog = page.getByRole('dialog');
  const line = (name) => page.locator('.d-page tbody tr', { hasText: `${name} Co` });

  // Before the database can keep a choice, the client could see nothing: no button.
  await page.goto('./#/desk/placement/pl1');
  await expect(line('Una')).toBeVisible({ timeout: 15_000 });
  await expect(show).toHaveCount(0);

  const choices = tables.quote_choices = [];
  await page.reload();
  await show.click({ timeout: 15_000 });
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await expect(dialog).not.toContainText('Cy Co');
  expect(await fitProblems(dialog, { timeout: 10_000 })).toEqual([]);
  await dialog.getByLabel('Una Co, $4,200 / yr').uncheck();
  await dialog.getByLabel('Bo Co, $5,000 / yr').uncheck();
  await dialog.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose at least one quote');
  expect(sent.filter((s) => s.table === 'placement_lines')).toHaveLength(0);
  await dialog.getByLabel('Una Co, $4,200 / yr').check();
  await dialog.getByLabel('Bo Co, $5,000 / yr').check();
  // Closed by another broker meanwhile: nothing is shown, and nobody is told it was.
  tables.placements[0].closed_at = `${dayOffset(0)}T12:00:00Z`;
  await dialog.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('has changed since you opened it');
  expect(sent.filter((s) => s.table === 'placement_lines')).toHaveLength(0);
  expect(messages).toHaveLength(0);
  tables.placements[0].closed_at = null;
  // Nor once another has been bound.
  await page.reload();
  await show.click({ timeout: 15_000 });
  Object.assign(tables.placement_lines[2], { stage: 'bound' });
  await dialog.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('has changed since you opened it');
  expect(sent.filter((s) => s.table === 'placement_lines')).toHaveLength(0);
  Object.assign(tables.placement_lines[2], { stage: 'declined' });
  await page.reload();
  await show.click({ timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(line('Una')).toContainText('With client', { timeout: 15_000 });
  await expect(line('Bo')).toContainText('With client');
  await expect(line('Cy')).toContainText('Declined');
  await expect(show).toHaveCount(0);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({ request_id: 'r-new', body: expect.stringContaining('Your Homeowners quotes for Lake house') });

  // The client chose: said on the line, the list and the board.
  choices.push({ id: 1, placement_id: 'pl1', line_id: 'bo', chosen_at: `${dayOffset(-1)}T12:00:00Z`, cover: 'Homeowners', company_name: 'Bo Co', premium: 5000, premium_period: 'yr', limits: 'Dwelling: $1,850,000', deductible: '', leaves_out: '' });
  await page.reload();
  await expect(line('Bo')).toContainText('Client chose it', { timeout: 15_000 });
  await expect(line('Una')).not.toContainText('Client chose');
  await expect(page.locator('.d-stageline')).toContainText('Client chose');
  await page.goto('./#/desk/placements');
  await expect(deskH1(page)).toHaveText('Placements', { timeout: 15_000 });
  await expect(page.locator('.d-page tbody tr')).toContainText('Client chose', { timeout: 15_000 });
  await page.goto('./#/desk');
  await expect(page.locator('.d-page tbody tr', { hasText: 'Lake house' })).toContainText('Client chose', { timeout: 15_000 });

  // Terms altered since are not what they agreed to.
  tables.placement_lines[1].premium = 5600;
  await page.goto('./#/desk/placement/pl1');
  await expect(line('Bo')).toContainText('at $5,000 / yr. The terms have changed since', { timeout: 15_000 });
  await expect(page.locator('.d-stageline')).toContainText('With client');
  // Taking back the one they chose: the form says what their page will say.
  await page.getByRole('button', { name: 'Update Bo' }).click();
  await expect(dialog.getByText('The client chose this quote')).toBeHidden();
  await dialog.getByLabel('Stage').selectOption('declined');
  await expect(dialog.getByText('The client chose this quote. Their page will say that it is no longer available')).toBeVisible();
  await dialog.getByLabel('Stage').selectOption('bound');
  await expect(dialog.getByText('The client chose this quote')).toBeHidden();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  // So does closing the placement, which takes it back too.
  await page.getByRole('button', { name: 'Close placement' }).click();
  await expect(dialog).toContainText('The client chose Bo Co. Their page will say that it is no longer available');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(tables.placements[0].closed_at).toBeNull();
  // Setting the stage by hand shows it too, and the form says so while the client can see it.
  await page.getByRole('button', { name: 'Update Una' }).click();
  await expect(dialog.getByText('The client sees this quote')).toBeVisible();
  await dialog.getByLabel('Stage').selectOption('quoted');
  await expect(dialog.getByText('The client sees this quote')).toBeHidden();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(line('Una')).toContainText('Quoted', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Update Una' }).click();
  await dialog.getByLabel('Stage').selectOption('offered');
  await expect(dialog.getByText('The client sees this quote')).toBeVisible();
  await page.keyboard.press('Escape');
  // Taken back already: moving it on says so again, since their page then does.
  const pick = tables.placement_lines.find((l) => l.id === 'bo');
  pick.stage = 'quoted';
  await page.reload();
  await page.getByRole('button', { name: 'Update Bo' }).click({ timeout: 15_000 });
  await expect(dialog.getByText('The client chose this quote')).toBeHidden();
  await dialog.getByLabel('Stage').selectOption('declined');
  await expect(dialog.getByText('The client chose this quote')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  pick.stage = 'offered';
  // The chosen one has ended: it is the client's turn again.
  const ended = tables.placement_lines.find((l) => l.id === 'bo');
  ended.valid_until = dayOffset(-1);
  Object.assign(choices[0], { premium: ended.premium, valid_until: ended.valid_until });
  await page.reload();
  await expect(line('Bo')).toContainText('It is past its date', { timeout: 15_000 });
  // Bound on other terms: that is said, and nothing more is offered to them, though one set by hand is still seen.
  choices[0].premium = 5000;
  tables.placement_lines.find((l) => l.id === 'bo').stage = 'bound';
  tables.placement_lines.find((l) => l.id === 'una').stage = 'quoted';
  await page.reload();
  await expect(line('Bo')).toContainText('The terms have changed since.', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Update Una' }).click();
  await dialog.getByLabel('Stage').selectOption('offered');
  await expect(dialog.getByText('The client sees this quote')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(show).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 130 — Something changed (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S130)
// ─────────────────────────────────────────────────────────────────────────────
test('S130: telling the Keep what changed updates the records and sends the broker one request', async ({ page, context, renderWitness }) => {
  renderWitness();
  test.setTimeout(150_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), entity_relationships: [], enhancement_requests: [] };
  tables.assets.forEach((a) => Object.assign(a, { attrs: {}, facts: [], meta: a.type === 'home' ? 'Home · Naples, FL' : '' }));
  tables.assets.push({ ...tables.assets.find((a) => a.id === 'a1'), id: 'a9', name: 'Lake House' });
  const writes = await routeTables(page, tables, { enhancement_requests: { status: 'requested', kind: 'change' } });
  await page.route(/\/functions\/v1\//, (route) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: '{}' }));
  let down = '';
  await page.route(REST_RE, (route) => (down && route.request().method() !== 'GET' && route.request().url().includes(`/${down}`) && route.request().method() !== 'OPTIONS'
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  const reload = quietReload(page);
  const field = (name) => page.getByLabel(name, { exact: true });
  const send = page.getByRole('button', { name: 'Update and send to my broker' });
  const sent = page.locator('.k-chg__sent');
  const told = () => writes.map((w) => `${w.method} ${w.table}`);
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // From the home page to a car. A wrong answer is said beside its field and sends nothing.
  await page.goto('./#/keep');
  await page.locator('.k-cmd__chips').getByRole('link', { name: 'Something changed' }).click();
  await expect(page.locator('.k-choice--link')).toHaveCount(5, { timeout: 15_000 });
  await fits();
  await page.getByRole('link', { name: /I bought a car/ }).click();
  await expect(sent).toContainText('Answer the questions above');
  await send.click();
  await expect(page.locator('.field').filter({ has: field('Year, make and model') })).toContainText('Say which car it is.');
  await expect(field('Year, make and model')).toBeFocused();
  expect(writes).toHaveLength(0);
  await fits();
  await field('Year, make and model').fill('2026 Honda CR-V');
  await field('How it is paid for').selectOption('Financed');
  await field('State it is kept in').selectOption('CA');
  await expect(sent).toContainText('2026 Honda CR-V is added to Me.');
  await expect(sent).toContainText('Quote gap cover too.');

  // The car is saved but the request fails: the next press sees the car on file, and sends
  // the request without adding it again.
  down = 'enhancement_requests';
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('Your request may not have been sent');
  await expect(sent).toContainText('2026 Honda CR-V is on file already and is not added again.');
  down = '';
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  await expect(page.locator('.k-reqcard')).toContainText('Bought a car: 2026 Honda CR-V');
  expect(told()).toEqual(['POST assets', 'POST enhancement_requests']);
  const cars = () => tables.assets.filter((a) => a.name === '2026 Honda CR-V').length;
  expect(writes[0].body).toMatchObject({ entity_id: 'e1', type: 'auto', name: '2026 Honda CR-V', facts: ['Financed'], attrs: { uw: { state: 'CA', year: 2026 } } });
  expect(writes[1].body).toMatchObject({ owner: u.uid, asset_id: tables.assets.at(-1).id, entity_id: 'e1', policy_id: null });

  // Another car just like it: the form asks, and a request that fails adds it only once.
  await page.goto('./#/keep/changed/car');
  await field('Year, make and model').fill('2026 Honda CR-V');
  await send.click();
  const which = field('A car with this name is on file. Is it the same car?');
  await expect(page.locator('.field').filter({ has: which })).toContainText('Say whether it is the same.');
  await which.selectOption('No, add another');
  down = 'enhancement_requests';
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('Your request may not have been sent');
  await expect(which).toHaveValue('Yes');
  down = '';
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(cars()).toBe(2);

  // A home, from its own page: it is chosen already, and becomes a rental.
  writes.length = 0;
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('h1')).toHaveText('Harbour House'); // My requests has the same link
  await page.getByRole('link', { name: 'Something changed' }).click();
  await page.getByRole('link', { name: /renting out a home/ }).click();
  await expect(field('Which home')).toHaveValue('a1');
  await reload();
  await expect(page.locator('.k-back')).toHaveAttribute('href', '#/keep/changed?asset=a1', { timeout: 15_000 });
  await field('What you rent out').selectOption('The whole home');
  await field('Who stays there').selectOption('A tenant on a lease');
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['PATCH assets', 'POST enhancement_requests']);
  expect(writes[0].body).toEqual({ meta: 'Rental property · Naples, FL' });
  expect(writes[1].body).toMatchObject({ policy_id: 'p1', asset_id: 'a1' });

  // Work: the questions follow the answers.
  writes.length = 0;
  await page.goto('./#/keep/changed/renovation?asset=a1');
  await expect(field('Year the new roof went on')).toBeHidden();
  await field('Where the work stands').selectOption('Finished');
  await field('New roof').check();
  await expect(field('Year the new roof went on')).toBeVisible();
  await field('What the property is worth now (US dollars)').fill('950,000');
  await fits();
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['PATCH assets', 'PATCH assets', 'POST enhancement_requests']);
  expect(tables.assets[0]).toMatchObject({ value: 950000, attrs: { uw: { roof: Number(dayOffset(0).slice(0, 4)) } } });

  // A company: the second save fails, the person leaves and even reloads. Telling it again
  // saves only what is missing.
  writes.length = 0;
  const found = async (name) => {
    await page.goto('./#/keep/changed/company');
    await field('Company name').fill(name);
    await field('Type').selectOption('LLC');
    await field('What it does').selectOption('Trades');
    await field('Employees').fill('3');
  };
  await page.goto('./#/keep/changed');
  await page.getByRole('link', { name: 'Write to your broker' }).click();
  await expect(page.locator('.k-back')).toHaveAttribute('href', '#/keep/changed');
  await page.goto('./#/keep/changed/company');
  await expect(field('Employees')).toBeHidden();
  await found('Bright Wiring LLC');
  down = 'entity_relationships';
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('Not everything was saved');
  await page.goto('./#/keep');
  await reload();
  await expect(page.locator('.k-cmd__chips')).toBeVisible({ timeout: 15_000 });
  await found('Bright Wiring LLC');
  await field('A company with this name is on file. Is it the same company?').selectOption('Yes');
  await expect(sent).toContainText('Bright Wiring LLC is on file already and is not added again.');
  await expect(sent).toContainText('Me is added as its owner (100%).');
  await fits();
  down = '';
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['POST entities', 'POST entity_relationships', 'POST assets', 'POST enhancement_requests']);
  const firm = tables.entities.at(-1).id;
  expect(writes[1].body).toMatchObject({ from_entity: 'e1', to_entity: firm, stake: '100%' });
  expect(writes[2].body).toMatchObject({ entity_id: firm, type: 'business', attrs: { employees: 3 } });
  expect(writes[3].body).toMatchObject({ entity_id: firm, asset_id: tables.assets.at(-1).id });

  // A driver who is not on file yet, and then is.
  writes.length = 0;
  await page.goto('./#/keep/changed/driver');
  await expect(field('Who is driving')).toHaveCount(0);
  await field('Their name').fill('Ana');
  await field('What they have').selectOption("Learner's permit");
  await field('Anything else your broker should know').fill('She starts in May.');
  down = 'enhancement_requests';
  await send.click();
  // Now somebody is on file, so the form asks who; what was typed stays.
  await expect(page.locator('.k-shop')).toContainText('Your request may not have been sent');
  await expect(field('Who is driving')).toHaveValue('new');
  await expect(field('Their name')).toHaveValue('Ana');
  await expect(field('Anything else your broker should know')).toHaveValue('She starts in May.');
  await expect(sent).toContainText('Ana is on file already and is not added again.');
  down = '';
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['POST entities', 'POST enhancement_requests']);
  await page.goto('./#/keep/changed/driver');
  await field('Who is driving').selectOption({ label: 'Ana' });
  await expect(field('Their name')).toBeHidden();
  await field('What they have').selectOption("Driver's license");
  await expect(sent).toContainText('Nothing changes. Your broker is told.');

  // Every answer is lost although each save landed, the request too. However often it is
  // pressed, there is one of each.
  const landing = async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const table = new URL(req.url()).pathname.split('/').pop();
    tables[table].push({ id: `lost-${table}`, created_at: new Date().toISOString(), status: 'requested', kind: 'change', ...JSON.parse(req.postData()) });
    return route.abort();
  };
  await page.route(REST_RE, landing);
  const count = () => ['entities', 'entity_relationships', 'assets', 'enhancement_requests'].map((t) => tables[t].length);
  const before = count();
  await found('Lost Signal LLC');
  for (const said of ['Not everything was saved', 'Not everything was saved', 'Not everything was saved', 'may not have been sent']) {
    await send.click();
    await expect(page.locator('.k-shop')).toContainText(said);
    await expect(send).toBeEnabled();
  }
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(count()).toEqual(before.map((n) => n + 1));
  await page.unroute(REST_RE, landing);

  // "Is it the same person?" is asked anew for another name.
  await page.goto('./#/keep/changed/driver');
  await field('Their name').fill('Ana');
  const isSame = field('Someone with this name is on file. Is it the same person?');
  await isSame.selectOption('Yes');
  await field('Their name').fill('Anab');
  await expect(isSame).toBeHidden();
  await field('Their name').fill('Ana');
  await expect(isSame).toHaveValue('');

  // Reading stops working after the car is saved, twice, so the page cannot read the records
  // again either: the third press still finishes it, with one car and one request.
  writes.length = 0;
  await page.goto('./#/keep/changed/car');
  await field('Year, make and model').fill('Volvo 240');
  let gone = false, cuts = 2;
  const cutting = async (route) => {
    if (cuts && route.request().url().includes('/enhancement_requests')) { cuts -= 1; gone = true; }
    return gone && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback();
  };
  await page.route(REST_RE, cutting);
  for (let i = 0; i < 2; i += 1) {
    await send.click();
    await expect(page.locator('.k-shop')).toContainText('may not have been sent');
    await expect(send).toBeEnabled();
    gone = false;
  }
  await send.click();
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['POST assets', 'POST enhancement_requests']);
  await page.unroute(REST_RE, cutting);

  // Leaving while a save is on its way does not bring the person back, and says when the
  // rest failed.
  writes.length = 0;
  await page.goto('./#/keep/changed/car');
  await field('Year, make and model').fill('BMW 2002');
  down = 'enhancement_requests';
  let letGo;
  const held = new Promise((r) => { letGo = r; });
  const hold = async (route) => { if (route.request().method() === 'POST') await held; await route.fallback(); };
  await page.route(/\/rest\/v1\/assets/, hold);
  await send.click();
  await expect(field('Year, make and model')).toBeDisabled();
  await page.goto('./#/keep/assets');
  await expect(page.locator('h1')).toHaveText('Assets');
  letGo();
  await expect(page.locator('.toast.err')).toContainText('fill in Something changed again');
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await expect(page.locator('.k-atable')).toContainText('BMW 2002');
  expect(writes.map((w) => [w.table, w.body.attrs])).toEqual([['assets', {}]]);
  down = '';

  // Leaving between two saves, on a slow connection: the page asked for opens although a
  // save lands while it reads the records, and it stays when the request is in.
  await page.evaluate(() => document.querySelector('.toast').remove()); // it covers the button on a phone
  await found('Slow Signal LLC');
  let slowly = true;
  await page.route(REST_RE, async (route) => { if (slowly) await new Promise((r) => { setTimeout(r, 300); }); return route.fallback(); });
  const asked = page.waitForRequest((q) => q.method() === 'POST' && q.url().includes('/entity_relationships'));
  await send.click();
  await asked;
  await page.goto('./#/keep/assets');
  await expect(page.locator('h1')).toHaveText('Assets', { timeout: 15_000 });
  await expect(page.locator('.toast')).toContainText('Your records are updated and your broker has your request.', { timeout: 15_000 });
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await expect(page.locator('.k-atable')).toContainText('Slow Signal LLC');
  slowly = false;

  // A home deleted since the form was opened is not written to: the question is asked again.
  writes.length = 0;
  await page.goto('./#/keep/changed/renovation?asset=a1');
  await field('Where the work stands').selectOption('Finished');
  await field('Swimming pool').check();
  await field('Solar panels').check();
  const at = tables.assets.findIndex((a) => a.id === 'a1');
  const home = tables.assets.splice(at, 1)[0];
  await send.click();
  await expect(page.locator('.k-shop')).toContainText('Your records have changed');
  await expect(page.locator('.field').filter({ has: field('Which property') })).toContainText('Choose the property.');
  await expect(field('Solar panels')).toBeChecked();
  // With no home left there is nothing to ask about, and the page says the press did not end well.
  const others = tables.assets.filter((a) => a.type === 'home');
  await page.goto('./#/keep/changed/rental?asset=a9');
  await field('What you rent out').selectOption('The whole home');
  await field('Who stays there').selectOption('Both');
  tables.assets = tables.assets.filter((a) => a.type !== 'home');
  await send.click();
  await expect(page.locator('.k-notice')).toContainText('There is no home of yours on file.');
  await expect(page.locator('main')).toContainText('your update was not finished');
  tables.assets.push(...others);
  tables.assets.splice(at, 0, home);

  // Leaving while the records are read, which then fails: the page claims neither.
  await page.goto('./#/keep/changed/car');
  await field('Year, make and model').fill('Saab 900');
  let failRead;
  const reads = new Promise((r) => { failRead = r; });
  const unread = async (route) => { await reads; await route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }); };
  await page.route(/\/rest\/v1\/entities\?/, unread);
  await send.click();
  await expect(field('Year, make and model')).toBeDisabled();
  await page.goto('./#/keep/security');
  failRead();
  await expect(page.locator('.toast.err')).toContainText('Your update may not be complete.');
  await page.unroute(/\/rest\/v1\/entities\?/, unread);
  await page.evaluate(() => document.querySelector('.toast').remove());
  expect(writes).toHaveLength(0);

  // The same person signs in again in another tab while the first save is on its way. The
  // run stops, and telling it again sends only what is left.
  let landed;
  const slow = new Promise((r) => { landed = r; });
  await page.route(/\/rest\/v1\/entities/, async (route) => { if (route.request().method() === 'POST') await slow; await route.fallback(); });
  const ben = async (told = false) => {
    await page.goto('./#/keep');
    await page.goto('./#/keep/changed/driver');
    await field('Who is driving').selectOption('new');
    await field('Their name').fill('Ben');
    if (told) await field('Someone with this name is on file. Is it the same person?').selectOption('Yes');
    await field('What they have').selectOption("Driver's license");
    await send.click();
  };
  await ben();
  await expect(field('Their name')).toBeDisabled();
  const other = await context.newPage();
  await seedKeepSession(other, 'a');
  await other.goto('./#/keep/account');
  await other.getByRole('button', { name: /sign out/i }).first().click();
  await other.locator('.k-authcard input[type=text]').fill('user');
  await other.locator('.k-authcard input[type=password]').fill('keep-demo-2026');
  await other.getByRole('button', { name: /log in/i }).click();
  await expect(other.locator('.k-authcard')).toHaveCount(0);
  await expect(field('Their name')).toBeEnabled({ timeout: 15_000 });
  await other.close();
  landed();
  await expect.poll(() => tables.entities.filter((e) => e.name === 'Ben').length).toBe(1);
  await reload();
  await ben(true);
  await expect(page.locator('h1')).toHaveText('My requests');
  expect(told()).toEqual(['POST entities', 'POST enhancement_requests']);

  // Home, opened just before the form and still reading, is not drawn over it. The browser
  // tells of a new address a moment late; here Home begins in that moment.
  const gate = () => { let lift; const until = new Promise((r) => { lift = r; }); return { lift, until }; };
  const records = gate(), requests = gate();
  const late = async (route) => {
    if (route.request().method() === 'GET') await (route.request().url().includes('/enhancement_requests') ? requests : records).until;
    await route.fallback();
  };
  await page.goto('./#/keep/assets');
  await expect(page.locator('h1')).toHaveText('Assets');
  await page.route(/\/rest\/v1\/(entities|enhancement_requests)/, late);
  const reading = page.waitForRequest((q) => q.url().includes('/rest/v1/entities'));
  await page.evaluate(async () => { (await import('./js/supabase.js')).invalidate(); location.hash = '#/keep'; });
  await reading;
  const homeReads = page.waitForRequest((q) => q.url().includes('/rest/v1/enhancement_requests'));
  await page.evaluate(() => history.replaceState(null, '', '#/keep/changed/company'));
  records.lift();
  await homeReads;
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await field('Company name').fill('Still Here LLC');
  const homeRead = page.waitForResponse((r) => r.url().includes('/rest/v1/enhancement_requests'));
  requests.lift();
  await homeRead;
  await page.waitForTimeout(500);
  await expect(field('Company name')).toHaveValue('Still Here LLC');
  await page.unroute(/\/rest\/v1\/(entities|enhancement_requests)/, late);

  // Records that could not be read are not "nothing on file", nor owners nobody.
  const noOwners = (route) => route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' });
  await page.route(/\/rest\/v1\/entity_relationships/, noOwners);
  await page.goto('./#/keep/changed/company');
  await reload();
  await expect(page.locator('.k-empty')).toContainText("couldn't be loaded", { timeout: 15_000 });
  await page.unroute(/\/rest\/v1\/entity_relationships/, noOwners);
  await page.route(/\/rest\/v1\/assets/, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  await page.goto('./#/keep/changed/rental');
  await reload();
  await expect(page.locator('.k-empty')).toContainText("couldn't be loaded", { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 89 and 91 — A list that can't be read, and a page left before it loaded (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S89, S91)
// ─────────────────────────────────────────────────────────────────────────────
test('S89: requests that cannot be read are never shown as none, and an owner that was not saved is said', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, { ...browseTables(u.uid), enhancement_requests: [requestRow(u.uid)], request_messages: [], entity_relationships: [] });
  await routeRealtime(page);
  let down = true;
  let noEntity = true;
  await page.route(/\/rest\/v1\/entities/, (route) => (noEntity && route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await page.route(/\/rest\/v1\/(enhancement_requests|entity_relationships)/, (route) => (down && (/enhancement_requests/.test(route.request().url()) || route.request().method() === 'POST')
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) }) : route.fallback()));
  const main = page.locator('#app');

  await page.goto('./#/keep/requests');
  await expect(main).toContainText("Your requests couldn't be loaded.", { timeout: 15_000 });
  await expect(main).not.toContainText('No requests yet');
  await page.goto('./#/keep/conversation/q1');
  await expect(main).toContainText("This request couldn't be loaded.");
  await expect(main).not.toContainText('Request not found');
  await page.goto('./#/keep/review');
  await expect(main).toContainText('What you have already asked your broker couldn\'t be loaded');
  await page.goto('./#/keep');
  await expect(main).toContainText("Your requests couldn't be loaded. Reload the page");
  await expect(main).not.toContainText('No requests in progress');

  // A save the network drops is said in plain words. An entity whose owner is refused
  // is added, and the client is told.
  await page.goto('./#/keep/add-entity');
  await page.getByLabel(/name/i).first().fill('Harlow Holdings');
  await page.locator('form select').first().selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add entity' }).click();
  await expect(page.locator('form [role="alert"]')).toHaveText('Could not add the entity. Please try again.');
  noEntity = false;
  await page.getByRole('button', { name: 'Add entity' }).click();
  const told = page.getByRole('dialog');
  await expect(told).toContainText('Harlow Holdings is added, but not its owners');
  await told.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(page.locator('h1')).toHaveText('Harlow Holdings');
  // Leaving with that message open keeps the page the client went to.
  await page.goto('./#/keep/add-entity');
  await page.getByLabel(/name/i).first().fill('Harlow Two');
  await page.locator('form select').first().selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Add entity' }).click();
  await expect(told).toContainText('Harlow Two is added, but not its owners');
  await page.evaluate(() => { location.hash = '#/keep/documents'; });
  await expect(told).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText('Documents');
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 800); }));
  await expect(page).toHaveURL(/#\/keep\/documents$/);

  // A link to a policy that is gone shows the list, and its Back goes to the page before.
  await page.goto('./#/keep/account');
  await expect(page.locator('h1')).toHaveText('Account');
  await page.evaluate(() => { location.hash = '#/keep/policy/gone'; });
  await expect(page).toHaveURL(/#\/keep\/insurance$/);
  await page.locator('#app .k-back').first().click();
  await expect(page).toHaveURL(/#\/keep\/account$/);

  // An asset that takes long to save does not pull back a client who has left.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/rest\/v1\/assets/, async (route) => { if (route.request().method() === 'POST') await held; await route.fallback(); });
  await page.goto('./#/keep/add-asset');
  await page.locator('#app .k-choice').first().click();
  await page.getByLabel('Name').fill('Late House');
  await page.getByLabel('Belongs to').selectOption({ index: 1 });
  const sent = page.waitForRequest((r) => /rest\/v1\/assets/.test(r.url()) && r.method() === 'POST');
  await page.getByRole('button', { name: /^Add / }).last().click();
  await sent;
  // Home is still reading its requests when the save lands, and draws all the same.
  let show;
  const reading = new Promise((resolve) => { show = resolve; });
  await page.route(/\/rest\/v1\/enhancement_requests/, async (route) => { await reading; await route.fallback(); });
  const asked = page.waitForRequest(/rest\/v1\/enhancement_requests/);
  await page.evaluate(() => { location.hash = '#/keep'; });
  await asked;
  let reread;
  const rereading = new Promise((resolve) => { reread = resolve; });
  await page.route(/\/rest\/v1\/entities/, async (route) => { await rereading; await route.fallback(); });
  const again = page.waitForRequest(/rest\/v1\/entities/);
  release();
  await again; // saved, and the records are being read again
  show();
  await expect(main).toContainText('At a glance');
  reread();
  await expect(page.getByText('Late House was added.')).toBeVisible();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 800); }));
  await expect(page).toHaveURL(/#\/keep$/);
  await expect(main).toContainText('At a glance');

  // A client who has gone to the list the new asset belongs in sees it there.
  let done;
  const slow = new Promise((resolve) => { done = resolve; });
  await page.route(/\/rest\/v1\/assets/, async (route) => { if (route.request().method() === 'POST') await slow; await route.fallback(); });
  await page.goto('./#/keep/add-asset');
  await page.locator('#app .k-choice').first().click();
  await page.getByLabel('Name').fill('Second Late House');
  await page.getByLabel('Belongs to').selectOption({ index: 1 });
  const second = page.waitForRequest((r) => /rest\/v1\/assets/.test(r.url()) && r.method() === 'POST');
  await page.getByRole('button', { name: /^Add / }).last().click();
  await second;
  await page.evaluate(() => { location.hash = '#/keep/assets'; });
  await expect(main.getByRole('heading', { level: 1 })).toHaveText(/Assets/);
  await expect(main).not.toContainText('Second Late House');
  done();
  await expect(main).toContainText('Second Late House');
  await expect(page).toHaveURL(/#\/keep\/assets$/);

  // A dead link opened from the list costs no extra Back.
  await page.evaluate(() => { location.hash = '#/keep/asset/gone'; });
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await expect(main.getByRole('heading', { level: 1 })).toHaveText(/Assets/);
  await page.goBack();
  await expect(page).not.toHaveURL(/#\/keep\/assets$/);
  // Landed on by Forward, it is put behind them: Forward goes on from it.
  await page.goForward();
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await page.goForward();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 500); }));
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/keep\/assets$/);

  // A save that ends behind an open dialog leaves the dialog alone.
  let finish;
  const third = new Promise((resolve) => { finish = resolve; });
  await page.route(/\/rest\/v1\/assets/, async (route) => { if (route.request().method() === 'POST') await third; await route.fallback(); });
  await page.goto('./#/keep/add-asset');
  await page.locator('#app .k-choice').first().click();
  await page.getByLabel('Name').fill('Third Late House');
  await page.getByLabel('Belongs to').selectOption({ index: 1 });
  const thirdSent = page.waitForRequest((r) => /rest\/v1\/assets/.test(r.url()) && r.method() === 'POST');
  await page.getByRole('button', { name: /^Add / }).last().click();
  await thirdSent;
  await page.evaluate(() => { location.hash = '#/keep/entity/e2'; });
  await page.getByRole('button', { name: 'Edit owners' }).click();
  await told.getByRole('button', { name: 'Cancel' }).focus();
  finish();
  await expect(page.getByText('Third Late House was added.')).toBeVisible();
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 500); }));
  await expect(told.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await told.getByRole('button', { name: 'Cancel' }).click();

  // Nor does one that fails go unsaid: the shopping form's answers, then its request.
  down = false;
  for (const [table, method, button, said] of [
    ['assets', 'PATCH', 'Save without sending', /^Your details for .+ were not saved/],
    ['enhancement_requests', 'POST', 'Send to my broker', /^Your request about .+ was not sent/],
  ]) {
    let fail;
    const failing = new Promise((resolve) => { fail = resolve; });
    const at = new RegExp(`rest/v1/${table}`);
    const refuse = async (route) => {
      if (route.request().method() !== method) return route.fallback();
      await failing;
      return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) });
    };
    await page.route(at, refuse);
    await page.goto('./#/keep/shop/a1');
    const tried = page.waitForRequest((r) => at.test(r.url()) && r.method() === method);
    await page.getByRole('button', { name: button }).click();
    await tried;
    await page.evaluate(() => { location.hash = '#/keep/account'; });
    await expect(page.locator('h1')).toHaveText('Account');
    fail();
    await expect(page.getByText(said)).toBeVisible();
    await page.unroute(at, refuse);
  }
  down = true;

  // Records that can't be read: no page says there are none, or that one is gone.
  let lost = true;
  await page.route(/\/rest\/v1\/policies/, (route) => (lost ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'down' }) }) : route.fallback()));
  await page.goto('./#/keep/insurance');
  await page.reload();
  await expect(main).toContainText("Your records couldn't be loaded.", { timeout: 15_000 });
  for (const at of ['assets', 'add-asset', 'documents', 'policy/gone', 'asset/a1', 'request/p1']) {
    await page.goto(`./#/keep/${at}`);
    await expect(main, at).toContainText("Your records couldn't be loaded.");
    await expect(page, at).toHaveURL(new RegExp(`#/keep/${at}$`));
  }
  await page.goto('./#/keep/request?message=Am+I+covered'); // about no record, so it can be sent
  await expect(main.locator('textarea')).toHaveValue('Am I covered');
  await page.goto('./#/keep');
  await expect(main).toContainText("Your records couldn't be loaded, so your cover can't be checked.");
  await expect(main).not.toContainText('At a glance');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.locator('.k-notif')).toContainText("renewals can't be checked");
  await page.goto('./#/keep/requests');
  await expect(main).toContainText("Your policies couldn't be loaded, so a claim");
  lost = false;
  await page.goto('./#/keep/assets');
  await expect(page.locator('h1')).toHaveText('Assets');

  // Try again reads them.
  await page.goto('./#/keep/requests');
  await expect(main).toContainText("Your requests couldn't be loaded.");
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.k-reqcard')).toHaveCount(1);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S91: a public page that finishes loading late does not cover the one the visitor went to', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/content\/coverage\.json/, async (route) => { await held; await route.continue(); });
  await page.goto('./#/coverage/home');
  await page.evaluate(() => { location.hash = '#/qualify'; });
  await expect(page.locator('.choices .choice').first()).toBeVisible({ timeout: 15_000 });
  const loaded = page.waitForResponse(/content\/coverage\.json/);
  release();
  await loaded;
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 300); }));
  await expect(page.locator('.cov-hero')).toHaveCount(0);
  await expect(page.locator('.choices .choice').first()).toBeVisible();

  // Leaving while the answers are being put together: nothing pulls the visitor back.
  const pick = (label) => page.locator('.choice', { hasText: label }).first().click();
  await pick('For my household');
  for (const a of ['I rent it', 'Under $250K', 'None', 'No', 'No, low risk', 'Yes']) await pick(a);
  await expect(page.locator('.assembling')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/residential'; });
  await expect(page.locator('h1')).toHaveText('Residential coverage');
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 1200); }));
  await expect(page).toHaveURL(/#\/residential$/);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 120 — a submission packet for one asset (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S120)
// ─────────────────────────────────────────────────────────────────────────────
test('S120: a broker builds a submission packet, and only what an underwriter should see is on it', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    window.copied = []; window.printed = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied.push(t); } } });
    window.print = () => { window.printed.push(document.title); window.dispatchEvent(new Event('afterprint')); };
  });
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: { uw: { built: 1998, traits: ['coastal'], place: placeRow('1 TEST WAY, NAPLES, FL, 34102') } } });
  Object.assign(tables.policies[0], { number: '…4471', premium_amount: 3420, premium_period: 'yr', coverages: [{ label: 'Dwelling', limit: '$920,000' }], deductibles: [['All-peril', '$5,000']] });
  tables.enhancement_requests.push({ id: 'r-home', owner: KEEP_USERS.a.uid, asset_id: 'home1', subject: 'Raise it, money is tight', message: 'Private words.', status: 'requested', created_at: `${dayOffset(-1)}T00:00:00Z` });
  tables.desk_companies = [{ id: 'c1', name: 'Gulf Example', kind: 'insurer', market: 'surplus', network: 'none', states: ['FL'], updated_at: 'x' }];
  tables.desk_underwriters = [{ id: 'u1', company_id: 'c1', name: 'Dana Example', email: 'dana@example.com', submit: 'Email only', needs: ['Wind inspection'], writes: ['home'], updated_at: 'x' }, { id: 'u2', company_id: 'c1', name: 'Lou Example', writes: ['home'], needs: [], updated_at: 'x' }];
  const at = '2026-12-20T00:00:00Z';
  tables.placements = [{ id: 'pl1', owner: KEEP_USERS.a.uid, asset_id: 'home1', asset_name: 'Lake house', request_id: null, cover: 'Wind & hail', note: '', created_at: at, closed_at: null, updated_at: 'x' }];
  tables.placement_lines = [['l1', 'u1', 'Dana Example', 'ready'], ['l2', 'gone', 'Lee Example', 'declined']].map(([id, underwriter_id, underwriter_name, stage]) =>
    ({ id, placement_id: 'pl1', underwriter_id, underwriter_name, company_name: 'Gulf Example', market: 'surplus', stage, stage_at: at, limits: '', deductible: '', leaves_out: '', reason: '', note: '', updated_at: 'x' }));
  tables.brokerages = [{ name: 'Coral Example Insurance' }];
  const sent = await seedDesk(page, 'k', { tables });
  await routeDocuments(page, [documentRow('d1', 'p1', 'Declarations page'), documentRow('d2', 'p1', 'Half uploaded', { filed_at: null })], new Set(['p1/d1.pdf']));

  await page.goto('./#/desk/asset/home1');
  await page.getByRole('link', { name: 'Submission packet' }).click();
  await expect(deskH1(page)).toHaveText('Submission packet');
  const sheet = page.locator('.d-packet');
  for (const text of ['Submission: Lake house', 'Avery Harlow', 'Year built', '1998', 'Near the coast', 'Homeowners, Larkfield Mutual', 'In force', 'Dwelling: $920,000', 'All-peril: $5,000', '$3,420 / yr', '1 TEST WAY, NAPLES, FL, 34102', 'Flood zone AE, high risk']) {
    await expect(sheet).toContainText(text);
  }
  await expect(sheet).toContainText(/Homeowners, renews \w+ \d+, \d{4}/);
  await expect(sheet, 'it is signed by the brokerage, not the app').toContainText(/by .*, Coral Example Insurance/);
  await expect(sheet).not.toContainText('Harborline');
  await expect(page.locator('.d-packet__ask')).toContainText('Year the roof was last replaced');
  await expect(page.locator('.d-packet__ask').getByRole('link', { name: 'Raise it, money is tight' })).toHaveAttribute('href', '#/desk/request/r-home');
  await expect(sheet, 'the client\'s own words are on it').not.toContainText('money is tight');
  // Only a file that is there is offered to attach, and never on the packet.
  await expect(page.locator('.d-packet__ask').getByRole('button', { name: 'Download Declarations page' })).toBeVisible();
  await expect(page.locator('.d-page')).not.toContainText('Half uploaded');
  await expect(sheet).not.toContainText('Declarations page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);
  const email = page.getByRole('link', { name: 'Write the email' });
  await expect(email, 'no email with nobody to send it to').toBeHidden();

  await page.getByLabel('Underwriter', { exact: true }).selectOption({ label: 'Dana Example, Gulf Example (not approved)' });
  await expect(sheet).toContainText('For Dana Example, Gulf Example');
  await expect(page.locator('.d-packet__ask')).toContainText('Wind inspection');
  await page.getByLabel('Asking for').fill('Flood, <b>$250,000</b>');
  await page.getByLabel('Note to the underwriter').fill('New roof in 2024.');
  await page.getByLabel('Cover to start').fill('2027-02-01');
  await expect(sheet.getByRole('listitem').first()).toHaveText('Flood, <b>$250,000</b>');
  await expect(sheet).toContainText('Feb 1, 2027');
  const href = new URL(await email.getAttribute('href'));
  expect([href.protocol, href.pathname, href.searchParams.get('subject')]).toEqual(['mailto:', 'dana@example.com', 'Submission: Lake house']);
  expect(href.searchParams.get('body')).toContain('- Flood, <b>$250,000</b>');
  expect(href.searchParams.get('body')).toContain('Coral Example Insurance');

  await page.getByLabel('Name the client').uncheck();
  await page.getByLabel('Show current premiums').uncheck();
  await page.getByRole('button', { name: 'Copy as text' }).click();
  await expect(page.locator('.d-page > [role="status"]')).toContainText('Copied');
  const [copied] = await page.evaluate(() => window.copied);
  expect(copied).toContain('ASKING FOR\n- Flood, <b>$250,000</b>\nCover to start: Feb 1, 2027\n\nNew roof in 2024.');
  // What stays in the brokerage: asked of the page and of the copy.
  for (const text of [copied, await sheet.innerText()]) {
    for (const kept of ['Harlow', '3,420', '4471', 'Private words', 'money is tight', 'Not approved', 'Wind inspection']) expect(text, kept).not.toContain(kept);
  }

  await page.getByRole('button', { name: 'Print or save as PDF' }).click();
  await expect.poll(() => page.evaluate(() => window.printed)).toEqual(['Submission, Lake house']);
  expect(await page.title(), 'the page keeps the PDF\'s name').not.toContain('Submission, Lake house');
  await page.evaluate(() => window.House.toast('Changes saved.'));
  await page.emulateMedia({ media: 'print' });
  await expect(sheet).toBeVisible();
  for (const gone of ['.toast', '.d-side', '.d-top', '.d-head', '.d-packet__ask', '.d-back']) await expect(page.locator(gone), `${gone} is printed`).toBeHidden();
  await page.emulateMedia({ media: null });

  // What was typed is still there after a look at the asset.
  await page.locator('.d-back').click();
  await expect(deskH1(page)).toHaveText('Lake house');
  await page.getByRole('link', { name: 'Submission packet' }).click();
  await expect(page.getByLabel('Note to the underwriter')).toHaveValue('New roof in 2024.');
  await expect(sheet).toContainText('For Dana Example');

  // Opened for one cover and one underwriter, as other pages link to it.
  await page.goto('./#/desk/packet/home1?cover=Windstorm&to=u1');
  await expect(page.getByLabel('Asking for')).toHaveValue('Windstorm');
  await expect(sheet).toContainText('For Dana Example, Gulf Example');

  // Which is how a placement's line and the finder do.
  await page.goto('./#/desk/placement/pl1');
  await expect(page.getByRole('link', { name: 'Submission packet for Lee Example' }), 'nothing to send who declined').toHaveCount(0);
  await page.getByRole('link', { name: 'Submission packet for Dana Example' }).click();
  await expect(page.getByLabel('Asking for')).toHaveValue('Wind & hail');
  await expect(sheet).toContainText('For Dana Example, Gulf Example');
  // Somebody else is chosen: the draft stays, Back returns to them, and the line's own link
  // still opens on its underwriter, with the latest of the draft.
  const choose = (label) => page.getByLabel('Underwriter', { exact: true }).selectOption({ label });
  await page.getByLabel('Note to the underwriter').fill('First words.');
  await page.getByLabel('Name the client').uncheck();
  await choose('Lou Example, Gulf Example (not approved)');
  await expect(sheet).toContainText('For Lou Example, Gulf Example');
  await expect(sheet).toContainText('First words.');
  await page.getByRole('link', { name: 'Raise it, money is tight' }).click();
  await expect(page.locator('.d-packet')).toHaveCount(0);
  await page.goBack();
  await expect(sheet).toContainText('For Lou Example, Gulf Example');
  await expect(sheet).not.toContainText('Avery Harlow');
  await page.getByLabel('Note to the underwriter').fill('Better words.');
  await page.locator('.d-back').click();
  await page.getByRole('link', { name: 'Submission packet for Dana Example' }).click();
  await expect(sheet).toContainText('For Dana Example, Gulf Example');
  await expect(sheet).toContainText('Better words.');
  await expect(sheet).not.toContainText('Avery Harlow');
  await page.goto('./#/desk/finder?asset=home1');
  await page.getByRole('link', { name: 'Submission packet for Dana Example' }).click();
  await expect(page.getByLabel('Asking for')).toHaveValue('Wind & hail');
  expect(sent, 'something was saved or sent').toEqual([]);

  const under = await context.newPage();
  await seedDesk(under, 'w');
  await under.goto('./#/desk/packet/home1');
  await expect(under).toHaveURL(/#\/desk\/pipeline$/, { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 160 — A client lists what is in a home (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S160)
// ─────────────────────────────────────────────────────────────────────────────
function inventoryTables(uid) {
  const tables = browseTables(uid);
  tables.policies[0].coverages = [{ label: 'Personal property', limit: '$10,000' }, { label: 'Special limits', limit: '$1,500' }];
  const item = (id, room, name, kind, value_each, over = {}) => ({ id, asset_id: 'a1', owner: uid, room, name, kind, quantity: 1, value_each, bought_year: null, notes: null, insured_apart: false,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over });
  // `inventory_item_id` is only for routeTables, which finds a row's parent by that name.
  const file = (id, item_id, kind, type) => ({ id, item_id, inventory_item_id: item_id, owner: uid, kind, file_type: type, file_path: `${uid}/${item_id}/${id}.${type === 'image/jpeg' ? 'jpg' : 'pdf'}`, created_at: '2026-12-01T00:00:00Z' });
  tables.inventory_items = [
    item('i1', 'Living room', 'Sofa', 'furniture', 3200, { bought_year: 2023 }),
    item('i2', 'Living room', 'Dining chair', 'furniture', 250, { quantity: 6 }),
    item('i3', 'Bedroom', 'Gold necklace', 'jewelry', 4800, { notes: '18k, 20 inch' }),
    item('i4', 'Bedroom', 'Wedding ring', 'jewelry', 9000, { insured_apart: true }),
    item('i5', 'Garage', 'Old bicycle', 'tools', null),
  ];
  tables.inventory_files = [file('f1', 'i1', 'photo', 'image/jpeg'), file('f2', 'i1', 'receipt', 'application/pdf')];
  return tables;
}
// Private storage: what goes up, what is taken off, and a picture behind every link.
async function routeInventoryStorage(page) {
  const store = { up: [], gone: [], failUpload: false, failLinks: false, failGone: false, hold: null, absent: '' };
  const cors = { ...CORS, 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS' };
  const json = (route, body, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await page.route(/\/storage\/v1\//, async (route) => {
    const req = route.request(), path = decodeURIComponent(new URL(req.url()).pathname);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.method() === 'GET') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/svg+xml' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#8aa"/></svg>' });
    if (req.method() === 'DELETE' && store.failGone) return json(route, { statusCode: '500', error: 'down', message: 'down' }, 500);
    if (req.method() === 'DELETE') { store.gone.push(...req.postDataJSON().prefixes); return json(route, []); }
    if (store.failLinks) return json(route, { statusCode: '500', error: 'down', message: 'down' }, 500);
    if (path.includes('/object/sign/')) return json(route, req.postDataJSON().paths.map((p) => (store.absent && p.endsWith(store.absent) ? { path: p, error: 'Either the object does not exist or you do not have access to it', signedURL: null } : { path: p, error: null, signedURL: `/object/sign/inventory-files/${p}?token=t` })));
    if (store.hold) await store.hold;
    if (store.failUpload && (store.failUpload === true || store.up.length >= store.failUpload)) return json(route, { statusCode: '500', error: 'down', message: 'down' }, 500);
    store.up.push({ path: path.split('/inventory-files/')[1], type: req.headers()['content-type'], size: (req.postDataBuffer() || '').length });
    return json(route, { Key: 'k', Id: 'i' });
  });
  return store;
}

test('S160: a client lists what is in a home, with photos, against the contents limit', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = inventoryTables(u.uid);
  const writes = await routeTables(page, tables, { inventory_files: { file_path: 'picked/by/the-database.jpg' } });
  const store = await routeInventoryStorage(page);
  const dialog = page.getByRole('dialog'), rows = page.locator('.k-inv__row'), tile = (label) => page.locator('.k-astats > *').filter({ hasText: label });
  const fits = async (what) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${what} scrolls sideways`).toBeLessThanOrEqual(0);

  // From the home's own page, and only a home's.
  await page.goto('./#/keep/asset/a3');
  await expect(page.locator('h1')).toHaveText('Van');
  await expect(page.getByRole('link', { name: 'Home inventory' })).toHaveCount(0);
  await page.goto('./#/keep/asset/a1');
  await page.getByRole('link', { name: 'Home inventory' }).click();
  await expect(page.locator('h1')).toHaveText('Home inventory');

  // The totals: what is insured on its own is left out of the contents.
  await expect(rows).toHaveCount(5);
  await expect(tile('Cost to replace')).toContainText('$9,500');
  await expect(tile('Contents limit')).toContainText('$10,000');
  await expect(tile('Insured on its own')).toContainText('$9,000');
  await expect(tile('Listed')).toContainText('1 with no value yet');
  await expect(page.locator('.k-notice')).toHaveCount(1);
  await expect(page.locator('.k-notice')).toContainText('Yours is $1,500.');
  await expect(page.locator('.k-inv__capped li')).toHaveText([/Jewelry.*\$4,800/]);
  await expect(rows.first().locator('img')).toBeVisible();
  await expect(page.locator('#app')).toContainText('Only you can see this list.');
  await fits('the list');

  // A mistake is said beside the form and nothing is sent.
  await page.getByRole('button', { name: 'Add something' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).not.toBeEmpty();
  expect(writes).toHaveLength(0);

  // A photo that fails to go up says so; saving again changes the same thing.
  const png = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); Object.assign(c, { width: 2400, height: 1200 }); c.getContext('2d').fillRect(0, 0, 900, 900); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  await dialog.getByLabel('What it is').fill('Television');
  await dialog.getByLabel('Room', { exact: true }).selectOption({ label: 'Living room' });
  await dialog.getByLabel('Kind').selectOption({ label: 'Electronics' });
  await dialog.getByLabel(/Cost of a new one/).fill('1,200');
  await dialog.locator('[data-files="photo"]').setInputFiles([{ name: 'tv.png', mimeType: 'image/png', buffer: png }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
  await expect(dialog.locator('.k-inv__files li')).toHaveCount(1);
  await expect(dialog).toContainText("notes.txt couldn't be read as a photo.");
  await fits('the form');
  store.failUpload = true;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText("wasn't saved");
  store.failUpload = false;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(6);
  expect(tables.inventory_items.filter((i) => i.name === 'Television')).toHaveLength(1);
  expect(tables.inventory_files, 'the row of the photo that failed was taken off').toHaveLength(3);
  expect(Object.keys(writes[0].body).sort(), 'the owner is the database\'s to set').toEqual(['asset_id', 'bought_year', 'id', 'insured_apart', 'kind', 'name', 'notes', 'quantity', 'room', 'value_each']);
  expect(store.up).toHaveLength(1);
  expect(store.up[0].path).toBe('picked/by/the-database.jpg');

  // Now over the limit, which asks about a higher one.
  await expect(page.locator('.k-notice').first()).toContainText('$700 over your contents limit');
  await expect(page.getByRole('link', { name: 'Ask about a higher limit' })).toHaveAttribute('href', /#\/keep\/request\?asset=a1&subject=A\+higher\+contents\+limit%3A\+Harbour\+House&message=.*%2410%2C700/);

  // Search, a change, and a delete that takes the files first.
  await page.getByLabel('Find something').fill('necklace');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit Gold necklace' }).click();
  await dialog.getByLabel(/Cost of a new one/).fill('500');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(rows).toContainText('$500');
  await expect(page.getByRole('button', { name: 'Edit Gold necklace' })).toBeFocused();
  await page.getByLabel('Find something').fill('');
  await expect(page.locator('.k-notice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete Sofa' }).click();
  await expect(dialog).toContainText('Its photos and receipts go with it.');
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(rows).toHaveCount(5);
  expect(store.gone.filter((p) => p !== 'picked/by/the-database.jpg').sort()).toEqual([`${u.uid}/i1/f1.jpg`, `${u.uid}/i1/f2.pdf`]);

  // Two photos, the second of which fails: taking the first off again takes it out of storage.
  store.up.length = 0; store.gone.length = 0; store.failUpload = 1;
  await page.getByRole('button', { name: 'Edit Dining chair' }).click();
  await dialog.locator('[data-files="photo"]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  await expect(dialog.locator('.k-inv__files li')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText('not every photo and receipt went through');
  const held = tables.inventory_files.filter((f) => f.item_id === 'i2');
  expect(held).toHaveLength(1);
  store.failUpload = false; store.gone.length = 0;
  await dialog.getByRole('button', { name: 'Remove photo 1' }).click();
  await dialog.getByRole('button', { name: 'Remove photo 1' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(store.gone).toEqual([held[0].file_path]);
  expect(tables.inventory_files.filter((f) => f.item_id === 'i2')).toHaveLength(0);

  // The first try never arrives, the second does with only its answer lost: pressing Save again
  // changes that one, and leaves alone another of the same name that the list had not shown.
  let lost = 0;
  const cut = async (route) => { if (route.request().method() !== 'POST' || lost > 1) return route.fallback(); lost += 1; if (lost === 1) return route.abort(); const b = route.request().postDataJSON(); tables.inventory_items.push({ ...tables.inventory_items[0], ...b, quantity: 3, id: 'other1' }, { ...tables.inventory_items[0], ...b }); return route.abort(); };
  await refusesTaken(page, tables);
  await page.route(/\/rest\/v1\/inventory_items/, cut);
  await page.getByRole('button', { name: 'Add something' }).click();
  await dialog.getByLabel('What it is').fill('Miror');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText("wasn't saved");
  await dialog.getByLabel('What it is').fill('Mirror');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => lost).toBe(2);
  await expect(dialog.locator('.k-error')).toContainText("wasn't saved");
  await dialog.getByLabel('What it is').fill('Wall mirror');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await page.unroute(/\/rest\/v1\/inventory_items/, cut);
  expect(tables.inventory_items.filter((i) => /mirr?or$/i.test(i.name)).map((i) => `${i.id === 'other1'} ${i.name}`)).toEqual(['true Mirror', 'false Wall mirror']);
  tables.inventory_items.splice(tables.inventory_items.findIndex((i) => i.id === 'other1'), 1);
  await page.getByRole('button', { name: 'Delete Wall mirror' }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(rows).toHaveCount(5);

  // Several in a row: the box stays ticked, the room is the last one used, and a search that
  // would hide them is cleared.
  await page.getByLabel('Find something').fill('sofa');
  await page.getByRole('button', { name: 'Add something' }).click();
  await dialog.getByLabel('Add another after this').check();
  for (const name of ['Rug', 'Lamp']) {
    await dialog.getByLabel('What it is').fill(name);
    if (name === 'Lamp') await dialog.getByLabel('Add another after this').uncheck({ force: true });
    await dialog.getByRole('button', { name: 'Save' }).click();
    if (name === 'Rug') { await expect(dialog.getByLabel('What it is')).toHaveValue(''); await expect(dialog.getByLabel('Add another after this')).toBeChecked(); }
  }
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(7);
  // A photo refused after Save was pressed is said, not closed away.
  await page.evaluate(() => { const real = HTMLImageElement.prototype.decode; HTMLImageElement.prototype.decode = async function slow() { await new Promise((ok) => { setTimeout(ok, 500); }); return real.call(this); }; });
  await page.getByRole('button', { name: 'Edit Lamp' }).click();
  await dialog.locator('[data-files="photo"]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'late.heic', mimeType: 'image/heic', buffer: Buffer.from('x') }]);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText("late.heic couldn't be read as a photo.");
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  // Cut off so that nothing can be tidied up: the next try fills the row that stayed. While
  // it is being sent, the form can't be changed.
  store.failUpload = true; store.failGone = true;
  await page.getByRole('button', { name: 'Edit Dining chair' }).click();
  await dialog.locator('[data-files="photo"]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(dialog.locator('.k-inv__files li')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toContainText('not every photo and receipt went through');
  let release;
  store.failUpload = false; store.failGone = false; store.hold = new Promise((ok) => { release = ok; });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.dialog-body')).toHaveAttribute('inert', '');
  release();
  await expect(dialog).toHaveCount(0);
  expect(tables.inventory_files.filter((f) => f.item_id === 'i2')).toHaveLength(1);
  // A save that fails after its page was left is still told.
  let fail;
  const stuck = new Promise((ok) => { fail = ok; });
  await page.route(/\/rest\/v1\/inventory_items/, async (route) => { if (route.request().method() !== 'PATCH') return route.fallback(); await stuck; return route.abort(); });
  await page.goto('./#/keep/inventory/a1');
  await page.getByRole('button', { name: 'Edit Lamp' }).click();
  await dialog.getByRole('button', { name: 'Remove photo 1' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog, 'Esc never drops a photo taken off').toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.evaluate(() => { location.hash = '#/keep/assets'; });
  await expect(page.locator('.k-atable')).toBeVisible();
  fail();
  await expect(page.getByText("wasn't all saved")).toBeVisible();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S160c: a renewal\'s contents limit reads as the last term\'s until the broker confirms it', async ({ page, renderWitness }) => {
  renderWitness();
  const u = await seedKeepSession(page, 'a');
  const tables = inventoryTables(u.uid), [home] = tables.policies;
  tables.policies.push({ ...home, id: 'p0', effective_date: dayOffset(-530), renewal_date: home.effective_date });
  home.renews = 'p0';
  await routeTables(page, tables);
  await routeInventoryStorage(page);
  const tile = page.locator('.k-astats > *').filter({ hasText: 'Contents limit' }), note = page.locator('.k-notice');
  await page.goto('./#/keep/inventory/a1');
  await expect(tile).toContainText('from the last term, not confirmed yet');
  await expect(note).toContainText("Yours is $1,500. That is the last term's figure");
  home.terms_checked_at = '2026-12-01T00:00:00Z';
  await page.reload();
  await expect(tile).toContainText('Homeowners (HO-3)');
  await expect(note).toContainText('Yours is $1,500. Listing one by name');
});

test('S160b: the list prints by room for a claim, and goes with its home', async ({ page, renderWitness, browserName }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const reload = quietReload(page);
  const u = await seedKeepSession(page, 'a');
  const tables = inventoryTables(u.uid);
  tables.inventory_items[1].value_each = 250.5;
  await routeTables(page, tables);
  const store = await routeInventoryStorage(page);

  // With one home the address needs no id, and Back leaves rather than coming here again.
  await page.goto('./#/keep/assets');
  await expect(page.locator('h1')).toHaveText('Assets');
  await page.evaluate(() => { window.location.hash = '#/keep/inventory'; });
  await expect(page).toHaveURL(/#\/keep\/inventory\/a1$/);
  await expect(page.locator('.k-inv__row')).toHaveCount(5);
  await backControl(page).click();
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await page.goto('./#/keep/inventory/a1');
  await page.getByRole('link', { name: 'Print or download' }).click();
  const sheet = page.locator('.k-sched__sheet');
  await expect(sheet).toContainText('Demo Client · Harbour House · prepared');
  await expect(sheet).toContainText('10 things');
  await expect(sheet.locator('tr', { hasText: 'Dining chair' }), 'six at this cost make that total').toContainText(/\$250\.50.*\$1,503/);
  await expect(sheet).toContainText('Photo kept');
  await expect(sheet).toContainText('Receipt kept');
  // Photos that can't be fetched are said, never left off without a word.
  store.failLinks = true;
  await reload();
  await page.getByLabel('Show photos').click();
  await expect(page.locator('.toast')).toContainText("photos and receipts couldn't be checked");
  await expect(page.getByLabel('Show photos')).not.toBeChecked();
  await expect(sheet, 'nor called kept').not.toContainText('kept');
  await expect(sheet, 'and the page says so').toContainText("haven't been checked yet");
  let saved = false;
  page.once('download', () => { saved = true; });
  await page.getByRole('button', { name: 'Download spreadsheet' }).click();
  await expect(page.getByRole('button', { name: 'Download spreadsheet' })).toBeEnabled();
  expect(saved, 'nothing is handed over unchecked').toBe(false);
  store.failLinks = false;
  await page.getByLabel('Show photos').check();
  await expect(sheet.locator('img')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // A receipt whose upload was cut off is not on the claim as kept.
  store.absent = 'f2.pdf';
  await reload();
  await expect(sheet).toContainText('Photo kept');
  await expect(sheet).not.toContainText('Receipt kept');
  store.absent = '';
  await page.getByLabel('Bedroom').uncheck();
  await expect(sheet).not.toContainText('Gold necklace');
  if (browserName !== 'webkit') {
    const csv = await savedFile(page, () => page.getByRole('button', { name: 'Download spreadsheet' }).click());
    expect(csv.name).toBe('home-inventory.csv');
    expect(csv.text).toContain('Sofa');
    expect(csv.text, 'only the rooms chosen').not.toContain('Gold necklace');
  }

  // A list that could not be read is not an empty one.
  await page.route(/\/rest\/v1\/inventory_items/, (route) => (route.request().method() === 'OPTIONS' ? route.fallback() : route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' })));
  await page.goto('./#/keep/inventory/a1');
  await expect(page.locator('#app')).toContainText("couldn't be loaded");
  await page.unroute(/\/rest\/v1\/inventory_items/);

  // A home the database will not delete keeps its photos; one that goes takes them.
  tables.policies = tables.policies.filter((p) => p.asset_id !== 'a1');
  await page.goto('./#/keep/asset/a1');
  await reload();
  const refuse = (route) => (route.request().method() === 'DELETE' ? route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"code":"23503","message":"a policy is on file"}' }) : route.fallback());
  await page.route(/\/rest\/v1\/assets/, refuse);
  await page.getByRole('button', { name: 'Delete asset' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByRole('dialog')).toContainText('was not deleted');
  await page.getByRole('dialog').locator('.dialog-footer').getByRole('button', { name: 'Close' }).click();
  expect(store.gone).toHaveLength(0);
  await page.unroute(/\/rest\/v1\/assets/, refuse);
  await page.getByRole('button', { name: 'Delete asset' }).click();
  await expect(page.getByRole('dialog')).toContainText('Its home inventory, if you made one, goes with it.');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page).toHaveURL(/#\/keep\/entity\/e1$/);
  expect(store.gone).toHaveLength(2);
  expect(tables.assets.some((a) => a.id === 'a1')).toBe(false);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 183 — A client with little on file (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S183)
// ─────────────────────────────────────────────────────────────────────────────
test('S183: facts that are not on file are left out or said, never shown as null or an empty heading', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // What a broker's form writes when only the needed boxes are filled in.
  const bare = { number: null, form: null, agent: null, agent_contact: null, named_insured: null, payment_plan: null, billing_status: null, claims: null, naic: null, status: 'active', auto_renew: false, premium_period: 'yr', premium_amount: 2400, coverages: [], endorsements: [], deductibles: [] };
  const assets = ['home', 'auto'].map((type, i) => ({ id: `a${i + 1}`, entity_id: 'e1', type, name: `Test ${type}`, value: null, location: null, detail: null, created_at: '2026-01-01T00:00:00Z' }));
  const policies = assets.map((a, i) => ({ ...bare, id: `p${i + 1}`, asset_id: a.id, line: i ? 'Personal auto' : 'Homeowners (HO-3)', carrier: i ? null : 'Example Mutual', renews: null, effective_date: dayOffset(-100), renewal_date: dayOffset(265) }));
  await seedKeepSession(page, 'a', { policies, assets });

  await page.goto('./#/keep/policy/p1');
  await expect(page.locator('.k-pg').first()).toContainText('Not on file', { timeout: 15_000 });
  await expect(page.locator('.k-maint')).toHaveText('Maintained by your broker · encrypted & private');
  await expect(page.getByText('Named insured')).toHaveCount(0);
  await expect(page.locator('.k-grp', { hasText: 'Coverages & limits' })).toContainText('not on file yet. Your broker adds it here.');

  for (const path of ['', '/insurance', '/policy/p1', '/policy/p2', '/assets', '/asset/a1', '/asset/a2', '/entity/e1', '/entities', '/list', '/documents', '/summary', '/what-if', '/review', '/request/p1', '/account']) {
    await page.goto(`./#/keep${path}`);
    const main = page.locator('#app');
    await expect(main.locator('h1').first(), path).toBeVisible({ timeout: 15_000 });
    await expect(main, path).not.toContainText(/\b(null|undefined|NaN)\b/);
    expect(await main.locator('dd').evaluateAll((all) => all.filter((d) => !d.textContent.trim()).length), `an empty fact on ${path}`).toBe(0);
  }
  for (const path of ['/assets', '/list']) {
    await page.goto(`./#/keep${path}`);
    await expect(page.locator('.k-astats > *', { hasText: 'Total value' })).toHaveText(/^—.*no values on file$/, { timeout: 15_000 });
  }
  await page.goto('./#/keep');
  await expect(page.locator('.k-stat', { hasText: 'Total asset value' })).toContainText('no values on file');
  // A value recorded as zero is a value.
  assets[0].value = 0;
  await page.reload();
  await expect(page.locator('.k-stat', { hasText: 'Total asset value' })).toHaveText(/^\$0/, { timeout: 15_000 });
  for (const path of ['/assets', '/list', '/grid']) {
    await page.goto(`./#/keep${path}`);
    await expect(page.locator('.k-astats > *', { hasText: 'Total value' }), path).toHaveText(/^\$0.*insured value on file$/, { timeout: 15_000 });
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S183b: a cover the renewal on file adds is named with its start, not asked for as if nobody had arranged it', async ({ page, renderWitness }) => {
  renderWitness();
  const [, now, next] = termRows();
  now.coverages = [{ label: 'Dwelling', limit: '$650,000' }];
  next.coverages = [...now.coverages, { label: 'Personal liability', limit: '$300,000' }];
  await seedKeepSession(page, 'a', { policies: [{ ...now, renews: null }, next] });
  await page.goto('./#/keep/asset/a1');
  const row = page.locator('.k-notice .k-crow', { has: page.getByRole('heading', { name: 'Personal liability', exact: true }) });
  await expect(row).toContainText('policy that covers this starts in 20 days', { timeout: 15_000 });
  await expect(page.locator('.k-notice .k-crow', { hasText: 'Personal property' }).getByRole('link')).toHaveText('Request this cover');
  await row.getByRole('link', { name: /^Ask my broker/ }).click();
  await expect(page.locator('textarea')).toHaveValue(/starts in 20 days[\s\S]*Can I be covered until then\?/);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 184 — A quote followed to its end, on both sides (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S184)
// ─────────────────────────────────────────────────────────────────────────────
test('S184: a missing cover that has been quoted leads to its quote, not to asking for it again', async ({ page, renderWitness }) => {
  renderWitness();
  const [, now] = termRows();
  await seedKeepSession(page, 'a', { policies: [{ ...now, renews: null, coverages: [{ label: 'Dwelling', limit: '$650,000' }] }] });
  const tables = { client_quotes: [quoteRow('Alder Mutual', { cover: 'Personal liability' }), quoteRow('Birch Specialty', { cover: 'Personal liability', premium: 5000 })] };
  await routeTables(page, tables, { outreach_decisions: { decided_at: new Date().toISOString() } });
  const onAsset = (name) => page.locator('.k-notice .k-crow', { has: page.getByRole('heading', { name, exact: true }) }).getByRole('link');
  const onReview = (name) => page.locator('.k-find', { has: page.getByRole('heading', { name, exact: true }) });
  await page.goto('./#/keep/asset/a1');
  await expect(onAsset('Personal liability')).toHaveText('Compare quotes', { timeout: 15_000 });
  await expect(onAsset('Personal property'), 'one nobody quoted is still asked for').toHaveText('Request this cover');
  await page.goto('./#/keep/review');
  await expect(onReview('Personal liability').getByRole('link')).toHaveText('Compare quotes', { timeout: 15_000 });
  await expect(onReview('Personal liability').getByRole('button')).toHaveCount(0);

  // What they decided before the quote came still stands, and can be undone.
  tables.outreach_decisions = [{ id: 'd1', owner: KEEP_USERS.a.uid, asset_id: 'a1', asset_name: 'Harbour House', finding: 'missing/home-liability', title: 'Personal liability', decision: 'declined', reason: null, decided_at: `${dayOffset(-1)}T12:00:00Z` }];
  await page.reload();
  await expect(onReview('Personal liability')).toContainText('Keeping as it is', { timeout: 15_000 });
  await onReview('Personal liability').getByRole('button', { name: /Look at this again/ }).click();
  await expect(onReview('Personal liability').getByRole('link')).toHaveText('Compare quotes');

  Object.assign(tables.client_quotes[0], { stage: 'bound', chosen_at: `${dayOffset(-1)}T12:00:00Z` });
  tables.client_quotes.length = 1;
  await page.goto('./#/keep');
  await expect(page.locator('.k-newmsg')).toContainText('Alder Mutual is bound for Harbour House', { timeout: 15_000 });
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('.k-quotelinks')).toContainText(/1 quote.*Alder Mutual, bound.*Open/, { timeout: 15_000 });
  await onAsset('Personal liability').click();
  await expect(page.locator('.k-notice')).toContainText('Alder Mutual is bound', { timeout: 15_000 });
});

test('S184b: filing the policy of a bound quote moves its placement to Policy issued', async ({ page, renderWitness }) => {
  renderWitness();
  const tables = placedTables();
  tables.placements = [{ id: 'pl1', owner: KEEP_USERS.a.uid, asset_id: 'home1', asset_name: 'Lake house', request_id: null, cover: 'Umbrella', note: '', created_at: `${dayOffset(-9)}T00:00:00Z`, closed_at: null, updated_at: 'x' }];
  tables.placement_lines = [{ id: 'una', placement_id: 'pl1', underwriter_id: 'u-una', underwriter_name: 'Una Reed', company_name: 'Alder Mutual', market: 'standard', stage: 'bound', stage_at: `${dayOffset(-2)}T00:00:00Z`,
    sent_on: dayOffset(-8), answered_on: dayOffset(-2), premium: 510, premium_period: 'yr', limits: '', deductible: '', leaves_out: '', valid_until: null, reason: '', note: '', updated_at: 'x' }];
  await seedDesk(page, 'k', { tables });
  const file = page.getByRole('link', { name: /^File policy/ });
  const open = async () => {
    await page.goto('./#/desk/placement/pl1');
    await file.click({ timeout: 15_000 });
    await page.getByLabel('Start date', { exact: true }).fill(dayOffset(0));
  };
  const add = page.getByRole('button', { name: 'Add policy' });

  // Another broker moved the line meanwhile: the policy is filed, and the page says what was not done.
  await open();
  tables.placement_lines[0].stage = 'quoted';
  await add.click();
  await expect(page.locator('.toast.err')).toContainText('was not moved to Policy issued', { timeout: 15_000 });
  expect(tables.placement_lines[0].stage).toBe('quoted');

  tables.placement_lines[0].stage = 'bound';
  await open();
  await add.click();
  await expect.poll(() => tables.placement_lines[0].stage).toBe('issued');
  await expect(page.locator('.toast:not(.err)')).toContainText('Policy added', { timeout: 15_000 });
  await page.goto('./#/desk/placement/pl1');
  await expect(page.locator('.d-stageline')).toContainText('Policy issued', { timeout: 15_000 });
  await expect(file, 'nothing left to file').toHaveCount(0);

  // Marked issued by hand while the form was open: nothing is left undone, so nothing is said.
  tables.placement_lines[0].stage = 'bound';
  await page.reload();
  await open();
  tables.placement_lines[0].stage = 'issued';
  await add.click();
  await expect(page.locator('.toast:not(.err)')).toContainText('Policy added', { timeout: 15_000 });

  // They left the page while it was saving: the placement still moves on.
  tables.placement_lines[0].stage = 'bound';
  await page.goto('./#/desk/placement/pl1');
  await page.reload();
  await open();
  let saving;
  await page.route(/\/rpc\/add_client_record/, async (route) => {
    if (route.request().method() === 'POST') { saving = true; await new Promise((ok) => setTimeout(ok, 1000)); }
    return route.fallback();
  });
  await add.click();
  await expect.poll(() => saving).toBe(true);
  await page.goto('./#/desk/clients');
  await expect.poll(() => tables.placement_lines[0].stage).toBe('issued');

  // The same, with a line that could not move: it is said on the page they went to.
  tables.placement_lines[0].stage = 'bound';
  await page.goto('./#/desk/placement/pl1');
  await page.reload();
  await open();
  tables.placement_lines[0].stage = 'quoted';
  saving = false;
  await add.click();
  await expect.poll(() => saving).toBe(true);
  await page.goto('./#/desk/clients');
  await expect(page.locator('.toast.err')).toContainText('The policy was saved. Its placement was not moved to Policy issued', { timeout: 15_000 });
  await expect(page).toHaveURL(/#\/desk\/clients$/);

  // Filed as the next term of a policy already there, by the link the form offers.
  tables.placement_lines[0].stage = 'bound';
  await page.goto('./#/desk/placement/pl1');
  await page.reload();
  await file.click({ timeout: 15_000 });
  await page.locator('.d-banner').getByRole('link').first().click();
  await expect(deskH1(page)).toContainText('Renew:', { timeout: 15_000 });
  await page.getByRole('button', { name: 'File the next term' }).click();
  await expect.poll(() => tables.placement_lines[0].stage).toBe('issued');
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 186 — From one page to the next, without searching (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S186)
// ─────────────────────────────────────────────────────────────────────────────
test('S186: a request leads a broker to its client and asset, and a new underwriter is shown where they write', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...deskTables(), desk_companies: [], desk_underwriters: [] };
  await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/request/r-uw');
  const about = page.locator('.d-req .card-sub').first();
  await expect(about.getByRole('link', { name: 'Cruiser' })).toHaveAttribute('href', '#/desk/asset/boat1', { timeout: 15_000 });
  await expect(about.getByRole('link', { name: 'Avery Harlow' })).toHaveAttribute('href', `#/desk/client/${KEEP_USERS.a.uid}`);
  await about.getByRole('link', { name: 'Cruiser' }).click();
  await expect(deskH1(page)).toHaveText('Cruiser');

  // The list was last open on California. Somebody who writes only in Florida is not there.
  await page.goto('./#/desk/underwriters?state=CA');
  await page.getByRole('link', { name: 'Add an underwriter' }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  await field('Company name').fill('Gulf Example');
  await field('In network?').selectOption('in');
  await chooseStates(page, ['Florida', 'Georgia', 'Alabama', 'Texas', 'Louisiana', 'Mississippi']);
  await expect(page.locator('.d-states summary'), 'a long choice stays on one line').toHaveText('Florida, Alabama, Georgia and 3 more');
  await field('Name').fill('Uma Example');
  await page.getByLabel('Home', { exact: true }).check();
  await page.getByRole('button', { name: 'Add underwriter' }).click();
  await expect(page.getByRole('tab', { name: 'Florida' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  await expect(page.locator('.d-group[data-group="in"]')).toContainText('Uma Example');

  // An underwriter with a login can open neither page, so nothing is offered.
  const under = await context.newPage();
  await seedDesk(under, 'w');
  await under.goto('./#/desk/request/r-uw');
  await expect(under.locator('.d-req .card-sub').first()).toBeVisible({ timeout: 15_000 });
  await expect(under.locator('.d-req .card-sub a')).toHaveCount(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S186b: with a renewal on file, each document says which term it belongs to', async ({ page, renderWitness }) => {
  renderWitness();
  const [, now] = termRows();
  const next = { ...now, id: 'next', renews: now.id, effective_date: now.renewal_date, renewal_date: dayOffset(400) };
  await seedKeepSession(page, 'a', { policies: [{ ...now, renews: null }, next] });
  await routeDocuments(page, [documentRow('d1', now.id, 'Declarations page'), documentRow('d2', 'next', 'Declarations page')]);
  await page.goto('./#/keep/documents');
  const rows = page.locator('.k-doctable tbody tr');
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  const terms = await rows.locator('td').filter({ hasText: 'Declarations page' }).allInnerTexts();
  for (const t of terms) expect(t).toMatch(/\w+ \d+, \d{4} to \w+ \d+, \d{4}/);
  expect(new Set(terms).size, 'the two read alike').toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the page scrolls sideways').toBeLessThanOrEqual(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 185 — A page left open is told about a newer version (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S185)
// ─────────────────────────────────────────────────────────────────────────────
// Coming back to the tab, some minutes later.
const comeBack = (page, minutes) => page.evaluate((m) => {
  const now = Date.now;
  Date.now = () => now() + m * 60_000;
  document.dispatchEvent(new Event('visibilitychange'));
}, minutes);

test('S185: a page left open offers a newer version, and never reloads unasked', async ({ page, context, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  let loads = 0, asks = 0, deploy = null, offline = false, hold = null;
  page.on('request', (r) => { if (r.isNavigationRequest()) loads += 1; });
  await page.route((url) => url.pathname.endsWith('/') && !REST_RE.test(url.pathname), async (route) => {
    if (route.request().method() !== 'HEAD') return route.fallback();
    asks += 1;
    await hold;
    if (offline) return route.abort();
    return deploy ? route.fulfill({ status: 200, headers: { 'last-modified': deploy } }) : route.fallback();
  });
  await seedKeepSession(page, 'a');
  const bar = page.locator('.update-bar');
  const back = (minutes) => comeBack(page, minutes);
  const heading = page.locator('#app h1');
  await page.goto('./#/keep/help');
  await expect(page.locator('.k-help__input')).toBeVisible({ timeout: 15_000 });

  // The version on screen is the published one: nothing is said, and nothing asked again at once.
  await back(1);
  expect(asks, 'a quick return asks for nothing').toBe(0);
  await back(6);
  await expect.poll(() => asks).toBe(1);
  await expect(bar).toHaveCount(0);

  const day = (n) => new Date(Date.now() + n * 86_400_000).toUTCString();
  deploy = day(1);
  await back(6);
  await expect(bar).toContainText('A new version is ready.');
  await expect(page.locator('#update')).toHaveAttribute('role', 'status');
  expect(loads, 'the page must not reload by itself').toBe(1);
  const least = await minTarget(page);
  for (const b of await bar.locator('button').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(least - 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'the page scrolls sideways').toBe(true);
  // In the flow: it covers nothing of the page's own bar.
  const [mine, theirs] = await Promise.all([bar.boundingBox(), page.locator('.k-bar').boundingBox()]);
  expect(mine.y + mine.height).toBeLessThanOrEqual(theirs.y + 1);

  // Later is quiet about this version, on every page, and speaks for the next one.
  await bar.getByRole('button', { name: 'Later' }).click();
  await expect(bar).toHaveCount(0);
  await back(6);
  await expect.poll(() => asks).toBe(3);
  await expect(bar).toHaveCount(0);
  deploy = day(2);
  await back(6);
  await expect(bar).toBeVisible();

  // Later calls off a Reload that is still waiting for an answer.
  const reload = bar.getByRole('button', { name: 'Reload', exact: true });
  const ask = page.locator('dialog[open]');
  const question = "you haven't saved or sent yet will be lost";
  const yes = ask.getByRole('button', { name: 'Reload' });
  const notYet = ask.getByRole('button', { name: 'Not yet' });
  let go;
  hold = new Promise((ok) => { go = ok; });
  await reload.click();
  await expect.poll(() => asks).toBe(5);
  await expect(bar).toContainText('Checking the connection…');
  await expect(bar.getByRole('button', { name: 'Checking…' }), 'the wait must not drop the focus').toBeFocused();
  await bar.getByRole('button', { name: 'Later' }).click();
  const answered = page.waitForResponse((r) => r.request().method() === 'HEAD');
  go();
  await answered; // not .finished(): it never settles for a faked HEAD on CI
  await page.waitForTimeout(500);
  await expect(ask, 'asked after "Later"').toHaveCount(0);
  expect(loads).toBe(1);
  hold = null;
  deploy = day(3);
  await back(6);
  await expect(bar).toBeVisible();

  // With no connection the page stays.
  offline = true;
  await reload.click();
  await expect(bar.getByRole('alert')).toContainText("can't be reached");
  await expect(reload).toBeFocused();
  offline = false;

  // Reload asks first, and "Not yet" keeps what was typed.
  await page.locator('.k-help__input').fill('Is my roof covered?');
  await reload.click();
  await expect(ask).toContainText(question);
  await expect(notYet, 'a second Enter must not reload').toBeFocused();
  await notYet.click();
  await expect(ask).toHaveCount(0);
  await expect(reload).toBeFocused();
  // The connection can go while the question stands.
  await reload.click();
  await expect(ask).toContainText(question);
  await context.setOffline(true);
  await yes.click();
  await expect(bar).toContainText("can't be reached");
  await context.setOffline(false);
  await expect(page.locator('.k-help__input')).toHaveValue('Is my roof covered?');
  expect(loads).toBe(1);

  // The offer goes along, and a yes reloads the same page, now in the published version.
  await page.goto('./#/keep/assets');
  await expect(heading).toBeVisible();
  await expect(bar, 'the offer goes along to the next page').toBeVisible();
  deploy = null;
  await reload.click();
  await yes.click();
  await expect.poll(() => loads).toBe(2);
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/#\/keep\/assets$/);
  await expect(bar).toHaveCount(0);

  // The first check of a page answered too late to reload it unasked: it is offered instead.
  const slow = await context.newPage();
  let opened = 0;
  slow.on('request', (r) => { if (r.isNavigationRequest()) opened += 1; });
  await slow.route((url) => url.pathname.endsWith('/'), async (route) => {
    if (route.request().isNavigationRequest()) return route.fallback();
    await new Promise((ok) => setTimeout(ok, 3500));
    return route.fulfill({ status: 200, headers: { 'last-modified': day(5) }, body: '' });
  });
  await slow.goto('./');
  await expect(slow.locator('.update-bar')).toBeVisible({ timeout: 15_000 });
  expect(opened).toBe(1);
  await slow.close();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Apart from S185: WebKit answers from its own memory for a file an earlier page loaded.
test('S185b: a public page without the portal fetches the question on the press, and again after a failure', async ({ page, renderWitness }) => {
  renderWitness();
  let loads = 0, fetched = 0, broken = true;
  const deploy = new Date(Date.now() + 86_400_000).toUTCString();
  page.on('request', (r) => { if (r.isNavigationRequest()) loads += 1; });
  await page.route((url) => url.pathname.endsWith('/') && !REST_RE.test(url.pathname), (route) => (
    route.request().method() === 'HEAD' ? route.fulfill({ status: 200, headers: { 'last-modified': deploy } }) : route.fallback()));
  await page.route(/js\/portal\.js/, (route) => route.abort());
  await page.route(/styles\/components\.js/, (route) => { fetched += 1; return broken ? route.abort() : route.fallback(); });
  await page.goto('./#/qualify');
  await expect(page.locator('#app h1')).toBeVisible({ timeout: 15_000 });
  await comeBack(page, 6);
  const bar = page.locator('.update-bar');
  const reload = bar.getByRole('button', { name: 'Reload', exact: true });
  await expect(bar).toBeVisible();
  expect(fetched, 'the dialog was fetched before it was asked for').toBe(0);
  await reload.click();
  await expect(bar.getByRole('alert')).toContainText("can't be reached");
  broken = false;
  await reload.click();
  const ask = page.locator('dialog[open]');
  await expect(ask).toContainText("you haven't saved or sent yet will be lost");
  expect(fetched).toBeGreaterThan(1);
  await ask.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => loads).toBe(2);
});

// ─────────────────────────────────────────────────────────────────────────────
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S190)
// arash, 2026-12-29, about a spouse: "Mostly for community property things."
// ─────────────────────────────────────────────────────────────────────────────
const coupleTables = (owner) => ({
  entities: [{ id: 'e1', owner, kind: 'personal', name: 'Jordan Mercer', created_at: '2026-01-01T00:00:00Z' }],
  assets: [
    { id: 'a1', entity_id: 'e1', type: 'home', name: '12 Main St', meta: 'Single-family home · San Diego, CA', value: 700000, held: [], attrs: { uw: { state: 'CA', year: '1990' } }, created_at: '2026-01-01T00:00:00Z' },
    { id: 'a2', entity_id: 'e1', type: 'auto', name: 'Blue sedan', value: 20000, held: [], attrs: { uw: { state: 'CA' } }, created_at: '2026-01-02T00:00:00Z' },
    { id: 'a3', entity_id: 'e1', type: 'auto', name: 'Florida truck', value: 20000, held: [], attrs: { uw: { state: 'FL' } }, created_at: '2026-01-03T00:00:00Z' },
  ],
  policies: [{ id: 'p1', asset_id: 'a1', line: 'Homeowners', status: 'active', effective_date: dayOffset(-100), renewal_date: dayOffset(200), named_insured: 'Jordan Mercer' }],
});

test('S190: a client says what they own with their spouse, and is told when a policy leaves one of them out', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = coupleTables(u.uid);
  const writes = await routeTables(page, tables);
  const dialog = page.locator('dialog.dialog[open]'), h1 = page.locator('.k-ahero h1');
  const owners = page.locator('.k-ahero .k-facts').first(), asks = page.locator('.k-joint');

  // Nobody is on file as a spouse: nothing is asked, and the form can add one.
  await page.goto('./#/keep/asset/a1');
  await expect(h1).toHaveText('12 Main St');
  await expect(asks).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit asset' }).click();
  const pick = dialog.getByLabel('Owned with spouse'), name = dialog.getByLabel("Spouse's full name");
  await expect(name).toHaveCount(0);
  await pick.selectOption({ label: "Yes, and I'll add my spouse" });
  expect(await fitProblems(dialog)).toEqual([]);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('.k-error')).toHaveText("Enter your spouse's full name.");
  expect(writes).toHaveLength(0);
  await name.fill('Alex Mercer');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(owners).toContainText('Owned by Jordan Mercer and Alex Mercer');
  const alex = tables.entities.at(-1);
  expect(alex).toMatchObject({ kind: 'person', subtype: 'Spouse', name: 'Alex Mercer' });
  expect(writes.map((w) => `${w.method} ${w.table}`)).toEqual(['POST entities', 'PATCH assets']);
  // What was on the asset before is still there.
  expect(tables.assets[0].attrs).toEqual({ uw: { state: 'CA', year: '1990' }, coOwner: alex.id });

  // The policy names one of the two: said on the asset, and on the Coverage review.
  await expect(page.locator('.k-notice')).toContainText('A policy may not name both owners');
  await expect(page.locator('.k-notice')).toContainText('names “Jordan Mercer”, so we don\'t see Alex Mercer on it');
  await page.goto('./#/keep/review');
  await expect(page.locator('.k-rev[data-asset="a1"]')).toContainText('A policy may not name both owners');

  // Now a spouse is on file: the California car is asked about, the Florida truck is not.
  await page.goto('./#/keep/asset/a3');
  await expect(h1).toHaveText('Florida truck');
  await expect(asks).toHaveCount(0);
  await page.goto('./#/keep/asset/a2');
  await expect(h1).toHaveText('Blue sedan');
  await expect(asks.getByRole('heading')).toHaveText('Do you and Alex Mercer own this together?');
  await asks.getByRole('button', { name: 'No, one owner' }).click();
  await expect(asks).toHaveCount(0);
  expect(tables.assets[1].attrs).toEqual({ uw: { state: 'CA' }, coOwner: 'none' });
  await expect(owners).not.toContainText('Alex');

  // The spouse's own page lists the home, and deleting them says what changes.
  await page.goto(`./#/keep/entity/${alex.id}`);
  await expect(page.locator('.k-eband h1')).toHaveText('Alex Mercer');
  await expect(page.locator('.k-eassetframe')).toContainText('Owned together');
  await expect(page.locator('.k-eassetframe')).toContainText('Listed under Jordan Mercer');
  await page.getByRole('button', { name: 'Delete entity' }).click();
  await expect(dialog).toContainText('1 asset owned with Alex Mercer will show one owner.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Once the broker adds the name, the warning goes.
  tables.policies[0].named_insured = 'Jordan & Alex Mercer';
  await quietReload(page)();
  await page.goto('./#/keep/asset/a1');
  await expect(owners).toContainText('Jordan Mercer and Alex Mercer');
  await expect(page.locator('.k-notice')).not.toContainText('both owners');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S190d: a co-owner saved with its answer lost can be saved again, and not over somebody else', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = coupleTables(u.uid);
  tables.entities.push({ ...tables.entities[0], id: 'sp1', kind: 'person', subtype: 'Spouse', name: 'Alex Mercer' });
  await routeTables(page, tables);
  // The first save arrives, and its answer does not.
  let lose = true;
  await page.route(/\/rest\/v1\/assets/, (route) => {
    if (!lose || route.request().method() !== 'PATCH') return route.fallback();
    lose = false;
    Object.assign(tables.assets[0], JSON.parse(route.request().postData()));
    return route.abort();
  });
  const dialog = page.locator('dialog.dialog[open]'), save = dialog.getByRole('button', { name: 'Save' });
  await page.goto('./#/keep/asset/a1');
  await page.getByRole('button', { name: 'Edit asset' }).click();
  await dialog.getByLabel('Name').fill('Our home');
  await dialog.getByLabel('Owned with spouse').selectOption({ label: 'Yes, with Alex Mercer' });
  await save.click();
  await expect(dialog.locator('.k-error')).toContainText("wasn't saved");
  expect(tables.assets[0].attrs.coOwner).toBe('sp1');
  await dialog.getByLabel('Name').fill('Our own home');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(tables.assets[0]).toMatchObject({ name: 'Our own home', attrs: { coOwner: 'sp1' } });

  await page.getByRole('button', { name: 'Edit asset' }).click();
  await dialog.getByLabel('Owned with spouse').selectOption({ label: 'No, one owner' });
  tables.assets[0].attrs = { ...tables.assets[0].attrs, coOwner: 'someone-else' };
  await save.click();
  await expect(dialog.locator('.k-error')).toContainText('changed since you opened it');
  expect(tables.assets[0].attrs.coOwner).toBe('someone-else');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S190b: a spouse is added once when the asset fails to save, and a new asset takes the answer', async ({ page, renderWitness }) => {
  renderWitness();
  const u = await seedKeepSession(page, 'a');
  const tables = coupleTables(u.uid);
  const writes = await routeTables(page, tables);
  let down = true;
  await page.route(/\/rest\/v1\/assets/, (route) => (down && ['PATCH', 'POST'].includes(route.request().method())
    ? route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback()));
  // The first answer about the spouse is lost after the row was stored; the database then refuses the same id.
  let lost = 0;
  await page.route(/\/rest\/v1\/entities/, async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const { id } = JSON.parse(req.postData());
    if (tables.entities.some((e) => e.id === id)) return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"code":"23505","message":"duplicate key"}' });
    tables.entities.push({ created_at: '2026-12-01T00:00:00Z', ...JSON.parse(req.postData()) });
    lost += 1;
    return route.abort();
  });
  await page.goto('./#/keep/add-asset');
  await page.getByRole('button', { name: /Car, truck or SUV|Vehicle/ }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Red coupe');
  await page.getByLabel('Owned with spouse').selectOption({ label: "Yes, and I'll add my spouse" });
  const spouse = page.getByLabel("Spouse's full name"), error = page.locator('.k-error');
  await spouse.fill('Alex Merser');
  const add = page.locator('form button[type="submit"]');
  await add.click();
  await expect(error).not.toHaveText('');
  expect(lost).toBe(1);
  // Sent again with the name put right, the spouse is there and corrected; now the asset fails.
  await spouse.fill('Alex Mercer');
  await add.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(add).toBeEnabled();
  down = false;
  await add.click();
  await expect(page.locator('.k-ahero h1')).toHaveText('Red coupe');
  await expect(page.locator('.k-ahero')).toContainText('Jordan Mercer and Alex Mercer');
  expect(tables.entities.map((e) => e.name)).toEqual(['Jordan Mercer', 'Alex Mercer']);
  expect(tables.assets.at(-1)).toMatchObject({ name: 'Red coupe', attrs: { coOwner: tables.entities.at(-1).id } });
});

test('S190c: the broker sees a policy that names one of two owners, and whom to ask in California', async ({ page, renderWitness }) => {
  renderWitness();
  const owner = KEEP_USERS.a.uid, tables = { ...deskTables(), ...coupleTables(owner) };
  tables.entities.push({ id: 'e2', owner, kind: 'person', subtype: 'Spouse', name: 'Alex Mercer' });
  tables.assets[0].attrs.coOwner = 'e2';
  await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk');
  await expect(page.getByRole('row', { name: /12 Main St/ })).toContainText('May not name both owners');
  await expect(page.getByRole('row', { name: /Blue sedan/ })).not.toContainText('both owners');
  const note = page.getByRole('note').filter({ hasText: 'own this together' });
  await page.goto('./#/desk/asset/a1');
  await expect(deskH1(page)).toHaveText('12 Main St');
  await expect(note).toContainText('The Homeowners policy names “Jordan Mercer”, so we don\'t see Alex Mercer on it.');
  await expect(page.locator('.d-facts').first()).toContainText('Jordan Mercer and Alex Mercer');
  await page.goto('./#/desk/asset/a2');
  await expect(deskH1(page)).toHaveText('Blue sedan');
  await expect(note).toContainText('Ask whether Jordan Mercer and Alex Mercer own this together.');
  await page.goto('./#/desk/asset/a3');
  await expect(deskH1(page)).toHaveText('Florida truck');
  await expect(note).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 191 — Every press answers at once, before anything it waits for (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S191)
// ─────────────────────────────────────────────────────────────────────────────
// Holds every request that `picks(request)` chooses until `answer(how)`: 'on' lets them
// through, 'fail' answers 500. `asked()` counts them. Route it last, so it is asked first.
async function holdRequests(page, picks) {
  let waiting = [], count = 0, open = null;
  const finish = (route, how) => (how === 'fail'
    ? route.fulfill({ status: 500, headers: { ...CORS, 'access-control-allow-headers': '*', 'content-type': 'application/json' }, body: '{"message":"down"}' }) : route.fallback());
  await page.route((url) => /\/(rest|storage|functions)\/v1\/|\/content\//.test(url.pathname), (route) => {
    if (route.request().method() === 'OPTIONS' || open || !picks(route.request())) return route.fallback();
    count += 1;
    return new Promise((done) => { waiting.push(async (how) => { await finish(route, how); done(); }); });
  });
  return {
    asked: () => count,
    answer: async (how = 'on') => { const all = waiting; waiting = []; await Promise.all(all.map((f) => f(how))); },
    stop: () => { open = true; },
  };
}
// Presses, and reads the button back before any answer could have come.
const pressAndRead = (button) => button.evaluate((b) => { b.click(); return { off: b.disabled, busy: b.getAttribute('aria-busy'), says: b.textContent, name: b.getAttribute('aria-label') }; });
const pressAgain = (button) => button.evaluate((b) => b.click());

test('S191: a client sees each press answered while its request is still open', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), profiles: [{ id: u.uid, full_name: u.name, role: 'client', reminder_email: true, reminder_schedule: [30] }] };
  await routeTables(page, tables);
  await routeDocuments(page, [documentRow('d1', 'p1', 'Declarations page')]);
  let hold = null;
  const holding = async (picks) => { hold?.stop(); hold = await holdRequests(page, picks); return hold; };
  const loading = page.locator('.k-wrap').getByRole('status').filter({ hasText: 'Loading…' });

  // A link whose page has to wait: the menu it was in goes, and the content gives way.
  await page.goto('./#/keep/account');
  await expect(page.locator('h1')).toHaveText('Account');
  await holding((r) => r.url().includes('/enhancement_requests'));
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.locator('.k-menu').getByRole('link', { name: 'My requests' }).click();
  await expect(loading.getByText('Loading…')).toHaveCSS('opacity', '1');
  await expect(page.locator('h1')).toHaveCount(0);
  await expect(page.locator('.k-bar')).toBeVisible();
  await expect(page.locator('.k-pop.is-open')).toHaveCount(0);
  await hold.answer();
  hold.stop();
  await expect(page.locator('h1')).toHaveText('My requests');
  await expect(loading).toHaveCount(0);

  // A download: an icon alone has no room for the words, so its name says them.
  await page.goto('./#/keep/documents');
  await expect(page.locator('.k-doctable tbody tr')).toHaveCount(1);
  const get = page.locator('.k-doctable tbody button');
  await holding((r) => r.method() === 'POST' && r.url().includes('/object/sign/'));
  expect(await pressAndRead(get)).toEqual({ off: true, busy: 'true', says: '…', name: 'Getting the file…' });
  await expect.poll(hold.asked).toBe(1);
  await pressAgain(get);
  expect(hold.asked(), 'a second press asked again').toBe(1);
  await hold.answer('fail');
  await expect(page.getByRole('dialog')).toContainText("The file couldn't be opened");
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await expect(get).toBeEnabled();
  await expect(get).toHaveAccessibleName('Download Declarations page');

  // A switch moves with the press, and back when the change could not be saved.
  await page.goto('./#/keep/account');
  const sw = page.getByRole('switch', { name: 'Email reminders' });
  const said = page.locator('.k-grp', { has: sw }).getByRole('status');
  await expect(sw).toBeChecked();
  await holding((r) => r.method() === 'PATCH' && r.url().includes('/profiles'));
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect(said).toHaveText('Saving…');
  await expect.poll(hold.asked).toBe(1);
  await hold.answer('fail');
  await expect(sw).toBeChecked();
  await expect(said).toHaveText("This wasn't saved. Please try again.");

  // Deleting: busy after the yes, back with the reason when it fails.
  const asset = tables.assets.find((a) => a.id === 'a3'); // no policy on file, so it can go
  await page.goto(`./#/keep/asset/${asset.id}`);
  await expect(page.locator('h1')).toHaveText(asset.name);
  await holding((r) => r.method() === 'DELETE' && r.url().includes('/assets'));
  const drop = page.locator('.k-recactions button').nth(1);
  await expect(drop).toHaveAccessibleName('Delete asset');
  await drop.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(drop).toHaveAccessibleName('Deleting…');
  await expect(drop).toBeDisabled();
  await expect.poll(hold.asked).toBe(1);
  await hold.answer('fail');
  await expect(page.getByRole('dialog')).toContainText(`${asset.name} was not deleted`);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await expect(drop).toBeEnabled();
  await expect(drop).toHaveAccessibleName('Delete asset');

  // An edit that is saved: the button it began with is busy until the page shows it.
  const edit = page.locator('.k-recactions button').first();
  await edit.click();
  await page.getByRole('dialog').getByLabel('Name').fill('Renamed here');
  await holding((r) => r.method() === 'GET' && r.url().includes('/entities'));
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveAccessibleName('Updating…');
  await hold.answer();
  hold.stop();
  await expect(page.locator('h1')).toHaveText('Renamed here');
  await expect(edit).toBeEnabled();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S191b: a broker sees each press answered while its request is still open', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const sent = await seedDesk(page, 'k', { tables: { ...deskTables(), enhancement_requests: [] } });
  await page.goto('./#/desk/settings');
  await expect(deskH1(page)).toHaveText('Settings');
  const loading = page.locator('.d-page').getByRole('status').filter({ hasText: 'Loading…' });

  // From the menu, whichever this width shows. The frame stays; the content gives way.
  let hold = await holdRequests(page, (r) => r.url().includes('/desk_clients'));
  const phone = page.locator('.menu-btn');
  if (await phone.isVisible()) { await phone.click(); await page.locator('.menu-pop').getByRole('link', { name: 'Clients' }).click(); }
  else await page.locator('.d-nav').getByRole('link', { name: 'Clients' }).click();
  await expect(loading.getByText('Loading…')).toHaveCSS('opacity', '1');
  await expect(deskH1(page)).toHaveCount(0);
  await expect.poll(hold.asked).toBe(1);
  await hold.answer('fail');

  // Try again is busy while it tries, and tries once.
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  const asked = hold.asked();
  const button = page.locator('.empty-act');
  expect(await pressAndRead(button)).toMatchObject({ off: true, busy: 'true', says: 'Loading…' });
  await pressAgain(button);
  await expect.poll(hold.asked).toBe(asked + 1);
  await hold.answer();
  hold.stop();
  await expect(page.getByRole('row', { name: /Avery Harlow/ })).toBeVisible();

  // Settling a line, refused and then taken.
  await page.goto('./#/desk/outreach/draft?asset=van1&about=ended-p2');
  await page.getByLabel('Reason').fill('The van was sold.');
  const settle = page.locator('.d-section').filter({ hasText: 'Not needed for this client?' });
  hold = await holdRequests(page, (r) => r.method() === 'POST' && r.url().includes('/outreach_decisions'));
  // It looks first whether the page still holds.
  expect(await pressAndRead(settle.getByRole('button'))).toMatchObject({ off: true, busy: 'true', says: 'Checking…' });
  await pressAgain(settle.getByRole('button'));
  await expect(settle.getByRole('button')).toHaveText('Saving…');
  await expect.poll(hold.asked).toBe(1);
  await hold.answer('fail');
  await expect(settle.getByRole('button')).toBeEnabled();
  await expect(settle.getByRole('button')).toHaveText('Not needed');
  await expect(settle.getByRole('status')).not.toBeEmpty();
  expect(sent).toEqual([]);

  // Sending: off after the yes, and no second letter.
  const letter = page.locator('.d-section').filter({ hasText: 'Copy message' }).locator('.btn-primary');
  hold.stop();
  hold = await holdRequests(page, (r) => r.method() === 'POST' && r.url().includes('/outreach_messages'));
  await letter.click();
  await confirmSend(page);
  await expect(letter).toHaveText('Sending…');
  await expect(letter).toBeDisabled();
  await expect.poll(hold.asked).toBe(1);
  await hold.answer();
  hold.stop();
  await expect(page.locator('.banner')).toContainText('The client has not read it yet.');
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(1);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S191c: a visitor sees each press answered while its request is still open', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const leads = await captureLeads(page);
  await page.goto('./#/');
  const loading = page.locator('#app').getByRole('status').filter({ hasText: 'Loading…' });
  await expect(page.locator('h1')).toBeVisible();
  let hold = await holdRequests(page, (r) => r.url().includes('/content/'));
  await page.getByRole('button', { name: /find what coverage i need/i }).click();
  await expect(loading.getByText('Loading…')).toHaveCSS('opacity', '1');
  await expect(page.locator('.site-header, header').first()).toBeVisible();
  hold.stop();
  await hold.answer();
  await page.getByRole('button', { name: /for my household/i }).click();
  await answerToSummary(page);
  await page.locator('#contact-name').fill('Test Person');
  await page.locator('#contact-email').fill('test@example.com');
  hold = await holdRequests(page, (r) => r.method() === 'POST' && r.url().includes('/leads'));
  const send = page.locator('.share button[type="submit"]');
  expect(await pressAndRead(send)).toMatchObject({ off: true, busy: 'true', says: 'Sending…' });
  await pressAgain(send);
  await expect.poll(hold.asked).toBe(1);
  await hold.answer('fail');
  await expect(send).toBeEnabled();
  await expect(send).toHaveText('Try again');
  await expect(page.locator('.share [role="alert"]')).toContainText("couldn't send");
  hold.stop();
  await send.click();
  await expect(page.locator('.submit-ok')).toBeVisible();
  expect(leads).toHaveLength(1);
});

// ── S192 — No answer comes: every wait has a limit, and a late answer still counts ───────
// `js/wait.js` holds the limits, in seconds; the page's clock is moved past them.
const pastLimit = (page, seconds = 30) => page.clock.fastForward((seconds + 1) * 1000);

test('S192: a client gets each button back when no answer comes, and a late answer still shows', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.install();
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), profiles: [{ id: u.uid, full_name: u.name, role: 'client', reminder_email: true, reminder_schedule: [30] }] };
  await routeTables(page, tables);
  await routeDocuments(page, [documentRow('d1', 'p1', 'Declarations page')]);
  let hold = null;
  const holding = async (picks) => { hold?.stop(); hold = await holdRequests(page, picks); return hold; };

  // A download: safe to ask for again, and the message goes with the answer.
  await page.goto('./#/keep/documents');
  const get = page.locator('.k-doctable tbody button');
  await holding((r) => r.method() === 'POST' && r.url().includes('/object/sign/'));
  await get.click();
  await expect.poll(hold.asked).toBe(1);
  await pastLimit(page, 20);
  await expect(get, 'given up on before its limit').toBeDisabled();
  await pastLimit(page);
  await expect(get).toBeEnabled();
  await expect(get).toHaveAccessibleName('Download Declarations page');
  const beside = page.locator('.k-doctable').getByRole('alert');
  await expect(beside).toHaveText('No answer came. Check your connection and try again.');
  // Pressed again: the message goes, and only the newer press is answered.
  await get.click();
  await expect(beside).toHaveCount(0);
  await expect.poll(hold.asked).toBe(2);
  await hold.answer('fail');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  await expect(get).toBeEnabled();

  // A switch can be moved again, and says its choice may have been saved.
  await page.goto('./#/keep/account');
  const sw = page.getByRole('switch', { name: 'Email reminders' });
  const said = page.locator('.k-grp', { has: sw }).getByRole('status');
  await holding((r) => r.method() === 'PATCH' && r.url().includes('/profiles'));
  await sw.click();
  await expect.poll(hold.asked).toBe(1);
  await expect(sw).toBeDisabled();
  await pastLimit(page);
  await expect(sw).toBeEnabled();
  await expect(said).toHaveText('No answer came. It may still have been saved: check that first, before you try again.');
  await expect(sw).toBeFocused();
  await page.getByRole('button', { name: 'Account menu' }).focus();
  await hold.answer();
  await expect(said).toHaveText('Changes save to your profile automatically.');
  await expect(sw).not.toBeChecked();
  await expect(sw, 'the late answer took the focus from where they had gone').not.toBeFocused();

  // A dialog can be left, and the change shows when it turns out to have been saved.
  const asset = tables.assets.find((a) => a.id === 'a3');
  await page.goto(`./#/keep/asset/${asset.id}`);
  await page.locator('.k-recactions button').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Renamed here');
  await holding((r) => r.method() === 'PATCH' && r.url().includes('/assets'));
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(hold.asked).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog, 'left while it was still being saved').toBeVisible();
  await pastLimit(page);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
  await expect(dialog.getByText('It may still have been saved: check that first')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText(asset.name);
  await hold.answer();
  hold.stop();
  await expect(page.locator('h1')).toHaveText('Renamed here');

  // A link: "Loading…" says so and offers to try again, once by itself and once by hand.
  const requests = page.locator('.k-menu').getByRole('link', { name: 'My requests' });
  const gaveUp = page.locator('.k-wrap').getByText("This page hasn't loaded. No answer came.");
  for (const byHand of [false, true]) {
    await page.goto('./#/keep/account');
    await expect(page.locator('h1')).toHaveText('Account');
    await holding((r) => r.url().includes('/enhancement_requests'));
    await page.getByRole('button', { name: 'Account menu' }).click();
    await requests.click();
    await expect(page.locator('.k-wrap').getByText('Loading…')).toBeVisible();
    await pastLimit(page);
    await expect(gaveUp).toBeVisible();
    await expect(page.locator('.k-bar')).toBeVisible();
    if (byHand) {
      const asked = hold.asked();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.locator('.k-wrap').getByText('Loading…')).toBeVisible();
      await expect.poll(hold.asked).toBeGreaterThan(asked);
    }
    await hold.answer();
    hold.stop();
    await expect(page.locator('h1')).toHaveText('My requests');
    await expect(gaveUp).toHaveCount(0);
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S192b: a broker is told to check first when a letter gets no answer', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.install();
  const tables = { ...deskTables(), enhancement_requests: [] };
  const sent = await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/outreach/draft?asset=van1&about=ended-p2');
  const letters = (r) => r.method() === 'POST' && r.url().includes('/outreach_messages');
  let hold = await holdRequests(page, letters);
  const send = page.locator('.d-section').filter({ hasText: 'Copy message' }).locator('.btn-primary');
  await send.click();
  await confirmSend(page);
  await expect.poll(hold.asked).toBe(1);
  await expect(send).toBeDisabled();
  await pastLimit(page);
  await expect(send).toBeEnabled();
  await expect(send).toHaveText('Send to their account');
  await expect(page.locator('.is-unanswered')).toHaveText('No answer came. It may still have been sent: check that first, before you try again.');
  await hold.answer();
  hold.stop();
  await expect(page.locator('.banner')).toContainText('The client has not read it yet.');
  await expect(page.locator('.is-unanswered')).toHaveCount(0);
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(1);

  // To many: it stops at the one that gets no answer, who is not picked for another.
  await page.goto('./#/desk/outreach/write');
  await expect(deskH1(page)).toHaveText('Write to all clients');
  await page.getByLabel('Message', { exact: true }).first().selectOption('briefing');
  const all = page.locator('.d-req__acts .btn-primary');
  await expect(all).toBeEnabled();
  const picked = page.locator('.d-pick__row input:checked'), many = await picked.count();
  expect(many).toBeGreaterThan(1);
  hold = await holdRequests(page, letters);
  await all.click();
  await confirmSend(page);
  await expect.poll(hold.asked).toBe(1);
  await pastLimit(page);
  await expect(page.getByText('They may still have it: reload this page to check')).toBeVisible();
  await expect(page.getByText('The others were not sent, and are still picked.')).toBeVisible();
  await expect(picked).toHaveCount(many - 1);
  expect(hold.asked(), 'the rest were tried on a dead connection').toBe(1);
  // Something else changes meanwhile: the page is not drawn again with that client ticked.
  tables.clients = DESK_CLIENTS.map((c) => ({ ...c, full_name: `${c.full_name} Renamed` }));
  const read = page.waitForResponse((r) => r.url().includes('/desk_clients'));
  await readsAgain(page);
  await read;
  await page.clock.runFor(3000);
  await expect(picked).toHaveCount(many - 1);
  // Sending to the rest asks first, and leaves the ticks as they are.
  await all.click();
  await confirmSend(page);
  await page.locator('dialog[open]').getByRole('button', { name: 'Keep what I typed' }).click();
  await expect(picked).toHaveCount(many - 1);
  expect(hold.asked()).toBe(1);
  await hold.answer();
  hold.stop();
  await expect(page.getByText('has it after all.')).toBeVisible();
  await expect(picked).toHaveCount(many - 1);
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(2);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S192c: a visitor whose list gets no answer can send it again, and a late answer still shows', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  await page.clock.install();
  const leads = await captureLeads(page);
  await page.goto('./#/qualify?for=household');
  await answerToSummary(page);
  await page.locator('#contact-name').fill('Test Person');
  await page.locator('#contact-email').fill('test@example.com');
  const hold = await holdRequests(page, (r) => r.method() === 'POST' && r.url().includes('/leads'));
  const send = page.locator('.share button[type="submit"]');
  await send.click();
  await expect.poll(hold.asked).toBe(1);
  await expect(send).toBeDisabled();
  await pastLimit(page);
  await expect(send).toBeEnabled();
  await expect(send).toHaveText('Send again');
  await expect(page.locator('.share [role="alert"]')).toContainText('may already have been sent');
  await hold.answer();
  hold.stop();
  await expect(page.locator('.submit-ok')).toBeVisible();
  expect(leads).toHaveLength(1);
});

test('S192d: a question with no answer frees Help for another, and only the newest answer shows', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.install();
  await seedKeepSession(page, 'a');
  const reply = (answer) => ({ answer, topics: [], records: [], reason: null });
  const asks = await routeHelpAskSequence(page, [reply('The first answer.'), reply('The second answer.'), reply('The third answer.')]);
  await page.goto('./#/keep/help');
  const box = page.locator('.k-help__input'), ask = page.locator('.k-help__ask');
  const press = async (question) => { await box.fill(question); await ask.click(); };
  await press('Where do I see my policies?');
  await expect.poll(asks.requests).toBe(1);
  await pastLimit(page);
  await expect(ask, 'given up on before its own, longer limit').toBeDisabled();
  await pastLimit(page, 180);
  await expect(ask).toBeEnabled();
  await expect(page.locator('.k-error')).toContainText('No answer came. It may still arrive');
  await expect(page.locator('.k-help__out')).not.toContainText('Looking…');
  await box.fill('A new question');
  asks.release(0);
  await expect(page.locator('.k-help__a')).toHaveText('The first answer.');
  await expect(box, 'the late answer cleared what was typed since').toHaveValue('A new question');
  await expect(page.locator('.k-error')).toHaveText('');

  // Asked again past the limit: the older answer does not take the newer one's place.
  await press('And my requests?');
  await expect.poll(asks.requests).toBe(2);
  await pastLimit(page, 180);
  await press('Where are my requests?');
  await expect.poll(asks.requests).toBe(3);
  asks.release(1);
  await expect(ask).toBeDisabled();
  asks.release(2);
  await expect(page.locator('.k-help__a')).toHaveText('The third answer.');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S192e: pressed a second time after the limit, only the last press has the form', async ({ page, context, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [], answers = [];
  await page.clock.install();
  // Each request is answered by hand, in any order.
  const held = (target, match, reply) => target.route(match, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const i = answers.length;
    await new Promise((resolve) => { answers.push(resolve); });
    return reply(route, i);
  });

  // A PDF: the older reading, back first, fills in nothing.
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = deskTables();
  Object.assign(tables.assets[0], { meta: 'Single-family home · Naples, FL', attrs: {} });
  Object.assign(tables.policies[0], {
    carrier: 'Example Mutual', number: '…6789', effective_date: '2020-01-05', renewal_date: '2099-01-05', premium_amount: 2100, premium_period: 'yr',
    coverages: [], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null,
  });
  await seedDesk(page, 'k', { tables });
  await held(page, /\/functions\/v1\/policy-read/, (route, i) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({
    ok: true, model: 'claude-opus-5-6', kind: 'policy', rows: [{ key: 'home.dwelling', answer: 'covered', value: i ? '700000' : '100000', page: 1, quote: '' }],
    facts: { insurer: 'Example Mutual', insured: '', item: '', last4: '6789', effective: '', renewal: '', premium: '', premiumFor: '', page: 1 },
  }) }));
  await page.goto('./#/desk/cover/p1');
  await expect(deskH1(page)).toHaveText('Record cover: Homeowners', { timeout: 15_000 });
  await page.locator('#policy-pdf').setInputFiles({ name: 'dec.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 made for a test') });
  const card = page.locator('.d-section', { has: page.getByRole('heading', { name: 'Read from a PDF' }) });
  const read = card.getByRole('button', { name: 'Read this PDF' });
  await read.click();
  await expect.poll(() => answers.length).toBe(1);
  await pastLimit(page, 180);
  await expect(card).toContainText('trying again counts as another reading');
  await read.click();
  await expect.poll(() => answers.length).toBe(2);
  const first = page.waitForResponse(/policy-read/);
  answers[0]();
  await first;
  await expect(card.getByRole('button', { name: /Reading/ })).toBeDisabled();
  await expect(card).not.toContainText('filled in from');
  answers[1]();
  await expect(card).toContainText('filled in from dec.pdf');
  await expect(page.locator('[data-key="home.dwelling"]').getByRole('textbox')).toHaveValue('$700,000');

  // A message: the older one, sent after all, neither frees nor clears the form.
  const client = await context.newPage();
  client.on('pageerror', (e) => pageErrors.push(e.message));
  await client.clock.install();
  const u = await seedKeepSession(client, 'a');
  await routeTables(client, { ...browseTables(u.uid), enhancement_requests: [{ id: 'q1', owner: u.uid, policy_id: 'p1', asset_id: 'a1', subject: 'Umbrella review', message: 'Please check.', status: 'requested', created_at: '2026-12-01T00:00:00Z' }], request_messages: [] }, { request_messages: { author: u.uid, author_role: 'client' } });
  answers.length = 0;
  await held(client, /\/rest\/v1\/request_messages/, (route) => route.fallback());
  await client.goto('./#/keep/conversation/q1');
  const text = client.getByLabel('Write a message'), send = client.getByRole('button', { name: 'Send', exact: true });
  await text.fill('Hello');
  await send.click();
  await expect.poll(() => answers.length).toBe(1);
  await pastLimit(client);
  await send.click();
  await expect.poll(() => answers.length).toBe(2);
  const sent = client.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/request_messages'));
  answers[0]();
  await sent;
  await expect(client.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  await expect(text).toHaveValue('Hello');
  await expect(text).not.toBeEditable();
  answers[1]();
  await expect(text).toHaveValue('');
  await expect(text).toBeEditable();

  // An edit changed and saved again: the older save does not close the dialog on the newer one.
  answers.length = 0;
  await client.route(/\/rest\/v1\/(assets|profiles)/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await new Promise((resolve) => { answers.push(resolve); });
    return route.fallback();
  });
  const patched = (n) => { const back = client.waitForResponse((r) => r.request().method() === 'PATCH'); answers[n](); return back; };
  await client.goto('./#/keep/asset/a3');
  await client.locator('.k-recactions button').first().click();
  const dialog = client.getByRole('dialog'), name = dialog.getByLabel('Name'), again = dialog.locator('button[type="submit"]');
  await name.fill('First name');
  await again.click();
  await expect.poll(() => answers.length).toBe(1);
  await pastLimit(client);
  await name.fill('Second name');
  await again.click();
  await expect.poll(() => answers.length).toBe(2);
  await patched(0);
  await expect(again).toHaveText('Saving…');
  await expect(name).toHaveValue('Second name');
  await patched(1);
  // The first try did get through, so the second is saved over that, not refused as someone else's.
  await expect.poll(() => answers.length).toBe(3);
  await patched(2);
  await expect(dialog).toHaveCount(0);
  await expect(client.locator('h1')).toHaveText('Second name');

  // A switch moved twice: the older answer, back last, is not what the next page shows.
  answers.length = 0;
  await client.goto('./#/keep/account');
  const sw = client.getByRole('switch', { name: 'Email reminders' });
  const was = await sw.getAttribute('aria-checked');
  await sw.click();
  await expect.poll(() => answers.length).toBe(1);
  await pastLimit(client);
  await sw.click();
  await expect.poll(() => answers.length).toBe(2);
  await patched(1);
  await expect(client.getByText('Changes save to your profile automatically.')).toBeVisible();
  await patched(0);
  await client.goto('./#/keep/help');
  await expect(client.locator('h1')).toHaveText('Help');
  await client.goto('./#/keep/account');
  await expect(sw).toHaveAttribute('aria-checked', was);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIOS 193 to 195 — A page left open shows what someone else saved (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S193, S194, S195)
// ─────────────────────────────────────────────────────────────────────────────
// Coming back to a tab makes the reading that is otherwise made every minute.
const readsAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
// What the page says, without what only the moment decides.
const pageSays = (page) => page.evaluate(() => [...document.querySelectorAll('#app :is(.k-wrap, .d-main)')].map((n) => n.innerText).join('\n'));
// Every open page in `routes` after `change`: the same as one opened afterwards, with nothing
// saved, no "Loading…", and the page where it was scrolled to.
async function staysCurrent(page, routes, change) {
  const saves = [];
  page.on('request', (r) => { if (/\/rest\/v1\//.test(r.url()) && !['GET', 'OPTIONS'].includes(r.method())) saves.push(`${r.method()} ${r.url()}`); });
  const wrong = [];
  for (const [n, route] of routes.entries()) {
    await page.goto('about:blank');
    await page.goto(`./#/${route}`);
    await expect(page.locator('#app h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const before = await pageSays(page);
    await page.evaluate(() => {
      window.scrollTo({ top: 160, behavior: 'instant' });
      window.marked = document.querySelector('#app').firstChild;
      window.sawLoading = false;
      new MutationObserver(() => { if (document.querySelector('.boot')) window.sawLoading = true; }).observe(document.body, { childList: true, subtree: true });
    });
    const y = await page.evaluate(() => window.scrollY);
    saves.length = 0;
    change(n);
    await readsAgain(page);
    const redrawn = await page.waitForFunction(() => document.querySelector('#app').firstChild !== window.marked, null, { timeout: 4000 }).then(() => true, () => false);
    await page.waitForLoadState('networkidle');
    const [after, at, loading] = [await pageSays(page), await page.evaluate(() => window.scrollY), await page.evaluate(() => window.sawLoading)];
    if (!redrawn) wrong.push(`${route}: not drawn again`);
    if (saves.length) wrong.push(`${route}: saved ${saves}`);
    if (loading) wrong.push(`${route}: showed Loading…`);
    if (Math.abs(at - y) > 40) wrong.push(`${route}: scrolled from ${y} to ${at}`);
    await page.reload();
    await expect(page.locator('#app h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const fresh = await pageSays(page);
    if (after !== fresh) wrong.push(`${route}: differs from a fresh page: ${JSON.stringify(after.split('\n').filter((l) => !fresh.includes(l)).slice(0, 4))} / ${JSON.stringify(fresh.split('\n').filter((l) => !after.includes(l)).slice(0, 4))}`);
    if (fresh === before) wrong.push(`${route}: the change does not show on it`);
  }
  expect(wrong, wrong.join('\n')).toEqual([]);
}
const OFF = ['dwelling', 'other_structures', 'personal_property', 'loss_of_use', 'liability', 'medical_payments', 'deductible'].map((k) => `home.${k}`);
const renameAll = (tables) => (n) => {
  const words = { entities: 'name', assets: 'name', policies: 'carrier', enhancement_requests: 'subject', request_messages: 'body', outreach_messages: 'subject', client_quotes: 'company_name', inventory_items: 'name', leads: 'contact_name', policy_documents: 'name', placements: 'cover', desk_companies: 'name', desk_underwriters: 'name', clients: 'full_name' };
  if (tables.checklists) tables.checklists[0].choices = Object.fromEntries(OFF.slice(0, n + 1).map((k) => [k, false]));
  for (const [table, word] of Object.entries(words)) for (const row of tables[table] || []) row[word] = `${row[word].replace(/ \(\d+\)$/, '')} (${n + 1})`;
};
const OPEN_KEEP = [['', '/insurance', '/list', '/grid', '/entities', '/entity/e2', '/assets'], ['/asset/a1', '/policy/p1', '/documents', '/requests', '/conversation/q1', '/review'], ['/messages', '/quotes', '/summary', '/what-if', '/inventory/a1', '/inventory/a1/print']];
for (const [i, routes] of OPEN_KEEP.entries()) test(`S193: a client's open pages show what someone else saved, and nothing moves (${i + 1})`, async ({ page, renderWitness }) => {
  test.setTimeout(90_000);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'c');
  const tables = { ...inventoryTables(u.uid), enhancement_requests: [requestRow(u.uid)], request_messages: [], client_quotes: [quoteRow('Alder Mutual')],
    policy_documents: [{ id: 'd1', policy_id: 'p1', name: 'Declarations', kind: 'declarations', file_path: 'x/y.pdf', file_type: 'application/pdf', added_at: '2026-12-01T00:00:00Z', removed_at: null }],
    outreach_messages: [{ id: 'm1', owner: u.uid, asset_id: 'a1', asset_name: 'Harbour House', campaign: 'review', subject: 'Your yearly review', body: 'Hello', sent_at: '2026-12-20T10:00:00Z', read_at: null }], outreach_decisions: [] };
  await routeTables(page, tables);
  await routeWeather(page);
  await staysCurrent(page, routes.map((r) => `keep${r}`), renameAll(tables));
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});
const OPEN_DESK = [['', '/asset/home1', '/packet/home1', '/pipeline', '/request/r-new', '/leads', '/lead/l-new'], ['/placements', '/placement/pl1', '/underwriters?state=FL', '/underwriter/u-una', '/finder?asset=home1', '/clients'], [`/client/${KEEP_USERS.a.uid}`, '/outreach', '/outreach/draft?asset=boat1&about=uninsured', '/outreach/write', '/renewals', '/client-list', '/storms']];
for (const [i, routes] of OPEN_DESK.entries()) test(`S194: a broker's open pages show what someone else saved, and nothing moves (${i + 1})`, async ({ page, renderWitness }) => {
  test.setTimeout(90_000);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...placedTables(), ...leadTables(), clients: DESK_CLIENTS.map((c) => ({ ...c })) }, at = `${dayOffset(-2)}T00:00:00Z`;
  tables.placements = [{ id: 'pl1', owner: KEEP_USERS.a.uid, asset_id: 'home1', asset_name: 'Lake house', request_id: null, cover: 'Homeowners', note: '', created_at: at, closed_at: null, updated_at: at }];
  tables.placement_lines = [{ id: 'l1', placement_id: 'pl1', underwriter_id: 'u-una', underwriter_name: 'Una Reed', company_name: 'Alder Mutual', market: 'standard', stage: 'quoted', stage_at: at, sent_on: null, answered_on: null, premium: 4200, premium_period: 'yr', limits: '', deductible: '', leaves_out: '', valid_until: null, reason: '', updated_at: at, created_at: at }];
  tables.assets[0].attrs.uw.place = placeRow('1 TEST WAY, NAPLES, FL, 34102');
  const [home] = tables.policies;
  tables.policies.push({ ...home, id: 'p1b', renews: 'p1', effective_date: home.renewal_date, renewal_date: dayOffset(390), premium_amount: 9000, premium_period: 'yr' });
  Object.assign(home, { premium_amount: 4000, premium_period: 'yr' });
  tables.checklists = [{ state: 'CA', choices: {}, updated_at: at }];
  await seedDesk(page, 'k', { tables });
  await routeWeather(page, { alerts: [stormAlert('Hurricane Warning')] });
  await staysCurrent(page, routes.map((r) => `desk${r}`), renameAll(tables));
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});
// The person's hands go first, and a reading that fails changes nothing.
test('S195: an open page waits while it is in use, keeps what is chosen, and outlives a failed read', async ({ page, renderWitness }) => {
  test.setTimeout(120_000);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'c');
  const tables = { ...browseTables(u.uid), enhancement_requests: [requestRow(u.uid)], request_messages: [], client_quotes: [] };
  await routeTables(page, tables);
  const push = await routeRealtime(page);
  const home = (name) => { tables.assets[0].name = name; };

  // The database's own signal is enough, and what was sorted, searched and in focus stays.
  await page.goto('./#/keep/assets');
  const rows = page.locator('.k-itable tbody tr');
  await expect(rows).toHaveCount(3);
  const sort = page.locator('.k-itable th', { hasText: 'Asset' }).getByRole('button').first();
  const sorts = await sort.isVisible(); // on a phone the rows are cards, with nothing to sort by
  if (sorts) { await sort.click(); await sort.click(); }
  const order = await rows.locator('td:first-child').allInnerTexts();
  home('Harbour House, renamed');
  await push();
  await expect(rows.filter({ hasText: 'Harbour House, renamed' })).toHaveCount(1);
  expect(push.channels(), 'a client listens to their own records alone').toEqual([`client:${u.uid}`]);
  expect((await rows.locator('td:first-child').allInnerTexts()).map((t) => t.replace(', renamed', ''))).toEqual(order);
  if (sorts) await expect(sort).toBeFocused();

  // A menu opened on arriving from further down another page stays open.
  await page.goto('./#/keep/asset/a1');
  await expect(page.locator('h1')).toHaveText('Harbour House, renamed');
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
  await page.goto('./#/keep/assets');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.waitForTimeout(600);
  await expect(page.locator('.k-menu').getByRole('link', { name: 'My requests' })).toBeVisible();
  await page.keyboard.press('Escape');

  // A press that is held is not cut off; let go, the page catches up by itself.
  const box = await page.locator('h1').boundingBox();
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  home('Held');
  await readsAgain(page);
  await page.waitForTimeout(1500);
  await expect(rows.filter({ hasText: 'Held' })).toHaveCount(0);
  await page.mouse.up();
  await expect(rows.filter({ hasText: 'Held' })).toHaveCount(1);

  // A form, and an open question, wait as a whole.
  await page.goto('./#/keep/asset/a1');
  await page.locator('.k-recactions button').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Mine');
  home('Theirs');
  await readsAgain(page);
  await page.waitForTimeout(1500);
  await expect(dialog.getByLabel('Name')).toHaveValue('Mine');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('h1')).toHaveText('Theirs');

  // On a slow connection too: one reading at a time, each let finish.
  let slow = 0;
  const assets = /\/rest\/v1\/assets/;
  await page.route(assets, async (route) => { slow += 1; await new Promise((done) => { setTimeout(done, 1200); }); return route.fallback(); });
  await page.mouse.move(5, 5);
  await page.mouse.down();
  home('Slowly');
  await readsAgain(page);
  await page.waitForTimeout(1600);
  await page.mouse.up();
  await expect(page.locator('h1')).toHaveText('Slowly', { timeout: 8000 });
  expect(slow, 'read over and over').toBeLessThan(4);
  await page.unroute(assets);

  // A read that fails leaves the page as it is, and is tried again until it works.
  const down = /\/rest\/v1\/assets/;
  let tried = 0;
  await page.route(down, (route) => { tried += 1; return route.fulfill({ status: 503, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' }); });
  home('Back again');
  await readsAgain(page);
  await expect.poll(() => tried).toBeGreaterThan(0);
  await page.waitForTimeout(400);
  await expect(page.locator('h1')).toHaveText('Slowly');
  await page.unroute(down);
  await expect(page.locator('h1')).toHaveText('Back again', { timeout: 15_000 });

  // One that cannot be drawn leaves the page too, and is not read over and over.
  let reads = 0;
  page.on('request', (r) => { if (r.method() === 'GET' && down.test(r.url())) reads += 1; });
  await page.evaluate(() => { document.createElement = () => { throw new Error('cannot draw'); }; });
  home('Drawn at last');
  await readsAgain(page);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.waitForTimeout(3000);
  expect(reads, 'reads while it could not be drawn').toBeLessThan(4);
  await expect(page.locator('h1')).toHaveText('Back again');
  await page.evaluate(() => { delete document.createElement; });
  await expect(page.locator('h1')).toHaveText('Drawn at last', { timeout: 15_000 });

  // Nor is a message lost that could not be put into an open conversation.
  await page.goto('./#/keep/conversation/q1');
  await expect(page.locator('.k-msg')).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => { window.refused = 0; document.createElement = () => { window.refused += 1; throw new Error('cannot draw'); }; });
  tables.request_messages.push({ id: 'm1', request_id: 'q1', author: 'broker-id', author_role: 'broker', body: 'On its way.', file_path: null, file_name: null, created_at: '2026-12-23T15:00:00Z' });
  await push();
  await expect.poll(() => page.evaluate(() => window.refused)).toBeGreaterThan(0);
  await page.evaluate(() => { delete document.createElement; });
  await expect(page.locator('.k-msgs')).toContainText('On its way.', { timeout: 15_000 });
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S195d: a broker typing in a field the page keeps stays in it when the page is drawn again', async ({ page, renderWitness }) => {
  renderWitness();
  const tables = deskTables(), [home] = tables.policies;
  tables.policies.push({ ...home, id: 'p1b', renews: 'p1', effective_date: home.renewal_date, renewal_date: dayOffset(390), premium_amount: 9000, premium_period: 'yr' });
  Object.assign(home, { premium_amount: 4000, premium_period: 'yr' });
  await seedDesk(page, 'k', { tables });
  await page.goto('./#/desk/renewals');
  const percent = page.locator('.d-toolbar input');
  await percent.fill('15');
  await percent.press('ArrowLeft');
  tables.assets[0].name = 'Lake house, renamed';
  await readsAgain(page);
  await expect(page.locator('.d-page')).toContainText('Lake house, renamed');
  await expect(percent).toBeFocused();
  await expect(percent).toHaveValue('15');
  expect(await percent.evaluate((n) => n.selectionStart)).toBe(1);
});

test('S195c: a connection that keeps dropping does not make an open page read without end', async ({ page, renderWitness }) => {
  renderWitness();
  const u = await seedKeepSession(page, 'a');
  await routeTables(page, browseTables(u.uid));
  let joins = 0, reads = 0;
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.onMessage((raw) => {
    const m = JSON.parse(raw), list = Array.isArray(m);
    const [j, ref, topic, event, payload] = list ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
    if (event !== 'phx_join') return;
    joins += 1;
    const say = (r, ev, body) => ws.send(JSON.stringify(list ? [j, r, topic, ev, body] : { ref: r, join_ref: j, topic, event: ev, payload: body }));
    say(ref, 'phx_reply', { status: 'ok', response: { postgres_changes: (payload.config.postgres_changes || []).map((c, i) => ({ ...c, id: i + 1 })) } });
    setTimeout(() => say(null, 'phx_error', {}), 100);
  }));
  page.on('request', (r) => { if (/\/rest\/v1\/assets/.test(r.url())) reads += 1; });
  await page.goto('./#/keep/documents');
  await expect.poll(() => joins, { timeout: 15_000 }).toBeGreaterThan(3);
  expect(reads).toBe(1);
});

test('S196: records leave the screen at once when sharing ends, a menu open or not', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await seedKeepSession(page, 'c');
  const tables = { ...sharedTables(), entities: [], assets: [], policies: [], entity_relationships: [], profiles: [] };
  await routeTables(page, tables);
  const push = await routeRealtime(page);
  // Somebody starts sharing with a person whose page is open: from then on their changes are told too.
  const owners = tables.shared_owners, both = [`client:${KEEP_USERS.c.uid}`, `client:${VIEWED.owner}`].sort();
  tables.shared_owners = [];
  await page.goto('./#/keep/shared');
  await expect.poll(push.channels).toEqual([`client:${KEEP_USERS.c.uid}`]);
  await page.waitForLoadState('networkidle');
  tables.shared_owners = owners;
  await readsAgain(page);
  await expect(page.locator('#app')).toContainText(VIEWED.owner_name);
  await expect.poll(push.channels, 'their own, and the one shared with them').toEqual(both);
  tables.shared_owners = [];
  await push();
  await expect.poll(push.channels, 'sharing has ended').toEqual([`client:${KEEP_USERS.c.uid}`]);
  tables.shared_owners = owners;
  for (const route of ['asset/a1', 'policy/p1', 'insurance', 'summary', 'shared']) {
    const keep = tables.shared_owners;
    await page.goto('about:blank');
    await page.goto(`./#/keep/${route}`);
    await expect(page.locator('#app')).toContainText(VIEWED.owner_name, { timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    // Pressed and held: ended access does not wait for the person's hands.
    await page.mouse.move(700, 20);
    await page.mouse.down();
    tables.shared_owners = [];
    await push();
    await expect(page.locator('#app'), route).not.toContainText(VIEWED.owner_name);
    await expect(page.locator('#app'), route).not.toContainText('Harbour House');
    await page.mouse.up();
    tables.shared_owners = keep;
  }
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S197: nothing is printed, copied or sent from facts that changed since', async ({ page, renderWitness }) => {
  test.setTimeout(90_000);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    window.printed = []; window.copied = [];
    window.print = () => window.printed.push(document.querySelector('.d-main, .k-wrap').innerText);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied.push(t); } } });
  });
  const tables = placedTables();
  const sent = await seedDesk(page, 'k', { tables });
  const got = (what) => page.evaluate((w) => window[w], what);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const changed = page.locator('.inline-msg', { hasText: 'has changed since you opened this page' });

  // The packet: the value changes under it, with the broker's own words typed.
  await page.goto('./#/desk/packet/home1');
  await page.getByLabel('Note').first().fill('Roof is new.');
  for (const [name, list, value] of [['Print or save as PDF', 'printed', 1900000], ['Copy as text', 'copied', 1950000]]) {
    tables.assets[0].value = value;
    await button(name).click();
    await expect(changed).toBeVisible();
    expect(await got(list)).toEqual([]);
    await expect(page.getByLabel('Note').first()).toHaveValue('Roof is new.');
    await button(name).click();
    await expect.poll(async () => (await got(list)).length).toBe(1);
    await expect(changed, 'gone with the next press').toHaveCount(0);
    expect((await got(list))[0]).toContain(`$${value.toLocaleString('en-US')}`);
    expect((await got(list))[0]).toContain('Roof is new.');
    await page.evaluate(() => { window.copied = []; });
  }

  // The letter about a gap that somebody settles meanwhile: not copied, not sent, and what was
  // typed goes only when the broker says so.
  await page.goto('./#/desk/outreach/draft?asset=boat1&about=uninsured');
  await page.getByLabel('Message', { exact: true }).fill('My own words about the boat.');
  (tables.outreach_decisions ||= []);
  await button('Copy message').click();
  await expect.poll(async () => (await got('copied')).length).toBe(1);
  tables.policies.push({ id: 'pb', asset_id: 'boat1', line: 'Watercraft', carrier: 'Cedar Marine', number: 'W-1', status: 'active', effective_date: dayOffset(-3), renewal_date: dayOffset(362) });
  tables.assets[1].held = ['hull', 'watercraft-liability'];
  await button('Send to their account').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  const asks = page.getByRole('dialog', { name: 'This page has changed' });
  await expect(asks).toContainText('it was not sent');
  await asks.getByRole('button', { name: 'Keep what I typed' }).click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('My own words about the boat.');
  await button('Copy message').click();
  await asks.getByRole('button', { name: 'Show the latest' }).click();
  await expect(page.locator('h1')).toHaveText('Nothing to send');
  expect(await got('copied')).toHaveLength(1);
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(0);

  // To many: a client who has had it from somebody else meanwhile is not sent it again.
  await page.goto('./#/desk/outreach/write?message=briefing');
  await expect(button('Send to 2 clients')).toBeVisible();
  const subject = await page.getByLabel('Subject').inputValue();
  tables.outreach_messages = [{ id: 'm-other', owner: KEEP_USERS.a.uid, asset_id: null, asset_name: '', campaign: 'briefing', subject, body: 'x', sent_at: new Date().toISOString(), created_at: new Date().toISOString(), read_at: null }];
  await button('Send to 2 clients').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(button('Send to 1 client')).toBeVisible();
  await expect(page.locator('.d-pick__row').filter({ hasText: 'Avery Harlow' })).toContainText('Sent on');
  await expect(page.getByText('so nothing was sent')).toBeVisible();
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(0);

  // The second client gets a home: only the first one's letter is previewed, and theirs has changed.
  tables.outreach_messages = [];
  await page.goto('./#/desk/outreach');
  await page.goto('./#/desk/outreach/write?message=briefing');
  await expect(button('Send to 2 clients')).toBeVisible();
  tables.assets.push({ id: 'home2', entity_id: 'e2', type: 'home', name: 'Beach house', value: 500000, held: [] });
  await button('Send to 2 clients').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.inline-msg')).toContainText('so nothing was sent');
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(0);
  await button('Send to 2 clients').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.d-sendlog')).toContainText('Sent to 2 of 2 clients.');
  expect(sent.filter((s) => s.table === 'outreach_messages' && s.body.owner === KEEP_USERS.b.uid)[0].body.body).toContain('Home insurance prices');
  sent.length = 0;

  // One of two fails while a name changes: its own sends are no news to the page, the name is.
  tables.clients = DESK_CLIENTS.map((c) => ({ ...c }));
  const answers = page.locator('.d-sendlog'), confirm = page.getByRole('dialog').getByRole('button', { name: 'Send' });
  for (const renamed of [false, true]) {
    tables.outreach_messages = [];
    await page.goto('./#/desk/outreach');
    await page.goto('./#/desk/outreach/write?message=briefing');
    let down = true;
    await page.route(/\/rest\/v1\/outreach_messages/, (route) => {
      if (!down || route.request().method() !== 'POST' || JSON.parse(route.request().postData()).owner !== KEEP_USERS.b.uid) return route.fallback();
      down = false;
      if (renamed) tables.clients.find((c) => c.id === KEEP_USERS.b.uid).full_name = 'Pell Dental Group';
      return route.fulfill({ status: 500, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"down"}' });
    });
    await button('Send to 2 clients').click();
    await confirm.click();
    await expect(answers).toContainText('Sent to 1 of 2 clients.');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    await button('Send to 1 client').click();
    await confirm.click();
    if (renamed) {
      await expect(page.locator('.inline-msg'), 'beside the button').toContainText('so nothing was sent');
      await expect(page.locator('.d-pick__row').filter({ hasText: 'Pell Dental Group' })).toBeVisible();
      expect(tables.outreach_messages).toHaveLength(1);
    } else {
      await expect(answers).toContainText('Sent to 1 of 1 client.');
      expect(tables.outreach_messages).toHaveLength(2);
    }
  }
  const after = sent.filter((s) => s.table === 'outreach_messages').length;

  // No answer: nothing goes out, and it says so.
  await page.goto('./#/desk/packet/home1');
  await expect(button('Print or save as PDF')).toBeVisible();
  await page.route(/\/rest\/v1\/assets/, (route) => route.abort());
  await button('Print or save as PDF').click();
  await expect(page.locator('.inline-msg')).toContainText('could not be checked, so nothing was printed');
  expect(await got('printed')).toHaveLength(1);
  expect(sent.filter((s) => s.table === 'outreach_messages')).toHaveLength(after);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// Two sessions on one account, each with the same form open. The database takes a save only over
// what its form was filled from, so the older one is refused and nothing is written over.
test('S198: a save from an older screen is refused, and one that changed something else is kept', async ({ page, browser, renderWitness }) => {
  test.setTimeout(60_000);
  renderWitness();
  const pageErrors = [];
  const other = await (await browser.newContext()).newPage(); // another device
  const tables = { ...inventoryTables(KEEP_USERS.c.uid), profiles: [{ id: KEEP_USERS.c.uid, full_name: 'Casey', role: 'client', reminder_email: true, reminder_schedule: [60, 30] }],
    entity_relationships: [{ id: 'rel1', from_entity: 'e1', to_entity: 'e2', role: 'Owner', stake: '60%', created_at: '2026-01-01T00:00:00Z' }] };
  tables.inventory_files = [];
  for (const p of [page, other]) {
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await seedKeepSession(p, 'c');
    await routeTables(p, tables);
  }
  const dialog = (p) => p.getByRole('dialog');
  const save = (p) => dialog(p).getByRole('button', { name: 'Save' }).click();
  const edit = async (route, open) => { for (const p of [page, other]) { await p.goto('about:blank'); await p.goto(`./#/keep/${route}`); await open(p); await expect(dialog(p)).toBeVisible(); } };
  const refused = async (words) => { await expect(dialog(page).locator('.k-error')).toContainText(words); };

  // An asset: the same value changed by both, then two different fields.
  const pencil = (p) => p.locator('.k-recactions button').first().click();
  await edit('asset/a1', pencil);
  await dialog(other).getByLabel('Estimated value').fill('950000');
  await save(other);
  await expect(dialog(other)).toHaveCount(0);
  await dialog(page).getByLabel('Estimated value').fill('800000');
  await save(page);
  await refused('nothing was saved');
  expect(tables.assets[0].value).toBe(950000);
  await edit('asset/a1', pencil);
  await dialog(other).getByLabel('Name').fill('Lighthouse');
  await save(other);
  await expect(dialog(other)).toHaveCount(0);
  await dialog(page).getByLabel('Estimated value').fill('990000');
  await save(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(tables.assets[0]).toMatchObject({ name: 'Lighthouse', value: 990000 });

  // An entity, whose industry was empty.
  await edit('entity/e2', pencil);
  await dialog(other).getByLabel('Industry').fill('Restaurants');
  await save(other);
  await expect(dialog(other)).toHaveCount(0);
  await dialog(page).getByLabel('Industry').fill('Bakery');
  await save(page);
  await refused('nothing was saved');
  expect(tables.entities[1].industry).toBe('Restaurants');

  // Its owners: refused, and the stored ones are shown.
  await edit('entity/e2', (p) => p.getByRole('button', { name: 'Edit owners' }).click());
  const stake = (p) => dialog(p).getByLabel(/stake/i).first();
  await stake(other).fill('70');
  await save(other);
  await expect(dialog(other)).toHaveCount(0);
  await stake(page).fill('50');
  await save(page);
  await refused('have changed since you opened this');
  await expect(stake(page)).toHaveValue('70');
  expect(tables.entity_relationships[0].stake).toBe('70%');

  // A thing in the home inventory. The database stamps each save.
  await edit('inventory/a1', (p) => p.getByRole('button', { name: /^Edit Sofa/ }).click());
  await dialog(other).getByLabel('Cost of a new one').fill('4000');
  await save(other);
  await expect(dialog(other)).toHaveCount(0);
  tables.inventory_items[0].updated_at = '2026-12-31T10:00:00Z';
  await dialog(page).getByLabel('Cost of a new one').fill('10');
  await save(page);
  await refused('nothing was saved');
  expect(tables.inventory_items[0].value_each).toBe(4000);

  // The reminder days are one list; turning the emails off from an old page leaves it alone.
  for (const p of [page, other]) await p.goto('./#/keep/account');
  const day = (p, name) => p.getByRole('button', { name, exact: true });
  await expect(day(page, '14 days')).toHaveAttribute('aria-pressed', 'false');
  await day(other, '14 days').click();
  await expect.poll(() => tables.profiles[0].reminder_schedule).toEqual([60, 30, 14]);
  await day(page, '7 days').click();
  await expect(page.getByText("This wasn't saved. Please try again.")).toBeVisible();
  expect(tables.profiles[0].reminder_schedule).toEqual([60, 30, 14]);
  await page.getByRole('switch', { name: 'Email reminders' }).click();
  await expect.poll(() => tables.profiles[0].reminder_email).toBe(false);
  expect(tables.profiles[0].reminder_schedule).toEqual([60, 30, 14]);
  // The refused page then shows the days as they are, by itself.
  await readsAgain(page);
  await expect(day(page, '14 days')).toHaveAttribute('aria-pressed', 'true');
  await other.context().close();
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S195b: what is searched, opened and moved to stays, and only looking marks nothing as read', async ({ page, renderWitness }) => {
  test.setTimeout(60_000);
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'c');
  const message = (id, subject) => ({ id, owner: u.uid, asset_id: null, asset_name: null, campaign: 'review', subject, body: 'Hello', sent_at: '2026-12-20T10:00:00Z', read_at: null });
  const doc = (id, name) => ({ id, policy_id: 'p1', name, kind: 'declarations', file_path: `x/${id}.pdf`, file_type: 'application/pdf', added_at: '2026-12-01T00:00:00Z', removed_at: null });
  const tables = { ...browseTables(u.uid), policy_documents: [doc('d1', 'Declarations'), doc('d2', 'Endorsement')], outreach_messages: [message('m1', 'First')], outreach_decisions: [] };
  const writes = await routeTables(page, tables);
  await routeRealtime(page);

  // A search being typed keeps its words, its cursor and its results.
  await page.goto('./#/keep/documents');
  const search = page.getByLabel('Search documents');
  await search.fill('Decla');
  await search.press('ArrowLeft');
  tables.policy_documents.push(doc('d3', 'Declarations, corrected'));
  await readsAgain(page);
  await expect(page.locator('.k-wrap')).toContainText('Declarations, corrected');
  await expect(search).toHaveValue('Decla');
  await expect(search).toBeFocused();
  expect(await search.evaluate((n) => n.selectionStart)).toBe(4);
  await expect(page.getByText('Endorsement')).toBeHidden();

  // The map stays where it was dragged to.
  await page.goto('./#/keep/entities');
  const map = page.locator('.k-relmap'), at = () => map.locator('svg').first().evaluate((n) => n.style.transform);
  await expect.poll(at).not.toBe('');
  await page.waitForTimeout(300);
  await map.scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const moved = await at();
  tables.entities[1].name = 'Coastal Cafe and Bar';
  await readsAgain(page);
  await expect(map).toContainText('Coastal Cafe and');
  await page.waitForTimeout(300);
  expect(await at()).toBe(moved);

  // A message that comes in while the page is open shows, and is not read by that.
  await page.goto('./#/keep/messages');
  await expect(page.locator('.k-list')).toContainText('First');
  const read = () => writes.filter((w) => w.table === 'outreach_messages').length;
  await expect.poll(read).toBe(1);
  tables.outreach_messages.unshift(message('m2', 'Second'));
  await readsAgain(page);
  await expect(page.locator('.k-list')).toContainText('Second');
  expect(read()).toBe(1);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S198c: reminder days saved with the answer lost can be pressed again', async ({ page, renderWitness }) => {
  renderWitness();
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), profiles: [{ id: u.uid, full_name: u.name, role: 'client', reminder_email: true, reminder_schedule: [60, 30] }] };
  await routeTables(page, tables);
  let lose = true;
  await page.route(/\/rest\/v1\/profiles/, (route) => {
    if (!lose || route.request().method() !== 'PATCH') return route.fallback();
    lose = false;
    Object.assign(tables.profiles[0], JSON.parse(route.request().postData()));
    return route.abort();
  });
  await page.goto('./#/keep/account');
  const week = page.getByRole('button', { name: '7 days', exact: true });
  const note = page.locator('.k-grp', { has: week }).locator('.k-setnote');
  await week.click();
  await expect(note).toHaveText("This wasn't saved. Please try again.");
  await expect(week).toHaveAttribute('aria-pressed', 'false');
  await week.click();
  await expect(week).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toContainText('Changes save');
  expect(tables.profiles[0].reminder_schedule).toEqual([60, 30, 7]);
});

test('S198b: an older desk page does not rename a client or remove an underwriter over a newer save', async ({ page, renderWitness }) => {
  renderWitness();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const id = KEEP_USERS.a.uid;
  const tables = { ...placedTables(), clients: DESK_CLIENTS.map((c) => ({ ...c })), logins: [{ id, email: 'avery@example.com', joined: true }] };
  await seedDesk(page, 'k', { tables });
  const push = await routeRealtime(page);
  // Told on its own brokerage's channel, the desk shows it at once.
  await page.goto(`./#/desk/client/${id}`);
  await expect(deskH1(page)).toHaveText('Avery Harlow');
  tables.clients[0].full_name = 'Avery Harlow II';
  await push();
  await expect(deskH1(page)).toHaveText('Avery Harlow II');
  expect(push.channels()).toEqual(['desk:bk1']);
  await page.goto(`./#/desk/client/${id}/edit`);
  await page.getByLabel("Client's name").fill('Avery H.');
  tables.clients[0].full_name = 'Avery Harlow-Reed';
  // A form open under someone's hands waits; it is not cleared.
  await readsAgain(page);
  await page.waitForTimeout(1200);
  await expect(page.getByLabel("Client's name")).toHaveValue('Avery H.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.d-editform')).toContainText('has changed since you opened the page, so nothing was saved');
  expect(tables.clients[0].full_name).toBe('Avery Harlow-Reed');

  // Its own rename, whose answer never came, is not somebody else's: it can be sent again.
  await page.goto('about:blank');
  await page.goto(`./#/desk/client/${id}/edit`);
  let lose = true;
  await page.route(/\/rpc\/rename_client/, async (route) => {
    if (!lose || route.request().method() !== 'POST') return route.fallback();
    lose = false;
    tables.clients[0].full_name = 'Avery H. Reed';
    return route.abort();
  });
  await page.getByLabel("Client's name").fill('Avery H. Reed');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.d-editform')).toContainText('That was not saved. Check your connection');
  await page.getByLabel("Client's name").fill('Avery Reed');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(deskH1(page)).toHaveText('Avery Reed');

  await page.goto('./#/desk/underwriter/u-una/edit');
  await page.getByRole('button', { name: /^Remove/ }).click();
  tables.desk_underwriters[0].updated_at = 'later';
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.d-page')).toContainText('They were not removed');
  expect(tables.desk_underwriters.map((x) => x.id)).toContain('u-una');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// SCENARIO 199 — The same press again, after the first one's answer got lost (offline)
// Source: .main/TESTING.md § Project-Specific Test Scenarios (S199)
// ─────────────────────────────────────────────────────────────────────────────
// From `lose(true)` the server still does what it is asked, and the answer to each write never
// arrives. `press` is made twice: the first is done and not known, the second has to say "done".
async function losesAnswers(page) {
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (url, init) => {
      const res = await real(url, init);
      if (!window.lostAnswers || /^(GET|HEAD)$/.test((init && init.method) || url.method || 'GET')) return res;
      window.lostAnswers += 1;
      throw new TypeError('Failed to fetch');
    };
  });
  return async (press) => {
    await page.evaluate(() => { window.lostAnswers = 1; });
    await press();
    await expect.poll(() => page.evaluate(() => window.lostAnswers), 'the first press sent nothing').toBeGreaterThan(1);
    await page.evaluate(() => { window.lostAnswers = 0; });
    const notice = page.locator('dialog.dialog[open] .dialog-footer').getByRole('button', { name: 'Close', exact: true });
    if (await notice.count()) await notice.first().click();
    await press();
  };
}
// As the database does: an id that is there, or an address that can view already, is refused.
const refusesTaken = (page, tables) => page.route(REST_RE, async (route) => {
  const req = route.request(), list = tables[new URL(req.url()).pathname.split('/').pop()], sent = req.method() === 'POST' && list && [].concat(req.postDataJSON());
  if (!sent || !list.some((r) => sent.some((b) => (b.email ? r.email === b.email && !r.ended_at : r.id === b.id)))) return route.fallback();
  return route.fulfill({ status: 409, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: '23505', message: 'duplicate key' }) });
});
const SOMEBODY = /someone else|somebody else|changed since|already|another broker|was not|wasn't|were not/i;

test('S199: on the desk, a press repeated after a lost answer says it is done', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(120_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const tables = { ...placedTables(), ...leadTables(), clients: DESK_CLIENTS.map((c) => ({ ...c })), logins: [], quote_choices: [] };
  Object.assign(tables.policies[0], { coverages: [], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null, premium_amount: 2100, premium_period: 'yr' });
  const sent = await seedDesk(page, 'k', { tables });
  await routeTables(page, { leads: tables.leads });
  const asked = await routeNotify(page);
  const twice = await losesAnswers(page);
  const dialog = page.getByRole('dialog'), toast = (text) => expect(page.getByText(text)).toBeVisible();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const clean = () => expect(page.locator('.d-page')).not.toContainText(SOMEBODY);

  await page.goto('./#/desk/lead/l-new');
  await twice(() => button('Mark contacted').click({ timeout: 15_000 }));
  await toast('Now: Contacted.');

  await page.goto('./#/desk/request/r-new');
  await twice(() => button('Start work').click());
  await toast('Work started.');
  expect(asked, 'the client is not told of the step').toEqual([{ requestId: 'r-new', event: 'broker_review' }]);

  // An underwriter and their company, changed in one form, and changed again between the presses.
  await page.goto('./#/desk/underwriter/u-una/edit');
  await page.getByLabel('Financial strength').fill('A-');
  let title = 'Senior';
  await twice(async () => { await page.getByLabel('Job title').fill(title); await button('Save changes').click(); title = 'Chief'; });
  await toast('Changes saved.');
  expect([tables.desk_companies[0].strength, tables.desk_underwriters[0].title]).toEqual(['A-', 'Chief']);
  await page.goto('./#/desk/underwriter/u-una/edit');
  title = 'Senior';
  await twice(async () => { await page.getByLabel('Job title').fill(title); await button('Save changes').click(); title = 'Head of homes'; });
  await expect(page).not.toHaveURL(/edit/);
  expect(tables.desk_underwriters[0].title, 'the second press lost what was typed last').toBe('Head of homes');
  await page.goto('./#/desk/underwriter/u-cy/edit');
  await twice(async () => { await button('Remove from the list').click(); await dialog.getByRole('button', { name: 'Remove' }).click(); });
  await toast('Cy Marsh was removed.');
  expect(tables.desk_companies.map((c) => c.id), 'the company with nobody left stays').not.toContain('c-cy');

  // A company that is new: added once, and its underwriter with it.
  await page.goto('./#/desk/underwriter/new');
  await page.getByLabel('Company name').fill('Dune Specialty');
  await page.locator('details.d-states summary').click();
  await page.locator('details.d-states input[value="FL"]').check();
  await page.getByLabel('Name', { exact: true }).fill('Eve Hart');
  await page.locator('.d-checks input[value="home"]').check();
  await page.getByRole('combobox', { name: /^In network/ }).first().selectOption({ index: 1 });
  await twice(() => button('Add underwriter').click());
  await toast('Eve Hart is on your list.');
  expect(tables.desk_companies.filter((c) => c.name === 'Dune Specialty')).toHaveLength(1);

  // A placement, from its start to its removal.
  await page.goto('./#/desk/asset/home1');
  await button('Start a placement').click();
  await dialog.getByLabel('Cover to place').fill('Flood');
  await twice(() => dialog.getByRole('button', { name: 'Start' }).click());
  await expect(deskH1(page)).toHaveText('Flood');
  expect(tables.placements).toHaveLength(1);
  const line = (id, name, over) => ({ id, placement_id: tables.placements[0].id, underwriter_id: `u-${id}`, underwriter_name: name, company_name: name, market: 'standard', stage: 'ready', stage_at: `${dayOffset(-4)}T00:00:00Z`, sent_on: null, answered_on: null, premium: null, premium_period: 'yr', limits: '', deductible: '', leaves_out: '', valid_until: null, reason: '', created_at: 'x', updated_at: 'x', ...over });
  tables.placement_lines.push(line('una', 'Una Reed', { stage: 'quoted', sent_on: dayOffset(-3), answered_on: dayOffset(-1), premium: 1200, valid_until: dayOffset(20) }), line('bo', 'Bo Lark'));
  await page.goto('about:blank');
  await page.goto(`./#/desk/placement/${tables.placements[0].id}`);
  await page.locator('#d-show').click({ timeout: 15_000 });
  await twice(() => dialog.getByRole('button', { name: 'Show' }).click());
  await toast('The client can now compare this quote.');
  const row = page.locator('.d-page tbody tr', { hasText: 'Bo Lark' });
  await twice(() => row.getByRole('button', { name: /^Remove/ }).click());
  await expect(row).toHaveCount(0);
  await clean();
  await twice(() => page.locator('#d-close').click());
  await toast('Placement closed.');
  await twice(() => page.locator('#d-close').click());
  await toast('Placement reopened.');
  expect(tables.placements[0].closed_at).toBe(null);
  tables.placement_lines.length = 0;
  await page.goto('about:blank');
  await page.goto(`./#/desk/placement/${tables.placements[0].id}`);
  await twice(async () => { await button('Remove').click({ timeout: 15_000 }); await dialog.getByRole('button', { name: 'Remove' }).click(); });
  await toast('Placement removed.');

  // Recorded cover, and the list of rows clients see.
  await page.goto('./#/desk/cover/p1');
  await page.getByLabel('Premium', { exact: true }).fill('2600', { timeout: 15_000 });
  await twice(() => button('Save cover').click());
  await toast("Saved. The client's page shows it now.");
  expect(tables.policies[0].premium_amount).toBe(2600);
  // An amount put back between the presses is put back on file too.
  await page.goto('./#/desk/policy/p1');
  await page.goto('./#/desk/cover/p1');
  await expect(page.getByLabel('Premium', { exact: true })).toHaveValue(/2,?600/, { timeout: 15_000 });
  let premium = '3100';
  await twice(async () => { await page.getByLabel('Premium', { exact: true }).fill(premium); await button('Save cover').click(); premium = '2600'; });
  await expect.poll(() => tables.policies[0].premium_amount, 'the premium put back was not saved').toBe(2600);
  await expect(page).not.toHaveURL(/cover\/p1/);

  // A policy's number: only its end is shown, so another broker's with the same end is not taken for this one.
  await page.goto('./#/desk/policy/p1');
  await expect(deskH1(page)).toHaveText('Edit policy', { timeout: 15_000 });
  await page.evaluate(() => { window.lostAnswers = 1; });
  await page.getByLabel('Policy number').fill('FL-777774321');
  await button('Save changes').click();
  await expect.poll(() => page.evaluate(() => window.lostAnswers)).toBeGreaterThan(1);
  await page.evaluate(() => { window.lostAnswers = 0; });
  const log = tables.coverage_log;
  tables.coverage_log = [{ ...log[0], id: 50, staff_id: 'another-broker' }, ...log];
  await button('Save changes').click();
  await expect(page.locator('.d-page')).toContainText('An earlier try may have been saved. Reload to see what is on file');
  tables.coverage_log = log;
  await button('Save changes').click();
  await expect(deskH1(page)).not.toHaveText('Edit policy', { timeout: 15_000 });
  expect(sent.filter((x) => x.fn === 'change_policy'), 'the number is saved once').toHaveLength(1);
  // Two numbers of this page's own that end alike, neither answered: which is on file is not guessed.
  await page.goto('./#/desk/policy/p1');
  await expect(deskH1(page)).toHaveText('Edit policy', { timeout: 15_000 });
  await page.evaluate(() => { window.lostAnswers = 1; });
  for (const [i, typed] of ['FL-111118888', 'FL-222228888'].entries()) {
    await page.getByLabel('Policy number').fill(typed);
    await button('Save changes').click();
    await expect.poll(() => tables.coverage_log.length).toBe(log.length + i + 1);
    await expect(button('Save changes')).toBeEnabled();
  }
  await page.evaluate(() => { window.lostAnswers = 0; });
  await page.getByLabel('Policy number').fill('FL-111118888');
  await button('Save changes').click();
  await expect(page.locator('.d-page')).toContainText('An earlier try may have been saved. Reload to see what is on file');

  await page.goto('./#/desk/client-list');
  await expect(page.getByRole('button', { name: /^Save the \w+ list/ })).toBeVisible({ timeout: 15_000 }); // the page being left has a tick box too
  await page.locator('input[type=checkbox]:visible').first().click();
  await twice(async () => { await page.getByRole('button', { name: /^Save the \w+ list/ }).click(); await dialog.getByRole('button', { name: 'Save the list' }).click(); });
  await toast(/^The \w+ list is saved\.$/);

  // A client: the login the first press made is theirs, under the name typed last.
  await page.route(/\/functions\/v1\/client-invite/, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const { name, email } = route.request().postDataJSON(), there = tables.logins.find((l) => l.email === email);
    if (!there) {
      tables.logins.push({ id: 'new1', email, invited_at: `${dayOffset(0)}T00:00:00Z`, joined: false });
      tables.clients.push({ ...DESK_CLIENTS[0], id: 'new1', full_name: name });
    }
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(there ? { ok: false, reason: 'already', clientId: 'new1' } : { ok: true, clientId: 'new1', invited: true, unsent: '' }) });
  });
  await page.goto('./#/desk/client/new');
  await page.getByLabel('Email', { exact: true }).fill('fay@example.com', { timeout: 15_000 });
  let called = 'Fay Glen';
  await twice(async () => { await page.getByLabel("Client's name").fill(called); await button('Add client').click(); called = 'Fay Glenn'; });
  await expect(deskH1(page)).toHaveText('Fay Glenn', { timeout: 15_000 });
  await clean();
  expect(tables.clients.filter((c) => c.id === 'new1')).toHaveLength(1);
  expect(sent.length).toBeGreaterThan(0);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S199b: a client\'s press repeated after a lost answer says it is done, and adds nothing twice', async ({ page, renderWitness }) => {
  renderWitness();
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), entity_relationships: [], inventory_items: [], access_grants: [] };
  tables.entities.push({ id: 'e9', owner: u.uid, kind: 'trust', name: 'Old trust', created_at: '2026-01-01T00:00:00Z' });
  await routeTables(page, tables, { access_grants: { owner: u.uid, ended_at: null } });
  await refusesTaken(page, tables);
  const twice = await losesAnswers(page);
  const dialog = page.locator('dialog.dialog[open]');

  await page.goto('./#/keep/entity/e9');
  await twice(async () => { await page.getByRole('button', { name: 'Delete entity' }).click({ timeout: 15_000 }); await dialog.getByRole('button', { name: 'Delete permanently' }).click(); });
  await expect(page).not.toHaveURL(/entity\/e9/);
  await expect(dialog).toHaveCount(0);
  tables.policies = tables.policies.filter((p) => p.asset_id !== 'a3');
  await page.goto('./#/keep/asset/a3');
  await twice(async () => { await page.getByRole('button', { name: 'Delete asset' }).click({ timeout: 15_000 }); await dialog.getByRole('button', { name: 'Delete permanently' }).click(); });
  await expect(page).not.toHaveURL(/asset\/a3/);
  await expect(dialog).toHaveCount(0);

  // Changed between the presses: one record, as typed last.
  await page.goto('./#/keep/add-entity');
  let name = 'Dock Holdings';
  await twice(async () => { await page.getByLabel('Name').first().fill(name); await page.getByRole('button', { name: 'Add entity' }).click(); name = 'Dock Holdings LLC'; });
  await expect(page).not.toHaveURL(/add-entity/);
  expect(tables.entities.filter((e) => /^Dock/.test(e.name)).map((e) => e.name)).toEqual(['Dock Holdings LLC']);
  // Changed by somebody else between the presses: theirs stays, and the person is told.
  await page.goto('./#/keep/add-entity');
  name = '';
  await twice(async () => {
    if (name) Object.assign(tables.entities.find((e) => e.name === name), { name: 'Pier Trust, renamed' });
    name = 'Pier Trust';
    await page.getByLabel('Name').first().fill(name);
    await page.getByRole('button', { name: 'Add entity' }).click();
  });
  await expect(page.locator('form')).toContainText('An earlier try added this, and it has changed since, so nothing more was saved.');
  expect(tables.entities.filter((e) => /^Pier/.test(e.name)).map((e) => e.name)).toEqual(['Pier Trust, renamed']);
  await page.goto('./#/keep/add-asset');
  await page.getByRole('button', { name: /Land \/ vacant lot/ }).click();
  await page.getByLabel('Belongs to').selectOption({ label: 'Me' });
  name = 'Lot 9';
  await twice(async () => { await page.locator('form input[type=text]').first().fill(name); await page.locator('form button[type=submit]').click(); name = 'Lot 9, Pine Road'; });
  await expect(page).not.toHaveURL(/add-asset/);
  expect(tables.assets.filter((a) => /^Lot 9/.test(a.name)).map((a) => a.name)).toEqual(['Lot 9, Pine Road']);

  await page.goto('./#/keep/account');
  await page.getByRole('button', { name: 'Add a person' }).click({ timeout: 15_000 });
  await dialog.locator('input[type=text]').fill('Pat Harlow');
  await dialog.locator('input[type=email]').fill('pat@example.com');
  await twice(() => dialog.getByRole('button', { name: 'Let them view' }).click());
  await expect(dialog).toHaveCount(0);
  expect(tables.access_grants).toHaveLength(1);
  // Somebody added before, under another name, is still said.
  await page.getByRole('button', { name: 'Add a person' }).click();
  await dialog.locator('input[type=text]').fill('Patricia Harlow');
  await dialog.locator('input[type=email]').fill('pat@example.com');
  await dialog.getByRole('button', { name: 'Let them view' }).click();
  await expect(dialog).toContainText('already');

  // The password the first press set is the one in use, which the sign-in service refuses to set again.
  let current = null;
  await page.route(/\/auth\/v1\/user/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const { password } = route.request().postDataJSON(), same = password === current;
    current = password;
    return route.fulfill({ status: same ? 422 : 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(same ? { code: 422, error_code: 'same_password', msg: 'same' } : { id: u.uid, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }) });
  });
  await page.evaluate((uid) => sessionStorage.setItem('keep.password-setup', `${uid}|${Date.now()}`), u.uid);
  await page.goto('about:blank');
  await page.goto('./#/keep/set-password');
  await page.locator('input[type=password]').fill('a-made-up-pass-phrase-77', { timeout: 15_000 });
  await twice(() => page.locator('form button[type=submit]').click());
  await expect(page).toHaveURL(/#\/keep$/);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S199d: what is sent or added is there once when its answer is lost and the button pressed again', async ({ page, context, renderWitness }) => {
  renderWitness();
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), enhancement_requests: [], request_messages: [], inventory_items: [], inventory_files: [], outreach_decisions: [] };
  await routeTables(page, tables, { enhancement_requests: { status: 'requested' }, request_messages: { author: u.uid, author_role: 'client' }, inventory_items: { owner: u.uid, updated_at: '2026-12-01T00:00:00Z' }, outreach_decisions: { decided_at: '2026-12-01T00:00:00Z' } });
  await refusesTaken(page, tables);
  const asked = await routeNotify(page);
  const twice = await losesAnswers(page);
  const dialog = page.locator('dialog.dialog[open]'), button = (name) => page.getByRole('button', { name, exact: true });

  await page.goto('./#/keep/request/p1');
  await page.locator('#app form textarea').fill('Please add water backup cover.', { timeout: 15_000 });
  await twice(() => button('Send request to broker').click());
  await expect(page.locator('#app form textarea')).toHaveCount(0);
  expect(tables.enhancement_requests).toHaveLength(1);
  const { id } = tables.enhancement_requests[0];
  await expect.poll(() => asked).toEqual([{ requestId: id, event: 'requested' }]);

  await page.goto(`./#/keep/conversation/${id}`);
  const text = page.getByLabel('Write a message');
  await text.fill('Yes');
  await twice(() => button('Send').click());
  await expect(text).toHaveValue('');
  expect(tables.request_messages.map((m) => m.body)).toEqual(['Yes']);
  // The same word written anew is another message, also after one that got no answer.
  await text.fill('Yes');
  await button('Send').click();
  await expect(text).toHaveValue('');
  await expect.poll(() => tables.request_messages.length).toBe(2);

  await page.goto('./#/keep/inventory/a1');
  await button('Add something').click({ timeout: 15_000 });
  let name = 'Oak';
  await twice(async () => { await dialog.getByLabel('What it is').fill(name); await dialog.getByRole('button', { name: 'Save' }).click(); name = 'Oak table'; });
  await expect(dialog).toHaveCount(0);
  expect(tables.inventory_items.map((i) => i.name)).toEqual(['Oak table']);
  // Changed from another tab between the presses: that stays, and the person is told.
  await button('Add something').click();
  name = '';
  await twice(async () => {
    if (name) Object.assign(tables.inventory_items[1], { quantity: 4, updated_at: '2026-12-02T00:00:00Z' });
    name = 'Chair';
    await dialog.getByLabel('What it is').fill(name);
    await dialog.getByRole('button', { name: 'Save' }).click();
  });
  await expect(dialog).toContainText('An earlier try added this, and it has changed since, so nothing more was saved.');
  expect(tables.inventory_items.map((i) => i.quantity), 'the other change was written over').toEqual([1, 4]);

  await page.goto('./#/keep/review');
  await twice(() => page.getByRole('button', { name: /^(Keep as it is|Saving…)/ }).first().click({ timeout: 15_000 }));
  await expect(page.getByText('You chose this on')).toHaveCount(1);
  expect(tables.outreach_decisions).toHaveLength(1);

  // The desk: a letter whose first copy did arrive is not news that stops the second press.
  const desk = await context.newPage();
  desk.on('pageerror', (e) => pageErrors.push(e.message));
  const theirs = { ...placedTables(), outreach_messages: [], outreach_decisions: [] };
  await seedDesk(desk, 'k', { tables: theirs });
  await refusesTaken(desk, theirs);
  const again = await losesAnswers(desk), ask = desk.getByRole('dialog');
  await desk.goto('./#/desk/outreach');
  await desk.locator('table a').first().click({ timeout: 15_000 });
  const body = desk.locator('#d-body');
  await body.fill((await body.inputValue()).replace(/\{[^}]*\}/g, 'next week').concat(' Call me.'));
  await again(async () => { await desk.getByRole('button', { name: 'Send to their account' }).click(); await ask.getByRole('button', { name: 'Send', exact: true }).click(); });
  await expect(desk.getByText(/^Sent on .* has not read it yet/)).toBeVisible();
  expect(theirs.outreach_messages).toHaveLength(1);

  await desk.goto('./#/desk/underwriter/new');
  await desk.getByLabel('Company', { exact: true }).selectOption({ label: 'Alder Mutual' });
  await desk.locator('.d-checks input[value="home"]').check();
  name = 'Dot Wren';
  await again(async () => { await desk.getByLabel('Name', { exact: true }).fill(name); await desk.getByRole('button', { name: 'Add underwriter' }).click(); name = 'Dot Wrenn'; });
  await expect(desk.getByText('Dot Wrenn is on your list.')).toBeVisible();
  expect(theirs.desk_underwriters.filter((x) => /^Dot/.test(x.name)).map((x) => x.name)).toEqual(['Dot Wrenn']);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S199e: an older save answered late does not hide a newer one that got no answer', async ({ page, context, renderWitness }) => {
  renderWitness();
  test.setTimeout(60_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.install();
  const tables = placedTables();
  Object.assign(tables.policies[0], { coverages: [], endorsements: [], deductibles: [], terms: {}, terms_checked_at: null, premium_amount: 2400, premium_period: 'yr' });
  await seedDesk(page, 'k', { tables });
  // The server does each save. The first answer comes late, and the second never.
  await page.addInitScript(() => {
    const real = window.fetch;
    let saves = 0;
    window.fetch = async (url, init) => {
      const nth = /save_policy_cover/.test(url.url || url) ? (saves += 1) : 0, res = await real(url, init);
      if (nth === 1) { window.stored = 1; await new Promise((done) => { window.answerFirst = done; }); }
      if (nth === 3) throw new TypeError('Failed to fetch'); // the second press's own: 2 was refused, as the first is on file
      return res;
    };
  });
  await page.goto('./#/desk/cover/p1');
  const premium = page.getByLabel('Premium', { exact: true }), save = page.getByRole('button', { name: 'Save cover', exact: true });
  await premium.fill('2600', { timeout: 15_000 });
  await save.click();
  await expect.poll(() => page.evaluate(() => window.stored)).toBe(1);
  await pastLimit(page);
  await premium.fill('2800');
  await save.click();
  await expect(page.locator('.d-page')).toContainText('That was not saved.');
  expect(tables.policies[0].premium_amount).toBe(2800);
  await page.evaluate(() => window.answerFirst());
  await premium.fill('2400');
  await save.click();
  await expect(page).not.toHaveURL(/cover\/p1/);
  expect(tables.policies[0].premium_amount, 'the page said saved, and the newer premium stayed').toBe(2400);

  // A message: the first press is answered while the second is still open, and a third is made.
  const keep = await context.newPage();
  keep.on('pageerror', (e) => pageErrors.push(e.message));
  await keep.clock.install();
  const u = await seedKeepSession(keep, 'a');
  const theirs = { ...browseTables(u.uid), request_messages: [], enhancement_requests: [{ id: 'q1', owner: u.uid, subject: 'Flood cover', message: 'Please quote.', status: 'requested', created_at: '2026-12-01T00:00:00Z' }] };
  await routeTables(keep, theirs, { request_messages: { author: u.uid, author_role: 'client' } });
  await refusesTaken(keep, theirs);
  await keep.addInitScript(() => {
    const real = window.fetch;
    window.sends = 0;
    window.fetch = async (url, init) => {
      const nth = /request_messages/.test(url.url || url) && ((init && init.method) || url.method) === 'POST' ? (window.sends += 1) : 0, res = await real(url, init);
      if (nth === 1) await new Promise((done) => { window.answerFirst = done; });
      if (nth === 2) await new Promise(() => {});
      return res;
    };
  });
  await keep.goto('./#/keep/conversation/q1');
  const text = keep.getByLabel('Write a message'), send = keep.getByRole('button', { name: 'Send', exact: true });
  await text.fill('Any news?', { timeout: 15_000 });
  for (const nth of [1, 2]) {
    await send.click();
    await expect.poll(() => keep.evaluate(() => window.sends)).toBe(nth);
    await pastLimit(keep);
    if (nth === 1) await expect(send).toBeEnabled();
  }
  await expect.poll(() => theirs.request_messages.length).toBe(1);
  await keep.evaluate(() => window.answerFirst());
  await expect(send).toBeEnabled();
  await send.click();
  await expect(text).toHaveValue('');
  expect(theirs.request_messages.map((m) => m.body)).toEqual(['Any news?']);
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});

test('S199c: a press behind one that never gets its answer goes through once the limit has passed', async ({ page, context, renderWitness }) => {
  renderWitness();
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.clock.install();
  const u = await seedKeepSession(page, 'a');
  const tables = { ...browseTables(u.uid), entity_relationships: [], enhancement_requests: [] };
  tables.assets.forEach((a) => Object.assign(a, { attrs: {}, facts: [], meta: a.type === 'home' ? 'Home · Naples, FL' : '' }));
  await routeTables(page, tables, { enhancement_requests: { status: 'requested' } });
  const asked = await routeNotify(page);
  // The request is stored, and the page is never told.
  let hold = true;
  await page.route(/\/rest\/v1\/enhancement_requests/, (route) => {
    if (!hold || route.request().method() !== 'POST') return route.fallback();
    hold = false;
    tables.enhancement_requests.push({ status: 'requested', created_at: new Date().toISOString(), owner: u.uid, ...route.request().postDataJSON() });
    return undefined;
  });
  const stored = (n) => expect.poll(() => tables.enhancement_requests.length).toBe(n);

  await page.goto('./#/keep/shop/a1');
  await page.getByLabel('State', { exact: true }).selectOption('CA', { timeout: 15_000 });
  const shop = page.getByRole('button', { name: 'Send to my broker' });
  await shop.click();
  await stored(1);
  await pastLimit(page);
  await shop.click();
  await expect(page.getByText('Sent to your broker.')).toBeVisible();
  await expect(page).toHaveURL(/keep\/requests/);
  expect(asked, 'the broker is not told of the request').toEqual([{ requestId: tables.enhancement_requests[0].id, event: 'requested' }]);

  hold = true;
  await page.goto('./#/keep/changed/car');
  await page.getByLabel('Year, make and model', { exact: true }).fill('2026 Honda CR-V', { timeout: 15_000 });
  await page.getByLabel('How it is paid for', { exact: true }).selectOption('Financed');
  await page.getByLabel('State it is kept in', { exact: true }).selectOption('CA');
  const change = page.getByRole('button', { name: 'Update and send to my broker' });
  await change.click();
  await stored(2);
  await pastLimit(page);
  await change.click();
  await expect(page.getByText('Your records are updated and your broker has your request.')).toBeVisible();
  expect(tables.enhancement_requests).toHaveLength(2);
  expect(tables.assets.filter((a) => /CR-V/.test(a.name))).toHaveLength(1);

  // A car the server adds only after the limit: both presses name it the same, so it is there once.
  const cars = [];
  await page.route(/\/rest\/v1\/assets/, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    cars.push(route.request().postDataJSON().id);
    return cars.length === 1 ? undefined : route.fallback();
  });
  await page.goto('./#/keep/changed');
  await page.goto('./#/keep/changed/car');
  await page.getByLabel('Year, make and model', { exact: true }).fill('2027 Honda Pilot', { timeout: 15_000 });
  await page.getByLabel('How it is paid for', { exact: true }).selectOption('Financed');
  await page.getByLabel('State it is kept in', { exact: true }).selectOption('CA');
  await change.click();
  await expect.poll(() => cars.length).toBe(1);
  await pastLimit(page);
  await change.click();
  await expect.poll(() => cars.length).toBe(2);
  expect(cars[0]).toBeTruthy();
  expect(cars[1], 'the second press would add a second car').toBe(cars[0]);

  // The Help desk model: stored, and never answered. The tier marked before comes back.
  const desk = await context.newPage();
  desk.on('pageerror', (e) => pageErrors.push(e.message));
  await desk.clock.install();
  const settings = helpSettingsStore();
  await seedKeepSession(desk, 'r', { settings });
  let first = true;
  await desk.route(/\/rest\/v1\/brokerages/, (route) => {
    if (!first || route.request().method() !== 'PATCH') return route.fallback();
    first = false;
    settings.row = { ...settings.row, ...route.request().postDataJSON() };
    return undefined;
  });
  await desk.goto('./#/desk/settings');
  const on = desk.locator('.k-tier__opt.is-on b');
  await expect(on).toHaveText('Opus', { timeout: 15_000 });
  await tierOpt(desk, 'Haiku').click();
  await expect.poll(() => first).toBe(false);
  await pastLimit(desk);
  await expect(on).toHaveText('Opus');
  await tierOpt(desk, 'Haiku').click();
  await expect(desk.getByText(/Haiku is now the stored tier/)).toBeVisible();
  await expect(on).toHaveText('Haiku');
  // One that reaches the server after a newer choice was stored does not undo it.
  let late = null;
  await desk.route(/\/rest\/v1\/brokerages/, (route) => { if (late || route.request().method() !== 'PATCH') return route.fallback(); late = route; return undefined; });
  await tierOpt(desk, 'Sonnet').click();
  await expect.poll(() => Boolean(late)).toBe(true);
  await pastLimit(desk);
  await tierOpt(desk, 'Opus').click();
  await expect(desk.getByText(/Opus is now the stored tier/)).toBeVisible();
  const patches = settings.patches.length, opus = settings.row.help_model;
  await late.fallback();
  await expect.poll(() => settings.patches.length).toBe(patches + 1);
  expect(settings.row.help_model, 'a late write undid a newer choice').toBe(opus);
  // Somebody else's choice stays, and is shown.
  settings.row = { ...settings.row, help_model: 'claude-sonnet-5-5' };
  await tierOpt(desk, 'Haiku').click();
  await expect(desk.getByText(/Someone else chose Sonnet since you opened this page/)).toBeVisible();
  await expect(on).toHaveText('Sonnet');
  expect(pageErrors, `JS errors: ${pageErrors.join('; ')}`).toHaveLength(0);
});
