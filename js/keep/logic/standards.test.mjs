// standards.test.mjs — the minimum standard and what falls short of it.
// Run: node --test js/keep/logic/standards.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { STANDARD_DEFAULTS, limitAmounts, requestFor, reviewAsset, reviewEntities, standardRows, standardsFrom } from "./standards.js";
import { CATALOG, entitySummary } from "./analysis.js";
import { validateRequest } from "./requests.js";
import { SAMPLE } from "../fixtures/sample.mjs";
import { SETTINGS } from "../../test-settings.mjs";

const policy = (line, coverages = [], extra = {}) => ({
  id: line, line, status: "active", effectiveInDays: -100, renewalInDays: 200, autoRenew: true, coverages, ...extra,
});
const cov = (label, limit, recommended) => ({ tag: "—", label, limit, ...(recommended ? { recommended } : {}) });
const ids = (asset, group, around) => reviewAsset(asset, SETTINGS, around).findings.filter((f) => !group || f.group === group).map((f) => f.id);
const sampleItem = (id) => reviewEntities(SAMPLE.entities, SETTINGS).items.find((i) => i.asset.id === id);

test("limitAmounts reads the ways a limit is written", () => {
  const cases = [
    ["$920,000", [920000]], ["$250K / $500K", [250000, 500000]], ["$1M / $2M", [1000000, 2000000]],
    ["$1.5 million", [1500000]], ["100/300", [100000, 300000]], ["100/300/50", [100000, 300000]], ["300,000", [300000]],
    ["ACV", []], ["12 months", []], ["2%", []], ["", []], [null, []], [undefined, []],
  ];
  for (const [text, want] of cases) assert.deepEqual(limitAmounts(text), want, String(text));
});

test("the missing group is the same number as the Coverage gaps count", () => {
  const gaps = SAMPLE.entities.reduce((n, e) => n + entitySummary(e, SETTINGS).gaps, 0);
  assert.equal(reviewEntities(SAMPLE.entities, SETTINGS).totals.missing, gaps);
});

test("the sample home: an ended windstorm policy, a flood renewal and a low liability limit", () => {
  const home = sampleItem("home-marina");
  const by = Object.fromEntries(home.findings.map((f) => [f.id, f.group]));
  assert.deepEqual(by, {
    umbrella: "missing", "ended-wind-marina": "fix", "renew-flood-marina": "fix",
    "recommended-ho3-marina-4": "fix", "excess-flood": "consider",
  });
  assert.equal(home.met, false);
});

test("worst first, and an asset with nothing to fix meets the standard", () => {
  const { items, totals } = reviewEntities(SAMPLE.entities, SETTINGS);
  assert.equal(items[0].asset.id, "sea-breeze");
  assert.equal(sampleItem("tesla-my").met, true);
  assert.equal(totals.met, items.filter((i) => i.met).length);
});

test("an ended policy that was replaced is not reported", () => {
  const old = policy("Windstorm", [], { id: "old", renewalInDays: -10 });
  assert.ok(ids({ type: "home", held: [], policies: [old] }).includes("ended-old"));
  assert.ok(!ids({ type: "home", held: [], policies: [old, policy("Windstorm")] }).includes("ended-old"));
});

test("an ended policy already behind a missing cover is said once", () => {
  const f = ids({ type: "auto", held: [], policies: [policy("Personal auto", [cov("Collision", "ACV")], { renewalInDays: -5 })] });
  assert.deepEqual(f, ["auto-liability", "auto-physical"]);
});

test("a renewal is flagged inside the notice window only when it is not automatic", () => {
  const at = (renewalInDays, autoRenew) => ids({ type: "valuables", held: [], policies: [policy("Scheduled personal property", [], { renewalInDays, autoRenew })] }, "fix");
  assert.deepEqual(at(30, false), ["renew-Scheduled personal property"]);
  assert.deepEqual(at(31, false), []);
  assert.deepEqual(at(30, true), []);
});

test("auto liability: split, single and per-person limits each meet their own minimum", () => {
  const at = (label, limit) => ids({ type: "auto", held: [], policies: [policy("Personal auto", [cov(label, limit), cov("Collision", "ACV")])] }, "fix");
  assert.deepEqual(at("Bodily injury liability", "$25K / $50K"), ["limit-liability"]);
  assert.deepEqual(at("Bodily injury liability", "$100K / $300K"), []);
  assert.deepEqual(at("Liability (CSL)", "$250,000"), ["limit-liability"]);
  assert.deepEqual(at("Liability (CSL)", "$300,000"), []);
  assert.deepEqual(at("Bodily injury per person", "$100,000"), []);
  assert.deepEqual(at("Bodily injury liability", "See policy"), [], "an unreadable limit is not judged");
});

test("an umbrella asks for more underneath it", () => {
  const car = { type: "auto", held: [], policies: [policy("Personal auto", [cov("Bodily injury liability", "$100K / $300K"), cov("Collision", "ACV")])] };
  assert.deepEqual(ids(car, "fix", [policy("Umbrella")]), ["limit-liability"]);
  assert.deepEqual(ids(car, "fix", [policy("Umbrella", [], { renewalInDays: -3 })]), [], "an ended umbrella asks for nothing");
});

test("a dwelling limit far below the value is a fix, a little below is a question", () => {
  const home = (limit) => ({ type: "home", value: 500000, attrs: {}, held: [], policies: [policy("Homeowners (HO-3)", [cov("Dwelling", limit), cov("Personal liability", "$300,000"), cov("Personal property", "$200,000")])] });
  assert.ok(ids(home("$390,000"), "fix").includes("limit-dwelling"));
  assert.ok(ids(home("$450,000"), "consider").includes("limit-dwelling"));
  assert.ok(!ids(home("$500,000")).includes("limit-dwelling"));
});

test("cover marked by hand with no policy behind it is asked about, not passed", () => {
  const item = { type: "watercraft", value: 90000, held: ["watercraft-hull", "watercraft-liability"], policies: [] };
  const r = reviewAsset(item, SETTINGS);
  assert.deepEqual(r.findings.map((f) => [f.group, f.id]), [["fix", "no-policy"]]);
  assert.match(r.findings[0].why, /Hull \/ physical damage, Watercraft liability/);
});

test("three vehicles raise an umbrella once, unless one is in force or a home already asks", () => {
  const car = (id, policies = []) => ({ id, type: "auto", held: ["auto-liability", "auto-physical"], policies });
  const count = (assets) => reviewEntities([{ assets }], SETTINGS).items.flatMap((i) => i.findings).filter((f) => f.id === "umbrella").length;
  assert.equal(count([car("a"), car("b")]), 0);
  assert.equal(count([car("a"), car("b"), car("c")]), 1);
  assert.equal(count([car("a"), car("b"), car("c", [policy("Umbrella")])]), 0);
  assert.equal(count([car("a"), car("b"), car("c"), { id: "h", type: "home", value: 900000, held: [], policies: [] }]), 1);
});

test("a type the catalog does not know is not passed as meeting the standard", () => {
  const { items } = reviewEntities([{ assets: [{ id: "x", type: "constructor", held: [], policies: [] }] }], SETTINGS);
  assert.equal(items[0].analyzed, false);
  assert.equal(items[0].met, false);
});

test("the broker's own minimums replace the defaults; a cleared one does not become zero", () => {
  assert.equal(standardsFrom({ standards: { homeLiability: 500000 } }).homeLiability, 500000);
  for (const bad of [null, "", 0, -1, "abc", {}]) {
    assert.equal(standardsFrom({ standards: { homeLiability: bad } }).homeLiability, STANDARD_DEFAULTS.homeLiability);
  }
  assert.deepEqual(standardsFrom(undefined), STANDARD_DEFAULTS);
});

test("requestFor fills a request the form accepts, and an unknown id leaves the message empty", () => {
  for (const item of reviewEntities(SAMPLE.entities, SETTINGS).items) {
    for (const f of item.findings) {
      const r = requestFor(item, f.id);
      assert.ok(validateRequest(r).ok, f.id);
      assert.ok(r.message.includes(f.title));
    }
  }
  assert.equal(requestFor(sampleItem("tesla-my"), "nope").message, "");
});

test("finding ids are unique within an asset, so a link names exactly one", () => {
  for (const { findings } of reviewEntities(SAMPLE.entities, SETTINGS).items) {
    assert.equal(new Set(findings.map((f) => f.id)).size, findings.length);
  }
});

test("the written standard covers every asset type the check knows", () => {
  assert.deepEqual(standardRows(SETTINGS).map((r) => r.type).sort(), Object.keys(CATALOG).sort());
});
