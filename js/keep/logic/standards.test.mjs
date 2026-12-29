// standards.test.mjs — the minimum standard and what falls short of it.
// Run: node --test js/keep/logic/standards.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { STANDARD_DEFAULTS, askedAbout, limitAmounts, requestFor, reviewAsset, reviewEntities, standardRows, standardsFrom } from "./standards.js";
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
    "recommended-ho3-marina-personal-liability": "fix", "excess-flood": "consider",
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
  const old = policy("Windstorm", [], { id: "old", renewalInDays: -10, autoRenew: false });
  assert.ok(ids({ type: "home", held: [], policies: [old] }).includes("ended-old"));
  assert.ok(!ids({ type: "home", held: [], policies: [old, policy("Windstorm")] }).includes("ended-old"));
});

test("an ended policy already behind a missing cover is said once", () => {
  const f = ids({ type: "auto", held: [], policies: [policy("Personal auto", [cov("Collision", "ACV")], { renewalInDays: -5, autoRenew: false })] });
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
  assert.deepEqual(ids(car, "fix", [policy("Umbrella", [], { renewalInDays: -3, autoRenew: false })]), [], "an ended umbrella asks for nothing");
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
  const long = { ...sampleItem("home-marina"), asset: { name: "x".repeat(400) } };
  for (const id of ["umbrella", undefined]) assert.ok(requestFor(long, id).context.length <= 300, "the database refuses a longer context");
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

test("an umbrella refiled under another asset, or a renewal not yet started, replaces the old one", () => {
  const old = policy("Umbrella", [], { id: "old", renewalInDays: -90, autoRenew: false });
  const home = { type: "home", value: 100000, held: [], policies: [old] };
  assert.ok(ids(home, "fix").includes("ended-old"));
  assert.ok(!ids(home, "fix", [policy("Umbrella")]).includes("ended-old"));
  const wind = policy("Windstorm", [], { id: "old", renewalInDays: -5, autoRenew: false });
  const next = policy("Windstorm", [], { effectiveInDays: 4 });
  assert.ok(!ids({ type: "home", held: [], policies: [wind, next] }).includes("ended-old"));
});

test("an uninsured-motorist limit is not read as the auto liability limit", () => {
  const car = (limit) => ({ type: "auto", held: [], policies: [policy("Personal auto", [cov("Uninsured motorist bodily injury", "$25K / $50K"), cov("Bodily injury liability", limit), cov("Collision", "ACV")])] });
  assert.deepEqual(ids(car("$250K / $500K"), "fix"), []);
  assert.deepEqual(ids(car("$150,000 CSL"), "fix"), ["limit-liability"], "a single limit named in the limit itself");
});

test("a recommendation is compared part by part", () => {
  const car = { type: "auto", held: [], policies: [policy("Personal auto", [cov("Bodily injury liability", "$250K / $300K", "$250K / $500K"), cov("Collision", "ACV")])] };
  assert.deepEqual(ids(car, "fix"), ["recommended-Personal auto-bodily-injury-liability"]);
});

test("an automatic renewal just past its date is confirmed, not called missing", () => {
  const car = (renewalInDays) => ({ type: "auto", held: [], policies: [policy("Personal auto", [cov("Collision", "ACV")], { renewalInDays })] });
  assert.deepEqual(ids(car(-3)), ["renew-Personal auto"]);
  assert.deepEqual(ids(car(-30), "missing"), ["auto-liability", "auto-physical"]);
});

test("a policy that has not started is said to start later", () => {
  const car = { type: "auto", held: [], policies: [policy("Personal auto", [], { effectiveInDays: 3 })] };
  assert.match(reviewAsset(car, SETTINGS).findings[0].why, /starts in 3 days/);
});

test("an open request is matched to its finding though the subject and the day count change", () => {
  const item = (days) => reviewEntities([{ assets: [{ id: "h", name: "House", type: "home", held: [], policies: [policy("Flood (NFIP)", [], { id: "f", renewalInDays: days, autoRenew: false })] }] }], SETTINGS).items[0];
  const { context } = requestFor(item(12), "renew-f");
  const open = [{ assetId: "h", subject: "my own words", context }];
  assert.equal(askedAbout(item(11), "renew-f", open), true);
  assert.equal(askedAbout(item(11), "dwelling", open), false);
  assert.equal(askedAbout(item(11), "renew-f", [{ assetId: "other", context }]), false);
});

test("a split auto limit recorded as two rows is checked on both parts", () => {
  const car = (person, accident, extra = []) => ({ type: "auto", held: [], policies: [policy("Personal auto", [
    cov("Bodily injury (each accident)", accident), cov("Bodily injury (each person)", person), cov("Collision", "ACV")]), ...extra] });
  const [f] = reviewAsset(car("$100,000", "$100,000"), SETTINGS).findings;
  assert.equal(f.id, "limit-liability");
  assert.match(f.why, /covers \$100,000 per person and \$100,000 per accident/);
  assert.deepEqual(ids(car("$100,000", "$300,000")), []);
  assert.deepEqual(ids(car("$100,000", "$300,000"), "fix", [policy("Umbrella")]), ["limit-liability"], "too low under an umbrella");
  const alone = { type: "auto", held: [], policies: [policy("Personal auto", [cov("Bodily injury per accident", "$100,000"), cov("Collision", "ACV")])] };
  assert.deepEqual(ids(alone), ["limit-liability"], "an accident limit is held to the accident minimum");
});

test("an ended policy is replaced only by one that carries the same cover", () => {
  const old = (line) => policy(line, [], { id: "old", renewalInDays: -90, autoRenew: false });
  const shop = (...policies) => ({ type: "business", held: [], policies });
  const told = (asset, around) => ids(asset, "fix", around).includes("ended-old");
  assert.ok(told(shop(old("Cyber liability"), policy("General liability"))), "general liability does not replace cyber");
  assert.ok(!told(shop(old("Cyber liability"), policy("Cyber insurance"))));
  assert.ok(!told(shop(old("Cyber liability"), policy("Business owner's policy (BOP)", [cov("Cyber", "$100,000")]))));
  assert.ok(!told(shop(old("Cyber liability")), [policy("Cyber liability")]), "cyber follows the company");
  assert.ok(told(shop(old("Liquor liability"), policy("General liability"))));
  assert.ok(!told(shop(old("Liquor liability"), policy("Liquor liability", [], { id: "new" }))));
});

test("a broker's higher recommendation is kept when the limit is also below our minimum", () => {
  const why = (coverages, line = "Homeowners (HO-3)", type = "home") => reviewAsset({ type, held: [], policies: [policy(line, coverages)] }, SETTINGS)
    .findings.filter((f) => f.id === "limit-liability" || f.id.startsWith("recommended-")).map((f) => f.why);
  const [home, ...more] = why([cov("Personal liability", "$100,000", "$1,000,000")]);
  assert.match(home, /at least \$300,000\. Your broker recommends \$1,000,000\.$/);
  assert.equal(more.length, 0, "still one finding");
  assert.doesNotMatch(why([cov("Personal liability", "$100,000", "$200,000")])[0], /recommends/, "a lower figure would only confuse");
  const [car] = why([cov("Bodily injury (each person)", "$50,000", "$250,000"), cov("Bodily injury (each accident)", "$100,000", "$500,000")], "Personal auto", "auto");
  assert.match(car, /recommends \$250,000 for Bodily injury \(each person\) and \$500,000 for Bodily injury \(each accident\)\.$/);
});

test("asking about one of two policies of the same line leaves the other open", () => {
  const ending = (id) => policy("Umbrella", [], { id, renewalInDays: 9, autoRenew: false });
  const [item] = reviewEntities([{ assets: [{ id: "h", name: "House", type: "home", held: [], policies: [ending("u1"), ending("u2")] }] }], SETTINGS).items;
  const { context, policyId } = requestFor(item, "renew-u1");
  const open = [{ assetId: "h", context, policyId }];
  assert.equal(askedAbout(item, "renew-u1", open), true);
  assert.equal(askedAbout(item, "renew-u2", open), false);
});

test("a limit below our minimum also says what the umbrella needs", () => {
  const car = (limit) => ({ type: "auto", held: [], policies: [policy("Personal auto", [cov("Bodily injury liability", limit), cov("Collision", "ACV")])] });
  const why = (asset, around) => reviewAsset(asset, SETTINGS, around).findings.find((f) => f.id === "limit-liability").why;
  assert.match(why(car("$50K / $100K"), [policy("Umbrella")]), /at least \$100,000 per person.*umbrella.*\$250,000 per person and \$500,000 per accident underneath/);
  assert.doesNotMatch(why(car("$50K / $100K"), []), /umbrella/);
  assert.doesNotMatch(why(car("$100,000 CSL"), [policy("Umbrella")]), /umbrella/, "the same figure is not said twice");
});

test("a schedule's stated total is not added to its own items", () => {
  const box = (...coverages) => ({ type: "valuables", value: 60000, held: [], policies: [policy("Scheduled personal property", coverages)] });
  const ring = cov("Ring", "$20,000"), watch = cov("Watch", "$20,000");
  assert.deepEqual(ids(box(ring, watch, cov("Total scheduled limit", "$40,000")), "fix"), ["limit-valuables"]);
  assert.deepEqual(ids(box(ring, watch, cov("Painting", "$20,000")), "fix"), []);
  assert.deepEqual(ids(box(ring, watch, cov("Deductible", "$20,000")), "fix"), ["limit-valuables"]);
});

test("an excess flood policy adds to the first, and a deductible is not read as a limit", () => {
  const home = (...more) => ({ type: "home", value: 900000, held: [], policies: [
    policy("Homeowners (HO-3)", [cov("Dwelling deductible", "$2,500"), cov("Dwelling", "$900,000"), cov("Personal liability", "$300,000"), cov("Personal property", "$100,000")]),
    policy("Flood (NFIP)", [cov("Building", "$250,000")]), ...more] });
  const flood = (asset) => ids(asset).filter((id) => /flood|dwelling/.test(id));
  assert.deepEqual(flood(home()), ["excess-flood"]);
  assert.deepEqual(flood(home(policy("Excess flood", [cov("Building", "$650,000")]))), []);
  assert.match(reviewAsset(home(policy("Excess flood", [cov("Building", "$100,000")])), SETTINGS).findings.find((f) => f.id === "excess-flood").why, /policies cover \$350,000/);
});

test("a cover the client has bought is not suggested as if nothing were on file", () => {
  const flood = policy("Flood", [cov("Building", "$250,000")], { effectiveInDays: 5 });
  const home = { id: "h", name: "House", type: "home", held: [], value: 400000, attrs: {}, policies: [flood] };
  const f = reviewAsset(home, SETTINGS).findings.find((x) => x.id === "flood");
  assert.deepEqual([f.group, f.basis, f.policyId], ["consider", "pending", "Flood"]);
  assert.match(f.why, /^The Flood policy that covers this starts in 5 days\. /);

  const cars = (n, policies = []) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, name: `Car ${i}`, type: "auto", held: ["auto-liability", "auto-physical"], policies: i ? [] : policies }));
  const tip = (policies) => reviewEntities([{ id: "e", name: "E", assets: cars(SETTINGS.residential.umbrellaVehicleCount, policies) }], SETTINGS)
    .items.some((i) => i.findings.some((x) => x.id === "umbrella"));
  assert.equal(tip([]), true);
  assert.equal(tip([policy("Umbrella", [], { effectiveInDays: 5 })]), false, "bought, and not started yet");
  assert.equal(tip([policy("Umbrella", [], { renewalInDays: -60, autoRenew: false })]), true, "ended");
});
