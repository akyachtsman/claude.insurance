// analysis.test.mjs — unit tests for the Keep asset-coverage analysis.
// Run: node --test js/keep/logic/analysis.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeAsset, assetStatus, awaitingRenewal, entitySummary, hasEnded, isReplaced, markReplaced } from "./analysis.js";
import { getEntity, findAsset } from "../fixtures/sample.mjs";
import { SETTINGS } from "../../test-settings.mjs";

test("home above the umbrella threshold shows umbrella as the gap; flood is in place", () => {
  const { asset } = findAsset("home-marina");
  const a = analyzeAsset(asset, SETTINGS);
  assert.ok(a.mustHave.every((c) => c.status === "in-place"), "core coverages are in place");
  assert.equal(a.recommended.find((c) => c.id === "flood").status, "in-place", "flood policy on file → in place");
  const recGaps = a.recommended.filter((c) => c.status === "gap").map((c) => c.id);
  assert.deepEqual(recGaps, ["umbrella"], "umbrella is the remaining gap");
  assert.equal(a.gaps, 1);
});

test("an uninsured asset reports as Not insured", () => {
  const { asset } = findAsset("sea-breeze");
  assert.equal(assetStatus(asset, SETTINGS).label, "Not insured");
});

test("a fully covered vehicle reports Protected", () => {
  const { asset } = findAsset("tesla-my");
  assert.equal(assetStatus(asset, SETTINGS).label, "Protected");
});

test("a suggestion-only asset reports a recommendation, not a gap", () => {
  const { asset } = findAsset("valuables");
  const s = assetStatus(asset, SETTINGS);
  assert.equal(s.gaps, 0);
  assert.equal(s.label, "1 recommendation");
});

test("an asset type with no catalog entry reports Not analyzed, not a false Protected", () => {
  // Uncatalogued type → analyzeAsset yields empty mustHave/recommended. We must
  // not claim it's Protected (green) when we can't assess it.
  const s = assetStatus({ id: "x", type: "spaceship", held: [] }, SETTINGS);
  assert.equal(s.label, "Not analyzed");
  assert.notEqual(s.cls, "ok");
});

test("thresholds are read from settings — raising the umbrella floor drops that gap", () => {
  const { asset } = findAsset("home-marina");
  const lifted = { ...SETTINGS, residential: { ...SETTINGS.residential, umbrellaHomeValue: 1000000 } };
  const a = analyzeAsset(asset, lifted);
  const gapIds = a.recommended.filter((c) => c.status === "gap").map((c) => c.id);
  assert.ok(!gapIds.includes("umbrella"), "umbrella no longer recommended above the new floor");
  assert.equal(a.gaps, 0, "no gaps once umbrella drops (flood already on file)");
});

test("entity summary aggregates assets and gaps", () => {
  const me = getEntity("me");
  const sum = entitySummary(me, SETTINGS);
  assert.equal(sum.assets, 4);
  assert.equal(sum.gaps, 3); // home: umbrella (1) + watercraft: hull + liability (2)
  assert.ok(sum.inPlace >= 7);
});

// ── Regression: client-created asset states (audit 2026-10-05) ─────────────
test("an inherited Object key does not crash the analysis", () => {
  // assets.type is free text and clients have full CRUD. CATALOG["constructor"]
  // was truthy, so the `!cat` guard passed and cat.must.map() threw — taking out
  // the Keep landing, My Entities AND entity detail, which all call entitySummary.
  for (const t of ["constructor", "toString", "valueOf", "__proto__"]) {
    assert.deepEqual(analyzeAsset({ type: t, held: [] }), { mustHave: [], recommended: [], gaps: 0 });
    assert.doesNotThrow(() => entitySummary({ assets: [{ type: t }] }));
  }
});

test("a home with unknown flood risk is not scored as a gap", () => {
  // addAsset always writes attrs:{}, which the home profile turns into
  // flood_risk "unsure" -> an advisory need. `held` is broker-written only, so
  // scoring that a gap left every client-created home permanently flagged with
  // something the client could not clear.
  const bare = { type: "home", value: 400000, facts: [], attrs: {}, held: ["dwelling", "home-liability", "home-contents"] };
  assert.equal(assetStatus(bare, {}).gaps, 0);
  assert.equal(analyzeAsset(bare, {}).recommended.find((r) => r.id === "flood").status, "suggested");
});

test("an established flood risk IS still a gap", () => {
  const zone = { type: "home", value: 400000, facts: [], attrs: { floodZone: true }, held: ["dwelling", "home-liability", "home-contents"] };
  assert.equal(analyzeAsset(zone, {}).recommended.find((r) => r.id === "flood").status, "gap");
});

// ── The policies on file decide, the hand-kept `held` list fills in ────────
const live = (line, extra = {}) => ({ id: line, line, status: "active", effectiveInDays: -100, renewalInDays: 200, coverages: [], ...extra });
const ended = (line, extra = {}) => live(line, { renewalInDays: -20, ...extra });
const statusOf = (asset, id, settings = SETTINGS, around) => {
  const a = analyzeAsset(asset, settings, around);
  return [...a.mustHave, ...a.recommended].find((c) => c.id === id);
};

test("a policy that shows a cover puts it in place, though `held` never listed it", () => {
  const { asset } = findAsset("harbor-dr"); // held: general-liability only; a BOP on file
  const c = statusOf(asset, "commercial-property");
  assert.equal(c.status, "in-place");
  assert.equal(c.basis, "policy");
});

test("a held cover whose only policy has ended is a gap, not in place", () => {
  const home = { type: "home", value: 400000, attrs: { floodZone: true }, held: ["flood"] };
  for (const p of [ended("Flood (NFIP)"), live("Flood (NFIP)", { status: "cancelled" })]) {
    const c = statusOf({ ...home, policies: [p] }, "flood");
    assert.equal(c.status, "gap");
    assert.equal(c.basis, "ended");
  }
  const renewed = statusOf({ ...home, policies: [ended("Flood (NFIP)"), live("Flood (NFIP)")] }, "flood");
  assert.equal(renewed.status, "in-place", "a newer policy of the same line replaces the ended one");
});

test("an auto policy proves collision only when it lists it", () => {
  const car = { type: "auto", held: [] };
  const liabilityOnly = live("Personal auto", { coverages: [{ label: "Bodily injury liability", limit: "$100K / $300K" }] });
  assert.equal(statusOf({ ...car, policies: [liabilityOnly] }, "auto-liability").status, "in-place");
  assert.equal(statusOf({ ...car, policies: [liabilityOnly] }, "auto-physical").status, "gap");
  const rejected = live("Personal auto", { coverages: [{ label: "Collision", limit: "Declined" }] });
  assert.equal(statusOf({ ...car, policies: [rejected] }, "auto-physical").status, "gap");
  const full = live("Personal auto", { coverages: [{ label: "Collision", limit: "ACV" }] });
  assert.equal(statusOf({ ...car, policies: [full] }, "auto-physical").status, "in-place");
});

test("a policy whose status is not on file does not put a cover in place", () => {
  const c = statusOf({ type: "auto", held: [], policies: [live("Personal auto", { status: null })] }, "auto-liability");
  assert.equal(c.status, "gap");
  assert.equal(c.basis, "unclear");
});

test("a cyber or professional liability policy is not general liability", () => {
  for (const line of ["Cyber liability", "Professional liability"]) {
    const c = statusOf({ type: "business", held: [], policies: [live(line)] }, "general-liability");
    assert.equal(c.status, "gap", line);
  }
});

test("an umbrella filed under another asset of the entity counts", () => {
  const home = { id: "h", type: "home", value: 900000, held: ["dwelling"], policies: [] };
  const car = { id: "c", type: "auto", held: [], policies: [live("Umbrella")] };
  assert.equal(statusOf(home, "umbrella").status, "gap");
  assert.equal(statusOf(home, "umbrella", SETTINGS, car.policies).status, "in-place");
  const both = entitySummary({ assets: [home, car] }, SETTINGS);
  const alone = entitySummary({ assets: [home, { ...car, policies: [] }] }, SETTINGS);
  assert.equal(alone.gaps - both.gaps, 1);
});

test("workers' compensation is a gap once staff are recorded, and is listed once", () => {
  const shop = (attrs) => ({ type: "business", held: [], attrs, policies: [] });
  assert.equal(statusOf(shop({ employees: 6 }), "workers-comp").status, "gap");
  assert.equal(statusOf(shop({}), "workers-comp").status, "suggested");
  const ids = analyzeAsset(shop({ employees: 6 }), SETTINGS).recommended.map((c) => c.id);
  assert.equal(ids.filter((id) => id === "workers-comp").length, 1);
});

test("an ended policy of a shared line does not take away a different held cover", () => {
  const shop = { type: "business", held: ["general-liability"], policies: [ended("Cyber liability")] };
  assert.equal(statusOf(shop, "general-liability").status, "in-place");
  assert.equal(statusOf({ ...shop, policies: [ended("General liability")] }, "general-liability").status, "gap");
});

test("a quoted or not-yet-started policy does not keep an ended one alive", () => {
  const home = (extra) => ({ type: "home", value: 1, attrs: { floodZone: true }, held: ["flood"], policies: [ended("Flood (NFIP)"), live("Flood (NFIP)", { id: "n", ...extra })] });
  assert.equal(statusOf(home({ status: "quoted" }), "flood").basis, "ended");
  const next = statusOf(home({ effectiveInDays: 5 }), "flood");
  assert.equal(next.status, "gap");
  assert.equal(next.basis, "pending");
});

test("words that say a cover is not carried do not prove it", () => {
  for (const limit of ["N/A", "Not carried", "No coverage", "Waived", "$0.00", "Declined"]) {
    const car = { type: "auto", held: [], policies: [live("Personal auto", { coverages: [{ label: "Collision", limit }] })] };
    assert.equal(statusOf(car, "auto-physical").status, "gap", limit);
  }
  const home = (e) => ({ type: "home", value: 1, held: [], policies: [live("Homeowners (HO-3)", { endorsements: [e] })] });
  assert.equal(statusOf(home("Water backup excluded"), "water-backup").status, "suggested");
  assert.equal(statusOf(home("Water backup $10K"), "water-backup").status, "in-place");
});

test("a home rented out is not asked for cover on belongings, and its liability is about tenants", () => {
  const ids = (meta) => analyzeAsset({ type: "home", meta, value: 1, held: [], policies: [] }, {}).mustHave.map((c) => c.id);
  assert.deepEqual(ids("Rental property"), ["dwelling", "home-liability"]);
  assert.deepEqual(ids("Rental property · Naples, FL"), ["dwelling", "home-liability"]);
  for (const lived of ["Primary home", "Condo", undefined, "Rental property manager's home"]) assert.deepEqual(ids(lived), ["dwelling", "home-liability", "home-contents"]);
  assert.match(statusOf({ type: "home", meta: "Rental property", held: [], policies: [] }, "home-liability").why, /tenant/);
});

test("a landlord policy, a business auto policy and an inland marine floater are recognised", () => {
  const rental = { type: "home", value: 1, held: [], policies: [live("Dwelling", { coverages: [{ label: "Personal liability", limit: "$300,000" }] })] };
  assert.equal(statusOf(rental, "home-liability").status, "in-place");
  assert.equal(statusOf({ type: "commercial-auto", held: [], policies: [live("Business auto")] }, "commercial-auto").status, "in-place");
  assert.equal(statusOf({ type: "valuables", held: [], policies: [live("Inland marine")] }, "valuables-floater").status, "in-place");
});

test("a policy that has not started outweighs the held list, unless another may be running", () => {
  const car = (...policies) => ({ type: "auto", held: ["auto-liability", "auto-physical"], policies });
  const next = live("Personal auto", { id: "n", effectiveInDays: 10 });
  for (const id of ["auto-liability", "auto-physical"]) {
    assert.equal(statusOf(car(next), id).basis, "pending", id);
    assert.equal(statusOf(car(next), id).status, "gap", id);
  }
  assert.equal(statusOf(car(next, live("Personal auto")), "auto-liability").status, "in-place", "the current policy still runs");
  assert.equal(statusOf(car(next, live("Personal auto", { status: null })), "auto-physical").basis, "marked");
});

test("a cover that only the renewal on file adds is still a gap, and says when it starts", () => {
  const liability = { coverages: [{ label: "Personal liability", limit: "$300,000" }] };
  const home = (next) => ({ type: "home", value: 1, held: [], policies: [live("Homeowners (HO-3)", { id: "now", coverages: [{ label: "Dwelling", limit: "$500,000" }], next })] });
  const next = live("Homeowners (HO-3)", { id: "next", effectiveInDays: 3, ...liability });
  const got = statusOf(home(next), "home-liability");
  assert.deepEqual([got.status, got.basis, got.policy.id], ["gap", "pending", "next"]);
  assert.equal(statusOf(home(next), "home-contents").basis, "missing", "the renewal does not carry it either");
  assert.equal(statusOf(home({ ...next, status: "cancelled" }), "home-liability").basis, "missing");
  assert.equal(statusOf(home(null), "home-liability").basis, "missing");
});

test("a policy that says it does not carry a cover never proves it, held list or not", () => {
  const row = (label, limit) => ({ label, limit });
  const car = (held, ...coverages) => ({ type: "auto", held, policies: [live("Personal auto", { coverages: [row("Collision", "ACV"), ...coverages] })] });
  for (const held of [[], ["auto-liability"]]) {
    assert.equal(statusOf(car(held, row("Bodily injury liability", "Not carried")), "auto-liability").status, "gap");
  }
  assert.equal(statusOf(car([], row("Uninsured motorist bodily injury", "Rejected")), "auto-liability").status, "in-place", "a different cover was turned down");
  assert.equal(statusOf(car([], row("Bodily injury liability", "$100K / $300K"), row("Liability, rented cars", "None")), "auto-liability").status, "in-place");
  const contentsOnly = { type: "home", value: 1, attrs: { floodZone: true }, held: [], policies: [live("Flood (NFIP)", { coverages: [row("Building", "Not covered"), row("Contents", "$50,000")] })] };
  assert.equal(statusOf(contentsOnly, "flood").status, "gap");
  const bop = { type: "business", held: [], policies: [live("Business owner's policy (BOP)", { coverages: [row("General liability", "Excluded")] })] };
  assert.equal(statusOf(bop, "general-liability").status, "gap");
});

test("collision without comprehensive, or the reverse, is not both", () => {
  const car = (collision, comprehensive, name = "Comprehensive") => ({ type: "auto", held: [], policies: [live("Personal auto", { coverages: [
    { label: "Collision", limit: collision }, { label: name, limit: comprehensive }] })] });
  assert.equal(statusOf(car("ACV", "Not carried"), "auto-physical").status, "gap");
  assert.equal(statusOf(car("Declined", "ACV"), "auto-physical").status, "gap");
  assert.equal(statusOf(car("ACV", "None", "Other than collision"), "auto-physical").status, "gap");
  assert.equal(statusOf(car("ACV", "ACV"), "auto-physical").status, "in-place");
});

test("a two-part cover is a gap when either part is turned down", () => {
  const status = (type, line, id, ...rows) => statusOf({ type, held: [id], policies: [live(line, { coverages: rows.map(([label, limit]) => ({ label, limit })) })] }, id).status;
  const bi = ["Bodily injury liability", "$250K / $500K"];
  for (const [type, line, id] of [["auto", "Personal auto", "auto-liability"], ["commercial-auto", "Commercial auto", "commercial-auto"]]) {
    assert.equal(status(type, line, id, bi, ["Property damage liability", "Not carried"]), "gap", id);
    assert.equal(status(type, line, id, bi, ["Property damage liability", "$100,000"]), "in-place", id);
    assert.equal(status(type, line, id, bi, ["Uninsured motorist property damage", "Rejected"]), "in-place", "a different cover was turned down");
  }
  const bop = "Business owner's policy (BOP)";
  assert.equal(status("business", bop, "commercial-property", ["Building", "$500,000"], ["Business personal property", "Not covered"]), "gap");
  assert.equal(status("business", bop, "commercial-property", ["Building", "Not covered"], ["Business personal property", "$80,000"]), "in-place", "a tenant insures no building");
});

test("a card counts one gap as one, and an entity adds up what is in place", () => {
  const car = (...held) => ({ type: "auto", held, policies: [] });
  assert.deepEqual(assetStatus(car("auto-liability"), SETTINGS), { cls: "gap", icon: "alert", label: "1 gap found", gaps: 1 });
  const cafe = { type: "business", held: ["general-liability"], policies: [], attrs: {} };
  assert.equal(assetStatus(cafe, SETTINGS).label, "2 gaps found");
  assert.deepEqual(entitySummary({ assets: [car("auto-liability", "auto-physical"), car("auto-liability"), { type: "unheard-of" }] }, SETTINGS), { assets: 3, inPlace: 3, gaps: 1 });
});

test("a home's value raises an umbrella, and one with no value on file does not", () => {
  const rec = (over, settings = SETTINGS) => analyzeAsset({ type: "home", held: [], policies: [], attrs: { floodZone: false }, ...over }, settings).recommended.map((c) => c.id);
  assert.deepEqual(rec({ value: 5000000 }), ["umbrella", "water-backup"]);
  assert.deepEqual(rec({ value: null }), ["water-backup"]);
  assert.deepEqual(rec({ value: 5000000 }, null), ["water-backup"], "no settings, no threshold");
});

test("turnover on file raises a commercial umbrella", () => {
  const rec = (attrs) => analyzeAsset({ type: "business", held: [], policies: [], attrs }, SETTINGS).recommended.map((c) => [c.id, c.status]);
  assert.ok(rec({ revenue: "9000000" }).some(([id, status]) => id === "commercial-umbrella" && status === "gap"));
  assert.deepEqual(rec({}), [["cyber", "suggested"], ["workers-comp", "suggested"]]);
});

test("an ended policy is replaced only by one that carries the same cover", () => {
  const ended = live("General liability", { renewalInDays: -5 });
  assert.equal(isReplaced(ended, [ended], []), false);
  assert.equal(isReplaced(ended, [ended, live("Business owner's policy (BOP)")], []), true);
  assert.equal(isReplaced(ended, [ended, live("Cyber liability")], []), false);
  assert.equal(isReplaced(ended, [ended], [live("General liability")]), false, "another asset's policy covers that asset");
  const umbrella = live("Personal umbrella", { renewalInDays: -5 });
  assert.equal(isReplaced(umbrella, [umbrella], [live("Umbrella")]), true, "an umbrella follows the household");
  const auto = live("Personal auto", { renewalInDays: -5 });
  assert.equal(isReplaced(auto, [auto], [live("Personal auto")]), false);
  assert.equal(isReplaced(auto, [auto, live("Personal auto", { effectiveInDays: 4 })], []), true, "next year's is on file");
  const odd = live("Pet health", { renewalInDays: -5 });
  assert.equal(isReplaced(odd, [odd, live("Travel")], []), false);
  assert.equal(isReplaced(odd, [odd, live(" pet health ")], []), true);
});

test("a policy that renews by itself has ended once another took over, and two unconfirmed ones do not replace each other", () => {
  const auto = (id, renewalInDays, over) => ({ id, line: "Personal auto", status: "active", autoRenew: true, renewalInDays, coverages: [], ...over });
  const read = (...policies) => { markReplaced([{ assets: [{ id: "car", type: "auto", policies }] }]); return policies.map((p) => (awaitingRenewal(p) ? "confirm" : hasEnded(p) ? "ended" : "in force")); };
  assert.deepEqual(read(auto("old", -5), auto("new", 360)), ["ended", "in force"]);
  assert.deepEqual(read(auto("a", -5), auto("b", -2)), ["confirm", "confirm"]);
  assert.deepEqual(read(auto("a", -5), auto("home", 200, { line: "Homeowners" })), ["confirm", "in force"]);
  assert.equal(read(auto("old", -5), auto("next", 375, { effectiveInDays: 10 }))[0], "confirm", "the next policy has not started");
  assert.equal(read(auto("old", -5), auto("next", 365, { effectiveInDays: 0 }))[0], "ended", "it starts today");
  const umbrellas = (old, other) => read(auto("old", -5, { line: old }), auto("other", 200, { line: other }))[0];
  assert.equal(umbrellas("Personal umbrella", "Commercial umbrella"), "confirm");
  assert.equal(umbrellas("Commercial umbrella", "Personal umbrella"), "confirm");
  assert.equal(umbrellas("Umbrella", "Personal umbrella"), "ended");
});
