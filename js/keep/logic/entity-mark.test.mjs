import { test } from "node:test";
import assert from "node:assert/strict";
import { gapMark, renewalMark } from "./entity-mark.js";

const today = new Date(2026, 11, 25);
const pol = (days, over = {}) => ({ status: "active", renewalInDays: days, ...over });
const ent = (...policies) => ({ assets: [{ type: "home", held: [], policies }] });

test("a gap is said with its count, and nothing to check is not called safe", () => {
  assert.equal(gapMark({ assets: [] }, {}).tone, "none");
  const bad = gapMark(ent(), {});
  assert.equal(bad.tone, "bad");
  assert.match(bad.text, /^\d+ coverage gaps?$/);
  assert.deepEqual(gapMark({ assets: [{ type: "unheard-of", held: [] }] }, {}), { text: "Not checked", tone: "none" });
});

test("the renewal mark leads with what lapsed, then the soonest date", () => {
  assert.deepEqual(renewalMark(ent(pol(90), pol(-2)), today), { text: "1 lapsed", tone: "bad" });
  assert.deepEqual(renewalMark(ent(pol(90), pol(12)), today), { text: "Renews Jan 6", tone: "warn" });
  assert.deepEqual(renewalMark(ent(pol(90)), today), { text: "Next renewal Mar 25", tone: "ok" });
  assert.deepEqual(renewalMark(ent(pol(null)), today), { text: "No renewal date", tone: "none" });
  assert.deepEqual(renewalMark(ent(), today), { text: "No policies", tone: "none" });
});

test("the marks say one gap, none, and thirty days as they are", () => {
  const car = (held) => ({ assets: [{ type: "auto", held, policies: [] }] });
  assert.deepEqual(gapMark(car(["auto-liability"]), {}), { text: "1 coverage gap", tone: "bad" });
  assert.deepEqual(gapMark(car([]), {}), { text: "2 coverage gaps", tone: "bad" });
  assert.deepEqual(gapMark(car(["auto-liability", "auto-physical"]), {}), { text: "No gaps found", tone: "ok" });
  assert.deepEqual(gapMark({ assets: [] }, {}), { text: "No assets", tone: "none" });
  assert.equal(renewalMark(ent(pol(30)), today).tone, "warn");
  assert.equal(renewalMark(ent(pol(31)), today).tone, "ok");
});
