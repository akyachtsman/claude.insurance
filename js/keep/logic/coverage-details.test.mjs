import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PANEL_STATES, LISTED_TYPES, askAbout, assetState, attrsInState, bandTitle, coverageDetails, homeForm, isListed, listOf, normal, officialName, plainPanel, shownPanel, withRecorded, textSays } from "./coverage-details.js";
import { stateName } from "./underwriting.js";
import { analyzeAsset } from "./analysis.js";
import { reviewAsset } from "./standards.js";
import { eventsFor, whatIf } from "./what-if.js";
import { SETTINGS } from "../../test-settings.mjs";
import { findAsset } from "../fixtures/sample.mjs";

const json = (name) => JSON.parse(readFileSync(new URL(`../../../content/${name}.json`, import.meta.url), "utf8"));
const DEFS = json("coverage-parameters");
const panelOf = (type, state) => json(`coverage-panels/${type}-${state.toLowerCase()}`);
const entries = (p) => [...p.top, ...p.common, ...(p.company || []), ...p.specialized];
const each = (fn) => LISTED_TYPES.forEach((type) => PANEL_STATES.forEach((state) => fn(panelOf(type, state), type, state)));

const live = (line, over = {}) => ({ id: line, line, carrier: "Acme", status: "active", renewalInDays: 200, effectiveInDays: -100, coverages: [], endorsements: [], deductibles: [], ...over });
const cover = (label, limit) => ({ label, limit });
const list = (type, state, policies, over = {}) => {
  const out = coverageDetails({ type, meta: "", facts: [], policies, ...over }, { defs: DEFS[listOf(type)], panel: shownPanel(panelOf(type, state), over.choices || {}), around: over.around });
  const rows = out.bands.flatMap((b) => b.rows);
  return { ...out, rows, row: (key) => rows.find((r) => r.key === key) };
};
const said = (r) => [r.status, r.value];

test("every panel is complete on its own and names only parameters that exist", () => {
  each((panel, type, state) => {
    assert.deepEqual([panel.asset, panel.state], [type, state]);
    const keys = entries(panel).map((e) => e.key);
    assert.equal(new Set(keys).size, keys.length, `${type} ${state} repeats a key`);
    const known = new Set(DEFS[listOf(type)].map((d) => d.key));
    assert.deepEqual(keys.filter((k) => !known.has(k)), []);
  });
  for (const type of LISTED_TYPES) {
    const used = new Set(PANEL_STATES.flatMap((s) => entries(panelOf(type, s)).map((e) => e.key)));
    assert.deepEqual(DEFS[listOf(type)].filter((d) => !used.has(d.key) || !d.key.startsWith(`${listOf(type)}.`) || !d.name || !d.pays), []);
  }
});

test("every row says the name policies use, and which ones nobody has confirmed", () => {
  const all = Object.values(DEFS).flat();
  for (const d of all) assert.match(d.official || "", /^[A-Z0-9][^“”]{2,79}$/, d.key);
  const of = (key) => officialName(all.find((d) => d.key === key));
  assert.equal(of("business.hired_auto"), "Official name: Hired and Non-Owned Auto Liability (HNOA)");
  assert.equal(of("home.dwelling"), "Official name: Dwelling (usually Coverage A)");
  assert.equal(of("auto.new_car"), "Commonly called: New Car Replacement");
  assert.equal(list("home", "CA", []).row("home.wraparound"), undefined);
  assert.equal(list("home", "CA", [live("Homeowners (HO-3)")]).row("home.dwelling").official, of("home.dwelling"));
  assert.deepEqual(["commercial-auto", "commercial-space"].map((t) => bandTitle("company", t)), ["Covers your business, not this vehicle", "Covers your business, not this property"]);
});

test("stacked or not is read from the uninsured motorist line, and its amount still counts", () => {
  const car = (label, limit) => list("auto", "FL", [live("Personal auto", { coverages: [cover(label, limit)] })]);
  for (const [label, choice] of [["Uninsured motorist (non-stacked)", "Non-stacked"], ["Stacked uninsured motorist", "Stacked"], ["UM - stacked, per person", "Stacked"]]) {
    const r = car(label, "$100,000");
    assert.deepEqual([said(r.row("auto.um")), said(r.row("auto.um_stacking"))], [["carried", "$100,000"], ["carried", choice]], label);
    assert.deepEqual(r.other, []);
  }
  for (const r of [car("Uninsured motorist", "$100,000"), car("Uninsured motorist (stacked)", "Rejected")]) assert.equal(r.row("auto.um_stacking").status, "none");
  const typed = (e) => said(list("auto", "FL", [live("Personal auto", { endorsements: [e] })]).row("auto.um_stacking"));
  assert.deepEqual(typed("Uninsured motorist (stacked) $100,000"), ["carried", "Stacked"]);
  for (const e of ["Uninsured motorist (stacked) excluded", "Stacked uninsured motorist rejected", "Excludes stacked uninsured motorist"]) assert.deepEqual(typed(e), ["none", ""], e);
  assert.equal(list("auto", "CA", []).row("auto.um_stacking"), undefined);
});

test("a cover is not read as a different one that sounds like it", () => {
  const truck = list("commercial-auto", "FL", [live("Commercial auto", { coverages: [cover("Bobtail liability", "$1,000,000"), cover("Fire and theft", "ACV"), cover("Garagekeepers", "$50,000")] })],
    { choices: { "fleet.off_duty": true, "fleet.specified_causes": true, "fleet.on_hook": true } });
  for (const key of ["fleet.off_duty", "fleet.specified_causes", "fleet.on_hook"]) assert.equal(truck.row(key).status, "none", key);
  assert.equal(truck.other[0].text.length, 3);
  const home = list("home", "CA", [live("Homeowners (HO-3)", { endorsements: ["Guaranteed replacement cost"] })]);
  assert.equal(home.row("home.extended_replacement").status, "none");
});

test("a state's panel never speaks of the other state", () => {
  each((panel, type, state) => {
    const others = PANEL_STATES.filter((s) => s !== state).map(stateName);
    for (const e of entries(panel)) for (const o of others) assert.ok(!JSON.stringify(e).includes(o), `${state} ${e.key} names ${o}`);
  });
  const has = (type, state, key) => entries(panelOf(type, state)).some((e) => e.key === key);
  assert.deepEqual(["CA", "FL"].map((s) => has("home", s, "home.earthquake")), [true, false]);
  assert.deepEqual(["CA", "FL"].map((s) => has("home", s, "home.wind_deductible")), [false, true]);
  assert.deepEqual(["CA", "FL"].map((s) => has("auto", s, "auto.pip")), [false, true]);
});

test("no label belongs to two parameters of one policy, except a combined liability limit", () => {
  for (const type of Object.keys(DEFS)) {
    for (const field of ["labels", "deductibles"]) {
      const owner = new Map();
      // A separate policy's "Building" deductible is its own, not the package policy's.
      for (const d of DEFS[type].filter((d) => field === "labels" || type !== "business" || !d.policy)) {
        for (const label of new Set((d[field] || []).map(normal))) {
          assert.ok(label, d.key);
          if (owner.has(label)) assert.deepEqual([owner.get(label), d.key], ["auto.bi", "auto.pd"], label);
          else owner.set(label, d.key);
        }
      }
    }
  }
});

test("the state comes from the client's answer, then from a written address", () => {
  const at = (over) => assetState({ name: "", meta: "", facts: [], attrs: {}, ...over });
  assert.equal(at({ meta: "Single-family home · Naples, FL" }), "FL");
  assert.equal(at({ facts: ["12 Hill Rd, Napa, CA 94558"] }), "CA");
  assert.equal(at({ facts: ["Miami, Florida"] }), "FL");
  assert.equal(at({ meta: "Home · Naples, FL", attrs: { uw: { state: "CA" } } }), "CA");
  for (const meta of ["Vehicle · financed", "Condo", "Home, large", "Naples FL", "Built by Smith, CO-OP"]) assert.equal(at({ meta }), "", meta);
  assert.deepEqual(attrsInState({ floodZone: true, uw: { traits: ["coastal"] } }, "FL"), { floodZone: true, uw: { traits: ["coastal"], state: "FL" } });
  assert.deepEqual(attrsInState(null, "CA"), { uw: { state: "CA" } });
});

test("the demo home reads from its three policies", () => {
  const { asset, entity } = findAsset("home-marina");
  const fresh = asset.policies.map((p) => ({ ...p, status: "active", renewalInDays: 100, effectiveInDays: -100 }));
  const r = list("home", "FL", fresh, { meta: asset.meta, around: entity.assets.flatMap((a) => a.policies || []) });
  assert.deepEqual(said(r.row("home.dwelling")), ["carried", "$920,000"]);
  assert.deepEqual(said(r.row("home.deductible")), ["carried", "$5,000 deductible"]);
  assert.deepEqual(said(r.row("home.wind_deductible")), ["carried", "2% ($18,400) deductible"]);
  assert.deepEqual(said(r.row("home.flood")), ["carried", "$250,000"]);
  assert.deepEqual(said(r.row("home.water_backup")), ["carried", "$10K"]);
  assert.deepEqual(said(r.row("home.ordinance_law")), ["carried", "25%"]);
  assert.deepEqual(said(r.row("home.windstorm_policy")), ["carried", "$920,000"]);
  assert.deepEqual(said(r.row("home.mold")), ["none", ""]);
  assert.equal(r.bands[0].rows[0].key, "home.dwelling");
  assert.equal(Object.values(r.counts).reduce((a, b) => a + b, 0), r.counts.total * 2, "every row is counted once");
  assert.equal(r.counts.total, r.rows.length);
});

test("a car: two amounts, a deductible, and extras without one", () => {
  const car = live("Personal auto", {
    coverages: [cover("Bodily injury (per person)", "$100,000"), cover("Bodily injury (per accident)", "$300,000"), cover("Collision", "ACV"), cover("Comprehensive", "ACV"), cover("Property damage liability", "$50,000")],
    endorsements: ["Roadside assistance", "Rental reimbursement $40/day, 30 days"], deductibles: [["Collision", "$500"], ["Comprehensive", "$0"]],
  });
  const r = list("auto", "CA", [car]);
  assert.deepEqual(said(r.row("auto.bi")), ["carried", "$100,000 / $300,000"]);
  assert.deepEqual(said(r.row("auto.collision")), ["carried", "$500 deductible"]);
  assert.deepEqual(said(r.row("auto.comprehensive")), ["carried", "No deductible"]);
  assert.deepEqual(said(r.row("auto.roadside")), ["carried", "Included"]);
  assert.deepEqual(said(r.row("auto.rental")), ["carried", "$40/day, 30 days"]);
  assert.equal(r.row("auto.pip"), undefined);
  assert.deepEqual(r.other, []);
  const one = list("auto", "FL", [live("Personal auto", { coverages: [cover("Combined single limit", "$500,000")] })]);
  assert.deepEqual([said(one.row("auto.bi")), said(one.row("auto.pd"))], [["carried", "$500,000"], ["carried", "$500,000"]]);
});

test("a label with one word more is not read, and is still shown as typed", () => {
  const r = list("home", "FL", [live("Homeowners (HO-3)", {
    coverages: [cover("Dwelling under renovation", "$10,000"), cover("Dwelling deductible", "$5,000")],
    endorsements: ["Water backup of the boat house $5K"], deductibles: [["Flood", "Separate NFIP policy"]],
  })]);
  for (const key of ["home.dwelling", "home.water_backup", "home.flood"]) assert.equal(r.row(key).status, "none", key);
  assert.deepEqual(r.other[0].text, ["Dwelling under renovation: $10,000", "Dwelling deductible: $5,000", "Water backup of the boat house $5K", "Flood deductible: Separate NFIP policy"]);
});

test("a dash only where a policy in force says so", () => {
  const no = { coverages: [cover("Flood", "Excluded"), cover("Water backup", "Not covered")], endorsements: ["Mold excluded", "Loss assessment waived"] };
  const r = list("home", "FL", [live("Homeowners (HO-3)", no)]);
  for (const key of ["home.flood", "home.water_backup", "home.mold", "home.loss_assessment"]) assert.deepEqual(said(r.row(key)), ["denied", ""], key);
  assert.equal(r.row("home.sinkhole").status, "none");
  const over = list("home", "FL", [live("Homeowners (HO-3)", { ...no, renewalInDays: -40 })]);
  assert.equal(over.row("home.flood").status, "none");
  const both = list("home", "FL", [live("Homeowners (HO-3)", no), live("Flood (NFIP)", { coverages: [cover("Building", "$250,000")] })]);
  assert.deepEqual(said(both.row("home.flood")), ["carried", "$250,000"]);
});

test("a deductible does not outweigh an exclusion on the same policy", () => {
  const r = list("auto", "CA", [live("Personal auto", { coverages: [cover("Collision", "Excluded")], deductibles: [["Collision", "$500"]] })]);
  assert.deepEqual([said(r.row("auto.collision")), r.counts.carried], [["denied", ""], 0]);
  assert.deepEqual(r.other[0].text, ["Collision deductible: $500"]);
});

test("an exclusion in force outranks a policy that has ended, and both are shown", () => {
  const no = live("Homeowners (HO-3)", { id: "now", coverages: [cover("Water backup", "Excluded"), cover("Flood", "Excluded")] });
  const was = live("Homeowners (HO-3)", { id: "was", renewalInDays: -90, coverages: [cover("Water backup", "$10,000")] });
  const row = list("home", "FL", [was, no]).row("home.water_backup");
  assert.deepEqual([said(row), row.from.map((f) => f.policy.id)], [["denied", ""], ["now", "was"]]);
  const flood = live("Flood (NFIP)", { status: null, coverages: [cover("Building", "$250,000")] });
  assert.deepEqual(said(list("home", "FL", [no, flood]).row("home.flood")), ["unclear", "$250,000"]);
});

test("an amount of nothing is not covered, as a coverage or an endorsement", () => {
  const r = list("home", "FL", [live("Homeowners (HO-3)", { coverages: [cover("Mold", "$0"), cover("Inflation guard", "0%")], endorsements: ["Water backup $0", "Ordinance or law 0%", "Loss assessment $1,000"] })]);
  for (const key of ["home.mold", "home.inflation_guard", "home.water_backup", "home.ordinance_law"]) assert.equal(r.row(key).status, "denied", key);
  assert.deepEqual(said(r.row("home.loss_assessment")), ["carried", "$1,000"]);
});

test("ended, not started and unconfirmed policies are not carried", () => {
  const flood = (over) => list("home", "FL", [live("Flood (NFIP)", { coverages: [cover("Building", "$250,000")], ...over })]);
  assert.equal(flood({ renewalInDays: -40 }).row("home.flood").status, "ended");
  assert.equal(flood({ status: "cancelled" }).row("home.flood").status, "ended");
  assert.equal(flood({ effectiveInDays: 9 }).row("home.flood").status, "pending");
  assert.equal(flood({ status: null }).row("home.flood").status, "unclear");
  assert.equal(flood({ status: null }).counts.carried, 0);
  assert.deepEqual(flood({ renewalInDays: -40, coverages: [cover("Odd", "$1")] }).other, []);
});

test("rows that cannot apply are left out", () => {
  assert.equal(list("auto", "CA", []).row("auto.gap"), undefined);
  assert.ok(list("auto", "CA", [], { meta: "Vehicle · financed" }).row("auto.gap"));
  assert.ok(list("auto", "CA", [live("Personal auto", { interests: [["Lienholder", "Bank"]] })]).row("auto.gap"));
  const condo = list("home", "FL", [], { meta: "Condo" });
  assert.equal(condo.row("home.other_structures"), undefined);
  assert.equal(condo.bands[0].rows.at(-1).key, "home.loss_assessment");
  assert.equal(list("home", "FL", [live("Renters")]).row("home.dwelling"), undefined);
  assert.equal(list("home", "FL", []).row("home.windstorm_policy"), undefined);
  assert.equal(list("home", "FL", [live("Homeowners (HO-3)", { endorsements: ["Windstorm or hail exclusion"] })]).row("home.windstorm_policy").status, "denied");
  assert.deepEqual(said(list("home", "FL", [live("Windstorm", { coverages: [cover("Wind / hail", "$920,000")] })]).row("home.windstorm_policy")), ["carried", "$920,000"]);
  assert.equal(homeForm({ meta: "Rental property", policies: [] }), "landlord");
});

test("a FAIR Plan policy brings its two rows, and the wrap-around is its own policy", () => {
  assert.equal(list("home", "CA", [live("Homeowners (HO-3)")]).row("home.fair_plan"), undefined);
  const fair = live("Dwelling", { carrier: "California FAIR Plan", coverages: [cover("Dwelling", "$900,000")] });
  const r = list("home", "CA", [fair]);
  assert.deepEqual([r.row("home.fair_plan").status, r.row("home.wraparound").status], ["carried", "none"]);
  assert.deepEqual(said(r.row("home.dwelling")), ["carried", "$900,000"]);
  const both = list("home", "CA", [fair, live("Difference in conditions", { coverages: [cover("Personal liability", "$300,000")] })]);
  assert.equal(both.row("home.wraparound").status, "carried");
  assert.deepEqual(said(both.row("home.liability")), ["carried", "$300,000"]);
  assert.deepEqual(both.other, []);
});

test("an umbrella on another asset of the owner counts, and nothing else there does", () => {
  const around = [live("Umbrella", { coverages: [cover("Each occurrence", "$1M")] }), live("Flood (NFIP)", { id: "x" })];
  const r = list("home", "FL", [], { around });
  assert.deepEqual(said(r.row("home.umbrella")), ["carried", "$1M"]);
  assert.equal(r.row("home.flood").status, "none");
  assert.deepEqual(r.other, []);
});

test("the plain list has only what every state's list has, and none of their notes", () => {
  for (const type of LISTED_TYPES) {
    const panels = PANEL_STATES.map((s) => panelOf(type, s)), plain = plainPanel(panels);
    const keys = entries(plain).map((e) => e.key);
    for (const p of panels) assert.ok(keys.every((k) => entries(p).some((e) => e.key === k)));
    assert.ok(entries(plain).every((e) => !e.note && !e.source));
    assert.ok(plain.top.length >= 3);
  }
});

test("what the broker recorded outranks the policy's text", () => {
  const ho = live("Homeowners (HO-3)", {
    coverages: [cover("Dwelling", "$500,000"), cover("Personal liability", "$300,000")], endorsements: ["Water backup $10K"], termsCheckedAt: "2026-12-26T00:00:00Z",
    terms: { "home.dwelling": { has: true, value: "$700,000" }, "home.water_backup": { has: false, value: "" }, "home.mold": { has: true, value: "" }, "home.deductible": { has: true, value: "2%" }, "home.flood": { has: false, value: "" } },
  });
  const { row, other } = list("home", "FL", [ho]);
  assert.deepEqual(said(row("home.dwelling")), ["carried", "$700,000"]);
  assert.deepEqual(said(row("home.water_backup")), ["denied", ""]);
  assert.deepEqual(said(row("home.mold")), ["carried", "Included"]);
  assert.deepEqual(said(row("home.deductible")), ["carried", "2% deductible"]);
  assert.deepEqual(said(row("home.liability")), ["carried", "$300,000"], "a row nobody recorded still reads the text");
  assert.deepEqual([row("home.water_backup").recorded, row("home.liability").recorded], [true, false]);
  assert.deepEqual(other, []);
  // Left out of the home policy, and carried on its own.
  const flood = live("Flood (NFIP)", { coverages: [cover("Building", "$250,000")] });
  assert.deepEqual(list("home", "FL", [ho, flood]).row("home.flood").status, "carried");
  // Only a policy in force can say that a cover is absent.
  assert.equal(list("home", "FL", [{ ...ho, renewalInDays: -40 }]).row("home.mold").status, "ended");
  assert.equal(list("home", "FL", [{ ...ho, renewalInDays: -40 }]).row("home.flood").status, "none");
});

test("clients see the rows the brokerage ticked, and a hidden row's text is not lost", () => {
  const ho = live("Homeowners (HO-3)", { endorsements: ["Water backup $10K"] });
  const { row, counts, other } = list("home", "FL", [ho], { choices: { "home.water_backup": false, "home.cyber": true, "home.gone": true } });
  assert.equal(row("home.water_backup"), undefined);
  assert.equal(row("home.cyber").status, "none");
  assert.equal(counts.total, list("home", "FL", [ho]).counts.total);
  assert.deepEqual(other[0].text, ["Water backup $10K"]);
});

test("a row's question fits what is known about it", () => {
  const asset = { type: "home", name: "Lake house" };
  const { row } = list("home", "FL", [live("Homeowners", { terms: { "home.mold": { has: false, value: "" } } })]);
  const gap = askAbout(row("home.mold"), asset), unknown = askAbout(row("home.sinkhole"), asset);
  assert.equal(gap.subject, "Ask about Mold and rot");
  assert.equal(gap.policyId, "Homeowners");
  assert.equal(unknown.subject, "Do I have Sinkhole?");
  assert.equal(unknown.context, "Sinkhole · Lake house");
});

test("every other page reads what the broker recorded, not what was typed", () => {
  const ho = live("Homeowners (HO-3)", {
    coverages: [{ ...cover("Dwelling", "$500K"), recommended: "$900,000" }, cover("Personal liability per occurrence", "$100,000"), cover("Loss of use", "$50,000")], endorsements: ["Water backup $10K", "Ordinance or law 25%"],
    terms: { "home.dwelling": { has: true, value: "$500,000" }, "home.liability": { has: true, value: "$500,000" }, "home.water_backup": { has: false, value: "" }, "home.mold": { has: false, value: "" } },
  });
  const now = withRecorded(ho, DEFS.home);
  assert.deepEqual(now.coverages, [ho.coverages[0], { label: "Personal liability", limit: "$500,000" }, ho.coverages[2], { label: "Water backup", limit: "Not covered" }]);
  assert.deepEqual(now.endorsements, ["Ordinance or law 25%"]);
  assert.deepEqual(now.typed.coverages, ho.coverages);
  const bare = withRecorded(live("Homeowners", { terms: { "home.liability": { has: true, value: "$300,000" }, "home.personal_property": { has: false, value: "" } } }), DEFS.home);
  const check = (id) => analyzeAsset({ type: "home", attrs: {}, held: ["home-contents"], policies: [bare] }, {}).mustHave.find((c) => c.id === id).basis;
  assert.deepEqual([check("home-liability"), check("home-contents")], ["policy", "missing"]);
});

test("a recorded cover replaces its own rows and no other's", () => {
  const rec = (line, coverages, terms, over = {}) => withRecorded(live(line, { coverages, terms, ...over }), /auto/i.test(line) ? DEFS.auto : DEFS.home);
  const yes = (value) => ({ has: true, value }), no = { has: false, value: "" };
  const house = [cover("Dwelling", "$500,000"), cover("Personal property", "$250,000")];
  assert.deepEqual(rec("Homeowners", house, { "home.flood": no }).coverages, [...house, cover("Flood", "Not covered")]);
  assert.deepEqual(rec("Flood (NFIP)", [cover("Building", "$250,000"), cover("Contents", "$100,000")], { "home.flood": yes("$200,000") }).coverages, [cover("Building", "$200,000"), cover("Contents", "$100,000")]);
  assert.deepEqual(rec("Homeowners", [cover("Liability", "$300,000")], { "home.liability": no }).coverages, [cover("Personal liability", "Not covered")]);
  // Once half of a combined limit changes, the other half goes on in a row of its own.
  const csl = [cover("Combined single limit", "$500,000")];
  assert.deepEqual(rec("Personal auto", csl, { "auto.bi": yes("$500,000"), "auto.pd": yes("$500,000") }).coverages, csl);
  assert.deepEqual(rec("Personal auto", csl, { "auto.bi": yes("$100,000 / $300,000") }).coverages, [cover("Bodily injury liability", "$100,000 / $300,000"), cover("Property damage liability", "$500,000")]);
  const half = rec("Personal auto", csl, { "auto.bi": no, "auto.pd": yes("$500,000") });
  assert.deepEqual(half.coverages, [cover("Bodily injury liability", "Not covered"), cover("Property damage liability", "$500,000")]);
  assert.equal(analyzeAsset({ type: "auto", attrs: {}, held: [], policies: [half] }, {}).mustHave.find((c) => c.id === "auto-liability").basis, "missing");
  assert.deepEqual(rec("Personal auto", csl, { "auto.bi": yes("$100,000 / $300,000"), "auto.pd": yes("$50,000") }).coverages, [cover("Bodily injury liability", "$100,000 / $300,000"), cover("Property damage liability", "$50,000")]);
  const said = (text) => rec("Personal auto", [], { "auto.bi": text.includes("excluded") ? yes("$100,000") : no }, { endorsements: [text] }).endorsements;
  assert.deepEqual([said("Combined single limit $500,000"), said("Liability CSL excluded")], [["Property damage liability $500,000"], ["Property damage liability excluded"]]);
  // So does half of "Physical damage", and advice stays while the new limit is below it.
  assert.deepEqual(rec("Personal auto", [cover("Physical damage", "$30,000")], { "auto.collision": no }).coverages, [cover("Collision", "Not covered"), cover("Comprehensive", "$30,000")]);
  const advised = (value) => rec("Homeowners", [{ ...cover("Personal liability", "$300,000"), recommended: "$500,000" }], { "home.liability": yes(value) }).coverages[0].recommended;
  assert.deepEqual([advised("$400,000"), advised("$500,000")], ["$500,000", undefined]);
  // A limit typed as two rows is the same amount as the pair.
  const split = [cover("Bodily injury per person", "$100,000"), cover("Bodily injury per accident", "$300,000")];
  assert.deepEqual(rec("Personal auto", split, { "auto.bi": yes("$100,000 / $300,000") }).coverages, split);
  assert.deepEqual(rec("Personal auto", split, { "auto.bi": yes("$300,000") }).coverages, [cover("Bodily injury liability", "$300,000")]);
});

test("a recorded cover outranks the exclusion typed beside it", () => {
  const said = ["Flood excluded", "Flood coverage is excluded", "Excludes flood", "Mold excluded"];
  const ho = withRecorded(live("Homeowners", { coverages: [cover("Dwelling", "$500,000")], endorsements: said, terms: { "home.flood": { has: true, value: "$250,000" } } }), DEFS.home);
  assert.deepEqual(ho.endorsements, ["Mold excluded"]);
  // On a flood policy the value is the building's, so what it says of contents stays.
  const nfip = withRecorded(live("Flood (NFIP)", { endorsements: ["Contents excluded", "Building excluded"], terms: { "home.flood": { has: true, value: "$250,000" } } }), DEFS.home);
  assert.deepEqual([nfip.endorsements, nfip.coverages], [["Contents excluded"], [cover("Building", "$250,000")]]);
  const asset = { type: "home", policies: [ho] };
  const answer = whatIf({ asset, entity: { assets: [asset] }, event: eventsFor(asset).find((e) => e.id === "flood"), loss: 100000 });
  assert.equal(answer.pays, 100000);
});

test("an endorsement's amount holds when the broker records the cover without one", () => {
  const terms = { "home.flood": { has: true, value: "" }, "home.ordinance_law": { has: true, value: "" } };
  const rec = (coverages, endorsements) => withRecorded(live("Homeowners", { coverages, endorsements, terms }), DEFS.home);
  const house = cover("Dwelling", "$500,000");
  const ho = rec([house], ["Flood $250,000", "Ordinance or law 25%", "Flood excluded"]);
  assert.deepEqual(ho.coverages, [house, cover("Flood", "$250,000")]);
  assert.deepEqual(ho.endorsements, [`${DEFS.home.find((d) => d.key === "home.ordinance_law").name} 25%`]);
  const asset = { type: "home", policies: [ho] };
  assert.equal(whatIf({ asset, entity: { assets: [asset] }, event: eventsFor(asset).find((e) => e.id === "flood"), loss: 400000 }).pays, 250000);
  // A row that says only "Included" takes the amount; one with an amount keeps it.
  assert.deepEqual(rec([house, cover("Flood", "Included")], ["Flood $250,000"]).coverages, [house, cover("Flood", "$250,000")]);
  const both = rec([house, cover("Flood", "$100,000")], ["Flood $250,000"]);
  assert.deepEqual([both.coverages, both.endorsements], [[house, cover("Flood", "$100,000")], ["Flood $250,000"]]);
  assert.equal(list("home", "FL", [live("Homeowners", { endorsements: ["Flood $250,000"], terms })]).row("home.flood").value, "$250,000");
});

test("What if follows a recorded earthquake, umbrella or wind answer", () => {
  const pays = (id, policies) => { const asset = { type: "home", policies }; return whatIf({ asset, entity: { assets: [asset] }, event: eventsFor(asset).find((e) => e.id === id), loss: 1000000 }); };
  const rec = (line, coverages, terms) => withRecorded(live(line, { coverages: coverages.map(([l, v]) => cover(l, v)), terms }), DEFS.home);
  const yes = (value) => ({ has: true, value }), no = { has: false, value: "" };
  const house = ["Dwelling", "$500,000"];
  assert.equal(pays("quake", [rec("Homeowners", [house, ["Earthquake", "$200,000"]], { "home.earthquake": no })]).pays, 0);
  assert.equal(pays("quake", [rec("Homeowners", [house], { "home.earthquake": yes("$300,000") })]).pays, 300000);
  assert.equal(pays("quake", [rec("Earthquake", [["Dwelling", "$200,000"]], { "home.earthquake": yes("$400,000") })]).pays, 400000);
  assert.deepEqual(rec("Personal umbrella", [["Personal liability", "$1,000,000"], ["Each occurrence", "$1,000,000"]], { "home.umbrella": yes("$2,000,000") }).coverages, [cover("Personal liability", "$2,000,000")]);
  const dropped = rec("Personal umbrella", [["Each occurrence", "$1,000,000"]], { "home.umbrella": no });
  const check = analyzeAsset({ type: "home", attrs: {}, held: [], value: 2000000, policies: [dropped] }, SETTINGS);
  assert.equal([...check.mustHave, ...check.recommended].find((c) => c.id === "umbrella").basis, "missing");
  assert.deepEqual(rec("Windstorm", [], { "home.windstorm_policy": yes("$400,000") }).coverages, [cover("Building", "$400,000")]);
  // No separate wind policy is not a home policy without wind cover.
  assert.deepEqual(rec("Homeowners", [house, ["Windstorm", "Included"]], { "home.windstorm_policy": no }).coverages, [cover(...house), cover("Windstorm", "Included")]);
});

test("a cover outside the main ones changes where it was typed, and adds nothing elsewhere", () => {
  const terms = { "home.ordinance_law": { has: true, value: "50%" }, "home.loss_of_use": { has: true, value: "$80,000" }, "home.mold": { has: false, value: "" }, "home.matching": { has: true, value: "" } };
  const now = withRecorded(live("Homeowners", { coverages: [cover("Loss of use", "$50,000")], endorsements: ["Ordinance or law 25%", "Mold excluded"], terms }), DEFS.home);
  assert.deepEqual(now.coverages, [cover("Loss of use", "$80,000")]);
  assert.deepEqual(now.endorsements, [`${DEFS.home.find((d) => d.key === "home.ordinance_law").name} 50%`, "Mold excluded"]);
});

test("a flood limit a broker records is still checked against the home", () => {
  const flood = (value) => withRecorded(live("Flood (NFIP)", { coverages: [cover("Building", "$100,000")], terms: { "home.flood": { has: true, value } } }), DEFS.home);
  const found = (value) => reviewAsset({ type: "home", value: 500000, policies: [flood(value)] }, SETTINGS).findings.some((f) => f.id === "limit-flood");
  assert.deepEqual([found("$200,000"), found("$250,000")], [true, false]);
});

test("a recorded deductible reaches every page", () => {
  const rec = (line, deductibles, terms) => withRecorded(live(line, { deductibles, terms }), /auto/i.test(line) ? DEFS.auto : DEFS.home);
  assert.deepEqual(rec("Homeowners", [["All perils", "$1,000"], ["Hurricane", "2%"]], { "home.deductible": { has: true, value: "$10,000" } }).deductibles, [["Hurricane", "2%"], ["All perils", "$10,000"]]);
  const car = rec("Personal auto", [["Comprehensive", "$250"]], { "auto.collision": { has: true, value: "$500" }, "auto.comprehensive": { has: false, value: "" } });
  assert.deepEqual(car.deductibles, [["Collision", "$500"]]);
  assert.deepEqual(car.coverages, [cover("Collision", "Included"), cover("Comprehensive", "Not covered")]);
});

test("a business reads its package policy, and the policies that follow the company", () => {
  const bop = live("Business owner's policy (BOP)", { coverages: [cover("General liability", "$1M / $2M"), cover("Business income", "12 months")], endorsements: ["Spoilage"], deductibles: [["Property", "$2,500"]] });
  const wc = live("Workers' compensation"), van = live("Commercial auto", { coverages: [cover("Liability (CSL)", "$1,000,000")], endorsements: ["Hired & non-owned auto"] });
  const cafe = { type: "business", name: "Coastal Cafe", meta: "Café / coffee shop", facts: [], attrs: {}, policies: [bop] };
  const rows = (asset, around = []) => {
    const got = coverageDetails(asset, { defs: DEFS.business, panel: panelOf(asset.type, "FL"), around: [...asset.policies, ...around] }).bands.flatMap((b) => b.rows);
    return (key) => { const r = got.find((x) => x.key === `business.${key}`); return r && [r.status, r.value]; };
  };
  const at = rows(cafe, [wc, van]);
  assert.deepEqual(at("liability"), ["carried", "$1M / $2M"]);
  assert.deepEqual(at("income"), ["carried", "12 months"]);
  assert.deepEqual(at("deductible"), ["carried", "$2,500 deductible"]);
  assert.deepEqual(at("workers_comp"), ["carried", "Included"]);
  assert.deepEqual(at("wc_states"), ["none", ""], "a policy does not prove its own details");
  assert.deepEqual([at("hired_auto"), at("auto")], [["carried", "Included"], ["carried", "$1,000,000"]]);
  assert.deepEqual([at("umbrella_retention"), at("professional_retention")], [["none", ""], ["none", ""]], "a package policy's deductible is not theirs");
  assert.deepEqual([at("spoilage")[0], at("building")[0], at("improvements")[0]], ["carried", "none", "none"]);
  // The owner's personal car and umbrella are not the company's.
  const own = rows(cafe, [live("Personal auto", { coverages: [cover("Bodily injury", "$100,000 / $300,000")] }), live("Personal umbrella")]);
  assert.deepEqual([own("auto"), own("umbrella")], [undefined, ["none", ""]]);
  // Rows that cannot apply stay out, unless a policy shows them.
  const shop = rows({ type: "commercial-space", name: "Unit 4 (leased)", meta: "", facts: [], attrs: { employees: 0 }, policies: [live("Commercial property", { coverages: [cover("Building", "$1")] })] });
  assert.deepEqual([shop("workers_comp"), shop("liquor"), shop("rental_income"), shop("building")], [undefined, undefined, undefined, ["carried", "$1"]]);
});

test("a recorded business cover is what the rest of the app reads", () => {
  const rec = (line, over, terms) => withRecorded(live(line, { ...over, terms }), DEFS.business);
  const yes = (value) => ({ has: true, value }), no = { has: false, value: "" };
  const bop = rec("Business owner's policy (BOP)", { coverages: [cover("Business personal property", "$180,000")], deductibles: [["Property", "$2,500"]] },
    { "business.contents": yes("$250,000"), "business.liability": no, "business.deductible": yes("$5,000") });
  assert.deepEqual(bop.coverages, [cover("Business personal property", "$250,000"), cover("General liability", "Not covered")]);
  assert.deepEqual(bop.deductibles, [["Property", "$5,000"]]);
  const check = analyzeAsset({ type: "business", attrs: {}, held: [], policies: [bop] }, SETTINGS);
  assert.deepEqual(check.mustHave.map((c) => [c.id, c.basis]), [["general-liability", "missing"], ["business-income", "missing"], ["commercial-property", "policy"]]);
  const none = rec("Workers' compensation", {}, { "business.workers_comp": no });
  const staffed = analyzeAsset({ type: "business", attrs: { employees: 6 }, held: [], policies: [none] }, SETTINGS);
  assert.notEqual([...staffed.mustHave, ...staffed.recommended].find((c) => c.id === "workers-comp").status, "in-place");
  assert.deepEqual(rec("Workers' compensation", {}, { "business.workers_comp": yes("As the law requires"), "business.wc_states": yes("FL") }).coverages, [cover("Workers' compensation", "As the law requires")]);
});

test("a business vehicle, a boat and land read their own policies", () => {
  const read = (type, state, policies, over) => { const got = list(type, state, policies, over); return (key) => { const r = got.row(key); return r && said(r); }; };
  const van = read("commercial-auto", "FL", [
    live("Commercial auto", { coverages: [cover("Liability (CSL)", "$1,000,000"), cover("Collision", "ACV")], endorsements: ["Hired & non-owned auto"], deductibles: [["Collision", "$1,000"]] }),
    live("Motor truck cargo", { coverages: [cover("Per vehicle", "$100,000")] })]);
  assert.deepEqual(["liability", "collision", "hired_auto", "cargo", "pip", "gap"].map((k) => van(`fleet.${k}`)),
    [["carried", "$1,000,000"], ["carried", "$1,000 deductible"], ["carried", "Included"], ["carried", "$100,000"], ["none", ""], undefined]);
  assert.equal(read("commercial-auto", "CA", [])("fleet.pip"), undefined);
  const boat = read("watercraft", "FL", [live("Watercraft", { coverages: [cover("Hull (agreed value)", "$140,000"), cover("Protection & indemnity", "$500,000")], deductibles: [["Hull", "2%"], ["Named storm", "5%"]] })]);
  assert.deepEqual(["hull", "liability", "hull_deductible", "storm_deductible", "towing"].map((k) => boat(`boat.${k}`)),
    [["carried", "$140,000"], ["carried", "$500,000"], ["carried", "2% deductible"], ["carried", "5% deductible"], ["none", ""]]);
  assert.deepEqual(read("other", "CA", [live("Vacant land liability", { coverages: [cover("Each occurrence", "$300,000")] })], { meta: "Land / vacant lot" })("land.liability"), ["carried", "$300,000"]);
  assert.deepEqual([["other", "Land / vacant lot"], ["other", "Other asset"], ["other", "Pilot plant"], ["watercraft", ""], ["person", "Land"]].map(([type, meta]) => isListed({ type, meta, name: "" })), [true, false, false, true, false]);
});

test("a fact of \"None\" is the fact, and never a missing cover", () => {
  for (const [type, defs] of Object.entries(DEFS)) for (const def of defs.filter((d) => d.fact && d.value !== "deductible" && d.labels.length)) {
    for (const value of ["None", "0%"]) {
      const says = textSays(def, live("Policy", { coverages: [cover(def.labels[0], value)] }), type, defs);
      if (says) assert.deepEqual([says.carries, says.value], [true, value], def.key);
    }
  }
  const boat = (limit) => said(list("watercraft", "FL", [live("Watercraft", { coverages: [cover("Lay-up period", limit)] })]).row("boat.layup"));
  assert.deepEqual([boat("None"), boat("Not covered")], [["carried", "None"], ["denied", ""]]);
  const hull = said(list("watercraft", "FL", [live("Watercraft", { coverages: [cover("Hull", "None")] })]).row("boat.hull"));
  assert.deepEqual(hull, ["denied", ""], "a cover of none is no cover");
});

test("what a van's policy covers besides the van is a group of its own", () => {
  const van = live("Commercial auto", { coverages: [cover("Liability (CSL)", "$1,000,000")], endorsements: ["Hired & non-owned auto"] });
  const plain = plainPanel(PANEL_STATES.map((s) => panelOf("commercial-auto", s)));
  for (const panel of [...PANEL_STATES.map((s) => panelOf("commercial-auto", s)), plain]) {
    const { bands } = coverageDetails({ type: "commercial-auto", meta: "", facts: [], policies: [van] }, { defs: DEFS.fleet, panel: shownPanel(panel, {}) });
    assert.deepEqual(bands.filter((b) => b.rows.length).map((b) => b.id), ["top", "common", "company"], panel.state);
    assert.deepEqual(bands.find((b) => b.id === "company").rows.map((r) => [r.key, r.status]), [["fleet.hired_auto", "carried"], ["fleet.hired_damage", "none"]]);
  }
  // One cover, one name, wherever it is listed.
  const [a, b] = ["fleet", "business"].map((k) => DEFS[k].find((d) => d.key === `${k}.hired_auto`));
  assert.deepEqual([a.name, a.pays], [b.name, b.pays]);
});

test("items a policy names one by one are the valuables it lists", () => {
  const items = [cover("Diamond ring", "$22,000"), cover("Watch", "$15,000"), cover("Necklace", "$11,000")];
  const floater = (over) => live("Scheduled personal property", { coverages: items, endorsements: ["Worldwide coverage"], deductibles: [["All-peril", "$0"]], ...over });
  const got = list("valuables", "CA", [floater()]);
  assert.deepEqual(["scheduled", "worldwide", "deductible", "blanket"].map((k) => said(got.row(`valuables.${k}`))),
    [["carried", "$48,000"], ["carried", "Included"], ["carried", "No deductible"], ["none", ""]]);
  assert.deepEqual(got.row("valuables.scheduled").from[0].text, ["Diamond ring: $22,000", "Watch: $15,000", "Necklace: $11,000"]);
  assert.deepEqual(got.other, []);
  // With an amount missing, the total is not known.
  const partly = list("valuables", "CA", [floater({ coverages: [items[0], cover("Watch", "To be confirmed")] })]).row("valuables.scheduled");
  assert.deepEqual([partly.value, partly.from[0].text], ["Included", ["Diamond ring: $22,000", "Watch: To be confirmed"]]);
  // A row for the whole schedule is never added to its items, whatever it is called.
  const noun = ["", " limit", " value", " amount", " items", " property", " personal property", " articles", " schedule", " coverage", " for rings"];
  for (const label of ["Total", "Aggregate", "Combined", "Overall", "Scheduled total", "Blanket total"].flatMap((w) => noun.map((n) => w + n))) {
    const { value } = list("valuables", "CA", [floater({ coverages: [...items, cover(label, "$37,000")] })]).row("valuables.scheduled");
    assert.ok(["$37,000", "Included"].includes(value) || (/^Blanket/.test(label) && value === "$48,000"), `${label}: ${value}`);
  }
  const totalled = list("valuables", "CA", [floater({ coverages: [...items, cover("Total", "$37,000")] })]).row("valuables.scheduled");
  assert.equal(totalled.value, "$37,000");
  assert.deepEqual(withRecorded(floater({ coverages: [...items, cover("Total", "$37,000")], terms: { "valuables.scheduled": { has: true, value: "$40,000" } } }), DEFS.valuables).coverages, [...items, cover("Total scheduled", "$40,000")]);
  // A total the policy states wins, and a percentage is no item.
  assert.equal(list("valuables", "CA", [floater({ coverages: [...items, cover("Total scheduled", "$50,000"), cover("Market value", "150%")] })]).row("valuables.scheduled").value, "$50,000");
  // The broker's total stands beside the items; "not on the policy" takes them away.
  const rec = (entry) => withRecorded(floater({ terms: { "valuables.scheduled": entry } }), DEFS.valuables).coverages;
  assert.deepEqual(rec({ has: true, value: "$48,000" }), items);
  assert.deepEqual(rec({ has: true, value: "" }), items);
  assert.deepEqual(rec({ has: true, value: "$60,000" }), [...items, cover("Total scheduled", "$60,000")]);
  assert.deepEqual(rec({ has: false, value: "" }), [cover("Total scheduled", "Not covered")]);
  const stated = floater({ coverages: [...items, cover("Total scheduled", "$50,000")], terms: { "valuables.scheduled": { has: true, value: "$48,000" } } });
  assert.deepEqual(withRecorded(stated, DEFS.valuables).coverages, [...items, cover("Total scheduled", "$48,000")], "a corrected total replaces the typed one");
  const check = (entry) => analyzeAsset({ type: "valuables", attrs: {}, held: [], policies: [withRecorded(floater({ terms: { "valuables.scheduled": entry } }), DEFS.valuables)] }, SETTINGS).mustHave[0].basis;
  assert.deepEqual([check({ has: true, value: "$60,000" }), check({ has: false, value: "" })], ["policy", "missing"]);
  const beside = (label, limit) => analyzeAsset({ type: "valuables", attrs: {}, held: [], policies: [withRecorded(floater({ coverages: [cover(label, limit)], terms: { "valuables.scheduled": { has: false, value: "" } } }), DEFS.valuables)] }, SETTINGS).mustHave[0].basis;
  assert.deepEqual([beside("Blanket", "$50,000"), beside("Unscheduled items", "$50,000"), beside("Blanket", "Not covered")], ["policy", "policy", "missing"]);
  const stolen = (coverages, terms = {}) => {
    const asset = { type: "valuables", attrs: {}, held: [], policies: [withRecorded(floater({ coverages, terms }), DEFS.valuables)] };
    return whatIf({ asset, entity: { assets: [asset] }, event: eventsFor(asset)[0], loss: 20000 }).pays;
  };
  const no = { "valuables.scheduled": { has: false, value: "" } }, watch = cover("Watch", "To be confirmed");
  assert.deepEqual([stolen(items), stolen(items, no), stolen([...items, cover("Worldwide", "Included")], no)], [20000, 0, 0]);
  assert.deepEqual([stolen([items[0], watch]), stolen([cover("Blanket", "Not covered"), watch])], [null, null], "an item without its amount leaves it unknown");
  assert.equal(stolen([cover("Blanket", "Not covered"), items[0]]), 20000);
});

test("a recorded amount or deductible reaches \"What if\" wherever the typed one did", () => {
  const LINES = { home: ["Homeowners (HO-3)", "Flood (NFIP)", "Windstorm", "Earthquake"], auto: ["Personal auto"],
    business: ["Business owner's policy (BOP)", "Commercial property", "General liability", "Cyber liability", "Workers' compensation"],
    "commercial-auto": ["Commercial auto"], watercraft: ["Watercraft"], valuables: ["Scheduled personal property"] };
  let covers = 0, charges = 0;
  for (const [type, lines] of Object.entries(LINES)) for (const line of lines) for (const event of eventsFor({ type })) {
    const run = (policy, loss) => { const asset = { type, attrs: {}, held: [], policies: [policy] }; return whatIf({ asset, entity: { assets: [asset] }, event, loss }); };
    for (const def of DEFS[listOf(type)]) {
      for (const label of new Set([...(def.labels || []), ...(def.policyLabels || [])])) {
        // A part of the cover, or slander and false arrest, is not the limit for the event.
        if (def.value === "deductible" || def.detail || def.key === "home.personal_injury") break;
        const typed = live(line, { coverages: [cover(label, "$100,000")] });
        // A label two covers share goes on speaking for the other one.
        if (run(typed, 200000).pays !== 100000 || DEFS[listOf(type)].filter((d) => [...(d.labels || []), ...(d.policyLabels || [])].map(normal).includes(normal(label))).length > 1) continue;
        const now = withRecorded({ ...typed, terms: { [def.key]: { has: true, value: "$200,000" } } }, DEFS[listOf(type)]);
        if (now.coverages.some((c) => c.limit === "$100,000")) continue;
        covers += 1;
        const none = run(withRecorded({ ...typed, terms: { [def.key]: { has: false, value: "" } } }, DEFS[listOf(type)]), 200000);
        // Turning down cover abroad says nothing about a theft at home.
        if (type !== "valuables" || ["valuables.scheduled", "valuables.blanket"].includes(def.key)) assert.deepEqual([none.pays, none.policy], [0, null], `${line}, ${event.id}: ${label} not on the policy`);
        assert.equal(run(now, 200000).pays, 200000, `${line}, ${event.id}: ${label} became ${JSON.stringify(now.coverages)}`);
      }
      for (const label of def.deductibles || []) {
        const base = live(line, { coverages: DEFS[listOf(type)].flatMap((d) => (d.labels || []).slice(0, 1)).map((l) => cover(l, "$900,000")), deductibles: [[label, "$1,000"]] });
        const was = run(base, 50000).deductible;
        if (!was || was.amount !== 1000 || def.value !== "deductible") continue;
        charges += 1;
        const now = withRecorded({ ...base, terms: { [def.key]: { has: true, value: "$10,000" } } }, DEFS[listOf(type)]);
        assert.equal(run(now, 50000).deductible.amount, 10000, `${line}, ${event.id}: ${label} deductible`);
      }
    }
  }
  assert.ok(covers > 20 && charges > 20, `${covers} covers, ${charges} deductibles`);
});

test("every deductible a broker records replaces the typed one on the policy", () => {
  for (const [type, defs] of Object.entries(DEFS)) for (const def of defs.filter((d) => d.value === "deductible")) {
    for (const label of def.deductibles) {
      const now = withRecorded(live("Policy", { deductibles: [[label, "$1,000"]], terms: { [def.key]: { has: true, value: "$9,000" } } }), defs);
      assert.deepEqual(now.deductibles, [[label, "$9,000"]], `${type}: ${def.key}`);
    }
  }
});
