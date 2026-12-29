// Runs the real handler with stand-ins for the sign-in and the Census Bureau.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MATCHES_MAX, PER_MINUTE, handle, matchesFrom, tidy } from "./handler.ts";

const hit = (address = "1 TEST WAY, NAPLES, FL, 34102", x = -81.7954321, y = 26.1412345, state = "FL") =>
  ({ matchedAddress: address, coordinates: { x, y }, addressComponents: { state } });
const census = (...matches) => ({ result: { addressMatches: matches } });
let person = 0;

async function run(body, { answers = [census(hit())], authz = "Bearer someone", user = `u${++person}`, hasKeys = true, now } = {}) {
  const urls = [], lines = [], quiet = console.error;
  console.error = (l) => lines.push(l);
  try {
    const res = await handle(new Request("https://x.test/find-address", { method: "POST", headers: authz ? { Authorization: authz } : {}, body: typeof body === "string" ? body : JSON.stringify(body) }), {
      hasKeys, now, userClient: async () => ({ data: { user: user ? { id: user } : null } }),
      fetch: async (url) => {
        urls.push(new URL(url));
        const a = answers[Math.min(urls.length, answers.length) - 1];
        if (a instanceof Error) throw a;
        return a instanceof Response ? a : new Response(JSON.stringify(a));
      },
    });
    return { status: res.status, out: await res.json(), urls, lines };
  } finally { console.error = quiet; }
}

test("a typed address comes back tidy, with its state and point", async () => {
  const { out, urls } = await run({ address: "  1 test   way naples fl " });
  assert.deepEqual(out, { ok: true, matches: [{ address: "1 Test Way, Naples, FL 34102", state: "FL", lat: 26.14123, lng: -81.79543 }] });
  assert.equal(urls[0].host, "geocoding.geo.census.gov");
  assert.equal(urls[0].searchParams.get("address"), "1 test way naples fl");
  assert.deepEqual([...urls[0].searchParams.keys()].sort(), ["address", "benchmark", "format"], "nothing about the person is sent");
});

test("names keep their compass points and hyphens", () => {
  assert.equal(tidy("20 NW 1ST ST, WINSTON-SALEM, NC, 27101"), "20 NW 1st St, Winston-Salem, NC 27101");
  assert.equal(tidy("81868 SR A1A, ST MARY'S, FL, 33036"), "81868 SR A1A, St Mary's, FL 33036");
  assert.equal(tidy("5 O'BRIEN CT, SAN JOSE, CA"), "5 O'Brien Ct, San Jose, CA");
});

test("a malformed match is dropped, repeats are one, and the list is short", () => {
  assert.equal(matchesFrom({}), null);
  assert.deepEqual(matchesFrom(census({}, hit("1 A ST, X, FL", "east"), { ...hit(), addressComponents: { state: "Florida" } })), []);
  assert.equal(matchesFrom(census(hit(), hit())).length, 1);
  assert.equal(matchesFrom(census(...Array.from({ length: 9 }, (_, i) => hit(`${i} A ST, X, FL`)))).length, MATCHES_MAX);
});

test("no signed-in person, no lookup", async () => {
  for (const opts of [{ authz: "" }, { user: null }]) {
    const { status, out, urls } = await run({ address: "1 Test Way, Naples" }, opts);
    assert.equal(status, 401);
    assert.deepEqual(out, { error: "unauthorized" });
    assert.equal(urls.length, 0);
  }
});

test("what is not an address is refused before anything is asked", async () => {
  for (const body of ["not json", {}, { address: 7 }, { address: " a " }, { address: "x".repeat(201) }]) {
    const { out, urls } = await run(body);
    assert.deepEqual(out, { ok: false, reason: "invalid" });
    assert.equal(urls.length, 0);
  }
});

test("a dropped connection is tried once more, then said to be unavailable", async () => {
  assert.equal((await run({ address: "1 Test Way" }, { answers: [new TypeError("reset"), census(hit())] })).out.ok, true);
  for (const bad of [new TypeError("reset"), new Response("down", { status: 503 }), { result: {} }]) {
    const { out, urls, lines } = await run({ address: "1 Secret Way" }, { answers: [bad] });
    assert.deepEqual(out, { ok: false, reason: "unavailable" });
    assert.equal(urls.length, 2);
    assert.doesNotMatch(lines.join(), /secret/i, "an address must never be logged");
  }
  assert.equal((await run({ address: "1 Test Way" }, { hasKeys: false })).out.reason, "unavailable");
});

test("one person asking over and over is held back for a minute", async () => {
  let at = 1_000_000;
  const opts = { user: "eager", now: () => at };
  for (let i = 0; i < PER_MINUTE; i += 1) assert.equal((await run({ address: "1 Test Way" }, opts)).out.ok, true);
  assert.equal((await run({ address: "1 Test Way" }, opts)).out.reason, "busy");
  assert.equal((await run({ address: "1 Test Way" }, { now: () => at })).out.ok, true, "nobody else is held back");
  at += 61_000;
  assert.equal((await run({ address: "1 Test Way" }, opts)).out.ok, true);
});

test("a browser's preflight gets the body the deploy check looks for", async () => {
  const res = await handle(new Request("https://x.test", { method: "OPTIONS" }), {});
  assert.equal(await res.text(), "ok");
});
