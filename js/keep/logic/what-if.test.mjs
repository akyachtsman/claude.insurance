import { test } from "node:test";
import assert from "node:assert/strict";
import { eventsFor, firstAmount, lossRange, whatIf } from "./what-if.js";
import { markReplaced } from "./analysis.js";
import { findAsset } from "../fixtures/sample.mjs";

const run = (assetId, eventId, loss, over = {}) => {
  const { asset, entity } = findAsset(assetId);
  const a = { ...asset, ...over };
  return whatIf({ asset: a, entity: { ...entity, assets: [a] }, event: eventsFor(a).find((e) => e.id === eventId), loss });
};

test("amounts read the ways the records write them", () => {
  assert.equal(firstAmount("$920,000"), 920000);
  assert.equal(firstAmount("$250K / $500K"), 250000);
  assert.equal(firstAmount("$1M / $2M"), 1000000);
  assert.equal(firstAmount("2% ($18,400)"), 18400);
  assert.equal(firstAmount("$1.5 million"), 1500000);
  for (const none of ["ACV", "12 months", "Separate NFIP policy", "", null]) assert.equal(firstAmount(none), null);
});

test("a fire: the home policy pays the loss after its deductible", () => {
  const r = run("home-marina", "fire", 300000);
  assert.equal(r.policy.id, "ho3-marina");
  assert.deepEqual([r.pays, r.you, r.deductible.amount], [295000, 5000, 5000]);
});

test("a flood: the flood limit runs out and the rest is the client's", () => {
  const r = run("home-marina", "flood", 400000);
  assert.equal(r.policy.id, "flood-marina");
  assert.deepEqual([r.pays, r.you], [250000, 150000]);
});

test("no flood policy, or a lapsed one, pays nothing and says why", () => {
  const { asset } = findAsset("home-marina");
  const without = run("home-marina", "flood", 100000, { policies: asset.policies.filter((p) => p.id !== "flood-marina") });
  assert.deepEqual([without.policy, without.pays, without.you, without.ended], [null, 0, 100000, null]);
  assert.match(without.note, /exclude flooding/);
  const lapsed = run("home-marina", "flood", 100000, { policies: asset.policies.map((p) => (p.id === "flood-marina" ? { ...p, renewalInDays: -5 } : p)) });
  assert.equal(lapsed.policy, null);
  assert.equal(lapsed.ended.id, "flood-marina");
});

test("a storm: a lapsed wind policy falls to the home policy only when that names wind", () => {
  const { asset } = findAsset("home-marina");
  const home = (over) => run("home-marina", "storm", 200000, { policies: asset.policies.map((p) => (p.id === "ho3-marina" ? { ...p, endorsements: [], ...over } : p)) });
  const named = home({ deductibles: [["All-peril", "$5,000"], ["Hurricane / wind", "2% ($18,400)"]] });
  assert.equal(named.policy.id, "ho3-marina");
  assert.equal(named.deductible.amount, 18400);
  const silent = home({});
  assert.equal(silent.policy, null);
  assert.equal(silent.ended.id, "wind-marina");
  // As the sample has it, the home policy leaves wind out: the storm is the client's.
  assert.equal(run("home-marina", "storm", 200000).you, 200000);
});

test("a lawsuit goes past the policy limit into an umbrella, then to the client", () => {
  assert.deepEqual([run("home-marina", "injury", 750000).pays, run("home-marina", "injury", 750000).you], [300000, 450000]);
  const { asset } = findAsset("home-marina");
  const umbrella = { id: "u", line: "Umbrella", status: "active", renewalInDays: 100, coverages: [{ label: "Umbrella", limit: "$1,000,000" }] };
  const covered = run("home-marina", "injury", 1500000, { policies: [...asset.policies, umbrella] });
  assert.deepEqual([covered.pays, covered.umbrellaPays, covered.you], [300000, 1000000, 200000]);
});

test("a limit that is not an amount is never turned into one", () => {
  const car = run("tesla-my", "damage", 20000);
  assert.deepEqual([car.limit, car.limitText, car.pays, car.you], [null, "Actual cash value", null, null]);
  assert.match(car.note, /Add an estimated value/);
  assert.equal(run("tesla-my", "damage", 20000, { value: 40000 }).pays, 19500);
  assert.equal(run("tesla-my", "stolen", 60000, { value: 40000 }).pays, 40000);
  const closed = run("harbor-dr", "closed", 60000);
  assert.deepEqual([closed.limitText, closed.pays], ["12 months", null]);
  assert.match(closed.note, /"12 months", not an amount/);
  const unknown = run("home-marina", "fire", 100000, { policies: [{ id: "x", line: "Homeowners (HO-3)", status: "active", renewalInDays: 90, coverages: [] }] });
  assert.deepEqual([unknown.pays, unknown.you], [null, null]);
});

const auto = (coverages) => ({ policies: [{ id: "x", line: "Personal auto", status: "active", renewalInDays: 90, coverages, deductibles: [["Collision", "$500"]] }] });
test("a cover listed as not carried pays nothing, and the policy that says so is named", () => {
  for (const limit of ["Not carried", "Declined", "$0"]) {
    const r = run("tesla-my", "damage", 200000, auto([{ label: "Collision", limit }]));
    assert.deepEqual([r.policy, r.refused.id, r.pays, r.you], [null, "x", 0, 200000], limit);
  }
  assert.equal(run("tesla-my", "damage", 20000, auto([{ label: "Collision", limit: "Included" }])).pays, null);
});

const on = (line, coverages, more = {}) => ({ id: line, line, status: "active", renewalInDays: 90, coverages, ...more });
const row = (label, limit) => ({ label, limit });
const building = row("Dwelling", "$500,000");

test("an event the policy turns down by name is not paid from its building limit", () => {
  const cases = [
    ["storm", on("Homeowners (HO-3)", [building, row("Wind/hail", "Not carried")])],
    ["storm", on("Homeowners (HO-3)", [building], { endorsements: ["Windstorm exclusion"] })],
    ["fire", on("Homeowners (HO-3)", [building, row("Fire", "Excluded")])],
    ["theft", on("Homeowners (HO-3)", [row("Personal property", "$100,000"), row("Theft", "Not covered")])],
  ];
  for (const [event, p] of cases) {
    const r = run("home-marina", event, 200000, { policies: [p] });
    assert.deepEqual([r.policy, r.refused?.id, r.pays], [null, p.id, 0], event);
  }
  const sublimit = run("home-marina", "storm", 200000, { policies: [on("Homeowners (HO-3)", [building, row("Wind/hail", "$50,000")])] });
  assert.equal(sublimit.pays, 50000);
});

test("a percentage deductible is of the building limit, of the loss when it says so, or not known", () => {
  const storm = (text, coverages = [building, row("Wind/hail", "$50,000")]) => run("home-marina", "storm", 20000, { policies: [on("Homeowners (HO-3)", coverages, { deductibles: [["Wind / hail", text]] })] });
  assert.deepEqual([storm("2% of dwelling limit").deductible.amount, storm("2% of dwelling limit").pays], [10000, 10000]);
  assert.equal(storm("2%").deductible.amount, 10000);
  assert.equal(storm("10% of the loss").deductible.amount, 2000);
  assert.equal(storm("None").pays, 20000);
  assert.deepEqual([storm("See policy").pays, storm("See policy").you], [null, null]);
  assert.match(storm("See policy").note, /"See policy", not an amount/);
});

test("the policy that lists the cover is found behind one that says nothing about it", () => {
  const policies = [on("Commercial property", [row("Building", "$2,000,000")]), on("Cyber liability", [row("Liability limit", "$250,000")]), on("General liability", [row("Each occurrence", "$1,000,000")])];
  const hurt = run("harbor-dr", "injury", 750000, { policies });
  assert.deepEqual([hurt.policy.id, hurt.pays], ["General liability", 750000]);
  const silent = run("harbor-dr", "injury", 750000, { policies: policies.slice(0, 1) });
  assert.deepEqual([silent.policy.id, silent.limitText, silent.pays], ["Commercial property", "", null]);
});

test("a home policy with its own earthquake or flood limit pays from that limit", () => {
  const home = on("Homeowners (HO-3)", [building, row("Earthquake", "$100,000"), row("Flood", "Not carried")]);
  assert.equal(run("home-marina", "quake", 200000, { policies: [home] }).pays, 100000);
  assert.equal(run("home-marina", "flood", 200000, { policies: [home] }).policy, null);
});

test("a crash the client causes reads the injury limit, never uninsured motorist or property damage", () => {
  const um = [{ label: "Uninsured motorist bodily injury", limit: "$25K / $50K" }, { label: "Property damage liability", limit: "$100,000" }];
  assert.equal(run("tesla-my", "crash", 500000, auto([...um, { label: "Bodily injury", limit: "$250K / $500K" }])).pays, 250000);
  assert.equal(run("tesla-my", "crash", 500000, auto([...um, { label: "Combined single limit", limit: "$300,000" }])).pays, 300000);
  assert.equal(run("tesla-my", "crash", 500000, auto(um)).pays, null);
});

test("scheduled valuables add up, and a percentage deductible is of the limit", () => {
  assert.equal(run("valuables", "stolen", 60000).pays, 48000);
  const r = run("home-marina", "fire", 200000, { policies: [{ id: "x", line: "Homeowners (HO-3)", status: "active", renewalInDays: 90, coverages: [{ label: "Dwelling", limit: "$500,000" }], deductibles: [["All other perils", "2%"]] }] });
  assert.equal(r.deductible.amount, 10000);
});

test("the parts always add up to the loss, across every event and size", () => {
  for (const id of ["home-marina", "tesla-my", "sea-breeze", "valuables", "harbor-dr", "delivery-van"]) {
    const { asset } = findAsset(id);
    for (const event of eventsFor(asset)) {
      const { start, max, step } = lossRange(asset, event);
      assert.ok(start >= step && start <= max, `${id} ${event.id}`);
      for (const loss of [step, start, max]) {
        const r = run(id, event.id, loss);
        if (r.pays == null) continue;
        assert.equal(r.pays + r.umbrellaPays + r.you, loss, `${id} ${event.id} ${loss}`);
        assert.ok(r.pays >= 0 && r.you >= 0);
      }
    }
  }
  assert.deepEqual(eventsFor({ type: "constructor" }), []);
});

const active = (over) => ({ id: "p", status: "active", renewalInDays: 100, deductibles: [], ...over });

test("comprehensive cover written as 'Other than collision' pays for theft, never for a crash", () => {
  const auto = { type: "auto", value: 40000, policies: [active({ line: "Auto", coverages: [{ label: "Other than collision", limit: "ACV" }], deductibles: [["Other than collision", "$500"]] })] };
  const at = (id) => whatIf({ asset: auto, entity: { assets: [auto] }, event: eventsFor(auto).find((e) => e.id === id), loss: 20000 });
  assert.deepEqual([at("stolen").pays, at("stolen").you], [19500, 500]);
  assert.equal(at("damage").pays, null);
});

test("a fire or theft limit of its own comes before the general one; 'Included' and partial rows don't", () => {
  const home = (coverages) => ({ type: "home", value: 500000, policies: [active({ line: "Home", coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "Personal property", limit: "$100,000" }, ...coverages] })] });
  const pays = (id, loss, coverages) => { const a = home(coverages); return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss }).pays; };
  assert.equal(pays("fire", 200000, [{ label: "Fire", limit: "$50,000" }]), 50000);
  assert.equal(pays("fire", 200000, [{ label: "Fire", limit: "Included" }]), 200000);
  assert.equal(pays("fire", 200000, [{ label: "Fire department service charge", limit: "$500" }]), 200000);
  assert.equal(pays("theft", 25000, [{ label: "Theft", limit: "$5,000" }]), 5000);
  assert.equal(pays("theft", 25000, [{ label: "Theft of jewelry", limit: "$1,500" }, { label: "Identity theft", limit: "Not covered" }]), 25000);
});

test("workers' compensation filed under another asset of the same owner pays, property cover there doesn't", () => {
  const shop = { type: "commercial-space", policies: [] };
  const firm = { type: "business", policies: [active({ line: "Workers' compensation", coverages: [] }), active({ id: "b", line: "Business owners policy", coverages: [{ label: "Business property", limit: "$900,000" }] })] };
  const at = (id) => whatIf({ asset: shop, entity: { assets: [shop, firm] }, event: eventsFor(shop).find((e) => e.id === id), loss: 80000 });
  assert.deepEqual([at("worker").policy.id, at("worker").you], ["p", 0]);
  assert.equal(at("fire").policy, null);
});

test("the event's own deductible comes first, and an unclear one is not replaced by the general one", () => {
  const at = (id, deductibles) => {
    const a = { type: "home", policies: [active({ line: "Home", coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "Personal property", limit: "$100,000" }], deductibles })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 20000 });
  };
  const other = ["All other perils", "$1,000"];
  assert.equal(at("fire", [other, ["Fire", "$5,000"]]).pays, 15000);
  assert.equal(at("theft", [other, ["Theft", "$2,500"]]).pays, 17500);
  assert.equal(at("fire", [other]).pays, 19000);
  const wind = at("storm", [other, ["Wind / hail", "See policy"]]);
  assert.deepEqual([wind.pays, wind.deductible.text], [null, "See policy"]);
});

test("an exclusion for a part of the event does not refuse all of it", () => {
  const pays = (id, coverages, endorsements = []) => {
    const a = { type: "home", policies: [active({ line: "Home", endorsements, coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "Personal property", limit: "$100,000" }, ...coverages] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 25000 }).pays;
  };
  assert.equal(pays("theft", [{ label: "Theft of jewelry", limit: "Not covered" }]), 25000);
  assert.equal(pays("theft", [], ["Excludes theft of firearms"]), 25000);
  assert.equal(pays("storm", [], ["Cosmetic hail damage exclusion"]), 25000);
  assert.equal(pays("storm", [{ label: "Cosmetic hail damage", limit: "$2,000" }]), 25000);
  assert.equal(pays("theft", [{ label: "Theft of personal property", limit: "Not covered" }]), 0);
  assert.equal(pays("theft", [], ["Theft exclusion endorsement"]), 0);
  assert.equal(pays("storm", [], ["Windstorm or hail exclusion"]), 0);
});

test("a deductible named for the event wins over the general one", () => {
  const you = (id, label, endorsements = []) => {
    const a = { type: "home", policies: [active({ line: "Home", endorsements, coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "Personal property", limit: "$250,000" }], deductibles: [["All other perils", "$1,000"], [label, "$5,000"]] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 20000 }).you;
  };
  for (const label of ["Fire", "Fire deductible", "Fire deductible per occurrence"]) assert.equal(you("fire", label), 5000, label);
  assert.equal(you("theft", "Theft deductible"), 5000);
  assert.equal(you("fire", "Theft deductible"), 1000);
  for (const label of ["Wind / hail", "Named storm", "Hurricane deductible"]) assert.equal(you("storm", label), 5000, label);
  // A part of the event has a deductible of its own, which is not the event's.
  for (const [id, label] of [["storm", "Cosmetic hail damage"], ["storm", "Wind-driven rain"], ["fire", "Wildfire smoke"], ["flood", "Flood debris removal"], ["quake", "Earthquake masonry veneer"]]) {
    assert.notEqual(you(id, label), 5000, label);
  }
  assert.equal(you("fire", "Fire deductible", ["Fire deductible waiver"]), 5000);
});

test("a percentage deductible keeps to its minimum or maximum", () => {
  const amount = (text) => {
    const a = { type: "home", policies: [active({ line: "Home", coverages: [{ label: "Dwelling", limit: "$500,000" }], deductibles: [["Wind / hail", text]] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === "storm"), loss: 20000 }).deductible.amount;
  };
  assert.equal(amount("2% of dwelling limit, minimum $1,000"), 10000);
  assert.equal(amount("1% or $7,500, whichever is greater"), 7500);
  assert.equal(amount("5% up to $15,000"), 15000);
  assert.equal(amount("2% ($10,000)"), 10000);
  assert.equal(amount("2% of $400,000"), 8000);
  assert.equal(amount("2%, minimum $1,000, maximum $5,000"), null);
  assert.equal(amount("$10,000 (2% of dwelling)"), 10000);
  assert.equal(amount("2% of Coverage A"), 10000);
  // An amount in brackets is the result, or what the percentage is of.
  assert.equal(amount("2% ($9,800)"), 9800);
  for (const text of ["2% of dwelling limit ($500,000)", "2% ($500,000)", "2% of dwelling limit ($10,000)"]) assert.equal(amount(text), 10000, text);
  for (const text of ["2% of dwelling limit ($480,000)", "2% of Coverage A ($480,000)"]) assert.equal(amount(text), null, text);
  assert.equal(amount("None"), 0);
  assert.equal(amount("$1,000 per claim"), 1000);
  for (const text of ["$100 per day", "$500 per item"]) assert.equal(amount(text), null, text);
  assert.equal(amount("5% of the loss"), 1000);
  // A percentage of anything else is not taken as one of the building.
  for (const other of ["10% of personal property limit", "2% of total insured value", "5% of contents, minimum $1,000"]) assert.equal(amount(other), null, other);
  for (const unclear of ["2% or $1,000", "2% maximum", "2% of dwelling limit plus $1,000", "$1,000 + 2%", "2% and $1,000", "2%, $1,000 per claim",
    "2% of dwelling limit ($10,000), minimum $15,000", "2% wind, 5% hurricane", "$1,000 / $5,000 hurricane"]) assert.equal(amount(unclear), null);
  assert.equal(amount("$1,000 minimum"), 1000);
});

test("an umbrella or a listed item with no amount leaves the answer unknown", () => {
  const { asset } = findAsset("home-marina");
  const umbrella = (limit) => active({ id: `u${limit}`, line: "Umbrella", coverages: [{ label: "Umbrella", limit }] });
  const unclear = run("home-marina", "injury", 750000, { policies: [...asset.policies, umbrella("See policy")] });
  assert.deepEqual([unclear.pays, unclear.umbrellaPays, unclear.you], [300000, null, null]);
  assert.match(unclear.note, /other \$450,000/);
  assert.equal(run("home-marina", "injury", 750000, { policies: [...asset.policies, umbrella("See policy"), umbrella("$1,000,000")] }).you, 0);
  const ring = { type: "valuables", policies: [active({ line: "Valuables", coverages: [{ label: "Ring", limit: "$20,000" }, { label: "Painting", limit: "Agreed value" }] })] };
  assert.equal(whatIf({ asset: ring, entity: { assets: [ring] }, event: eventsFor(ring)[0], loss: 50000 }).pays, null);
});

test("a row that only shares a word with the cover is not used for it", () => {
  const pays = (type, id, loss, line, coverages, deductibles = []) => {
    const a = { type, policies: [active({ line, deductibles, coverages: coverages.map(([label, limit]) => ({ label, limit })) })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss }).pays;
  };
  assert.equal(pays("watercraft", "damage", 60000, "Watercraft", [["Boat liability", "$500,000"], ["Boat trailer", "$3,000"], ["Hull", "$40,000"]], [["Hull", "$1,000"]]), 40000);
  assert.equal(pays("watercraft", "injury", 100000, "Watercraft liability", [["Watercraft liability", "$500,000"]]), 100000);
  assert.equal(pays("watercraft", "injury", 500000, "Watercraft", [["Uninsured boater liability", "$100,000"], ["Watercraft liability", "$300,000"]]), 300000);
  assert.equal(pays("home", "fire", 200000, "Home", [["Building ordinance or law", "$50,000"], ["Dwelling", "$500,000"]]), 200000);
  assert.equal(pays("home", "injury", 200000, "Home", [["Dog liability", "$25,000"], ["Personal liability", "$300,000"]]), 200000);
  assert.equal(pays("business", "fire", 200000, "Business owners policy", [["Building", "$500,000"], ["Fire damage", "$100,000"]]), 200000);
  assert.equal(pays("business", "fire", 200000, "Business owners policy", [["Building", "$500,000"], ["Fire", "$50,000"]]), 50000);
  assert.equal(pays("business", "fire", 200000, "Business owners policy", [["Building", "$500,000"], ["Fire damage", "Not covered"]]), 200000);
  assert.equal(pays("business", "fire", 200000, "General liability", [["Bodily injury and property damage", "$1,000,000"]]), null);
});

test("an umbrella pays only for what it covers", () => {
  const boat = (line, coverages, endorsements = []) => {
    const a = { type: "watercraft", policies: [active({ line: "Watercraft", coverages: [{ label: "Watercraft liability", limit: "$300,000" }] }),
      active({ id: "u", line, endorsements, coverages: coverages.map(([label, limit]) => ({ label, limit })) })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === "injury"), loss: 750000 });
  };
  const limit = ["Personal liability", "$1,000,000"];
  assert.equal(boat("Personal umbrella", [limit]).you, 0);
  const refused = boat("Personal umbrella", [limit, ["Watercraft liability", "Not covered"]]);
  assert.deepEqual([refused.umbrellaPays, refused.you], [0, 450000]);
  assert.match(refused.note, /umbrella policy is not counted/);
  assert.equal(boat("Personal umbrella", [limit], ["Watercraft exclusion"]).you, 450000);
  assert.equal(boat("Personal umbrella", [limit, ["Watercraft liability", "Included"]], ["Watercraft exclusion"]).you, 450000);
  assert.equal(boat("Personal umbrella", [limit, ["Watercraft liability", "Included"]], ["Watercraft racing exclusion"]).you, 0);
  assert.equal(boat("Personal umbrella", [limit], ["Watercraft racing exclusion"]).you, 0);
  assert.equal(boat("Personal umbrella", [limit], ["Aircraft and watercraft exclusion"]).you, 450000);
  assert.equal(boat("Commercial umbrella", [limit]).you, 450000);
  // An exclusion of all injuries, or of all liability, needs no kind of asset in it.
  for (const e of ["Bodily injury exclusion", "Personal liability excluded"]) assert.equal(boat("Personal umbrella", [limit], [e]).you, 450000, e);
  assert.equal(boat("Personal umbrella", [["Bodily injury", "Not covered"], limit]).you, 450000);
  for (const e of ["Property damage exclusion", "Personal injury exclusion"]) assert.equal(boat("Personal umbrella", [limit], [e]).you, 0, e);
  assert.equal(boat("Personal umbrella", [["Property damage liability", "$50,000"], limit]).you, 0);
  for (const label of ["Umbrella", "Excess liability", "Combined single limit", "Bodily injury and property damage"]) assert.equal(boat("Personal umbrella", [[label, "$1,000,000"]]).you, 0, label);
  assert.equal(boat("Personal umbrella", [["Self-insured retention", "$10,000"], limit]).you, 0);
  for (const row of [["Watercraft racing liability", "Not covered"], ["Watercraft racing liability", "$50,000"]]) assert.equal(boat("Personal umbrella", [limit, row]).you, 0);
  // Its own limit for boats comes first, and another kind's limit never counts.
  assert.equal(boat("Personal umbrella", [limit, ["Watercraft liability", "$50,000"]]).you, 400000);
  assert.equal(boat("Personal umbrella", [["Auto liability", "$50,000"], limit]).you, 0);
  assert.equal(boat("Personal umbrella", [limit, ["Watercraft liability", "Included"]]).you, 0);
  for (const row of [["Auto liability", "$50,000"], ["Annual aggregate", "$2,000,000"]]) assert.equal(boat("Personal umbrella", [row]).you, null);
  assert.equal(boat("Personal umbrella", [limit, ["Watercraft liability", "See policy"]]).you, null);
});

test("a liability deductible is the client's, with or without an umbrella", () => {
  const run2 = (type, id, loss, line, coverage, deductibles, others = []) => {
    const a = { type, policies: [active({ line, deductibles, coverages: [{ label: coverage[0], limit: coverage[1] }] }), ...others] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss });
  };
  const gl = ["General liability", "$1,000,000"];
  for (const label of ["General liability", "Bodily injury and property damage", "Deductible", "Per claim"]) {
    const r = run2("business", "injury", 20000, "General liability", gl, [[label, "$5,000"]]);
    assert.deepEqual([r.pays, r.you], [15000, 5000], label);
  }
  // A package policy's plain deductible is the property's.
  assert.equal(run2("business", "injury", 20000, "Business owner's policy (BOP)", gl, [["Property", "$5,000"], ["Deductible", "$2,500"]]).you, 0);
  assert.equal(run2("business", "injury", 20000, "General liability", gl, [["General liability", "See policy"]]).you, null);
  assert.equal(run2("auto", "crash", 20000, "Personal auto", ["Bodily injury", "$100,000"], [["Collision", "$1,000"]]).you, 0);
  const umbrella = active({ id: "u", line: "Umbrella", coverages: [{ label: "Umbrella", limit: "$5,000,000" }] });
  const both = run2("business", "injury", 1500000, "General liability", gl, [["General liability", "$5,000"]], [umbrella]);
  assert.deepEqual([both.pays, both.umbrellaPays, both.you], [1000000, 495000, 5000]);
  // The same for the other events that had no deductible.
  assert.equal(run2("business", "closed", 60000, "Business owner's policy (BOP)", ["Business income", "$200,000"], [["Business income waiting period", "72 hours"]]).you, null);
  assert.equal(run2("business", "worker", 80000, "Workers' compensation", ["Medical", "Statutory"], [["Per claim", "$1,000"]]).you, 1000);
  const own = (line, id, label, limit, deductibles) => {
    const a = { type: "business", policies: [active({ line, deductibles, coverages: [{ label: "Extortion", limit: "$25,000" }, { label, limit }] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 80000 }).you;
  };
  assert.equal(own("Workers' compensation", "worker", "Medical", "Statutory", [["Employers liability", "$5,000"], ["Workers' compensation", "$1,000"]]), 1000);
  assert.equal(own("Cyber", "hack", "Each claim", "$100,000", [["Extortion", "$20,000"], ["Retention", "$2,500"]]), 2500);
  const declined = active({ id: "w", line: "Workers' compensation", coverages: [{ label: "Workers' compensation", limit: "Not covered" }, { label: "Employers liability", limit: "$1,000,000" }] });
  const firm = { type: "business", policies: [declined] };
  const hurt = () => whatIf({ asset: firm, entity: { assets: [firm] }, event: eventsFor(firm).find((e) => e.id === "worker"), loss: 80000 });
  assert.deepEqual([hurt().policy, hurt().you], [null, 80000]);
  Object.assign(declined, { coverages: [], endorsements: ["Workers compensation exclusion"] });
  assert.equal(hurt().policy, null);
  declined.endorsements = ["Voluntary compensation excluded", "Officer exclusion"];
  assert.equal(hurt().you, 0);
  assert.equal(run2("business", "hack", 50000, "Business owner's policy (BOP)", ["Cyber", "$100,000"], [["Property", "$5,000"]]).you, 0);
  assert.equal(run2("business", "hack", 50000, "Cyber", ["Cyber", "$100,000"], [["Each event", "$5,000"]]).you, 5000);
});

test("a package policy's other limits never stand in for the cover", () => {
  const run3 = (type, id, loss, line, coverages) => {
    const a = { type, policies: [active({ line, coverages: coverages.map(([label, limit]) => ({ label, limit })) })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss });
  };
  assert.equal(run3("business", "hack", 120000, "Business owner's policy (BOP)", [["Building", "$500,000"], ["Cyber", "Included"]]).you, null);
  assert.equal(run3("business", "hack", 120000, "Cyber", [["Each event", "$100,000"]]).you, 20000);
  assert.equal(run3("business", "injury", 1500000, "General liability", [["General liability aggregate", "$2,000,000"], ["Each occurrence", "$1,000,000"]]).you, 500000);
  for (const label of ["Cyber liability per occurrence", "Products liability", "Fire damage liability", "Property damage per occurrence"]) {
    for (const cover of ["General liability", "Each occurrence", "Liability"]) {
      assert.equal(run3("business", "injury", 750000, "Business owner's policy (BOP)", [[label, "$50,000"], [cover, "$1,000,000"]]).you, 0, `${label}, ${cover}`);
    }
  }
  assert.equal(run3("auto", "crash", 200000, "Personal auto", [["Bodily injury per accident", "$300,000"], ["Bodily injury per person", "$100,000"]]).you, 100000);
});

test("an endorsement that excludes the event stands over a row that lists it", () => {
  const you = (endorsement, id = "storm", label = "Wind / hail") => {
    const a = { type: "home", policies: [active({ line: "Home", endorsements: [endorsement], coverages: [{ label: "Dwelling", limit: "$500,000" }, { label, limit: "Included" }] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 200000 }).you;
  };
  assert.equal(you("Wind exclusion"), 200000);
  assert.equal(you("Cosmetic hail exclusion"), 0);
  assert.equal(you("Flood exclusion", "flood", "Flood"), 200000);
  assert.equal(you("Earthquake exclusion", "quake", "Earthquake"), 200000);
  assert.equal(you("Wind exclusion", "flood", "Flood"), 0);
});

test("a policy whose endorsement excludes its own cover pays nothing", () => {
  const pays = (type, id, line, [label, limit], endorsement) => {
    const a = { type, policies: [active({ line, endorsements: [endorsement], coverages: [{ label, limit }] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 10000 }).pays;
  };
  const boat = ["Watercraft liability", "$500,000"], gl = ["General liability", "$1,000,000"], bop = "Business owner's policy (BOP)";
  for (const [type, id, line, cover, all, part] of [
    ["watercraft", "injury", "Watercraft", boat, "Watercraft liability exclusion", "Pollution liability exclusion"],
    ["watercraft", "damage", "Watercraft", ["Hull", "$50,000"], "Hull damage exclusion", "Racing hull damage exclusion"],
    ["home", "injury", "Homeowners (HO-3)", ["Personal liability", "$300,000"], "Personal liability exclusion", "Watercraft liability exclusion"],
    ["auto", "crash", "Personal auto", ["Bodily injury", "$100,000"], "Bodily injury liability excluded", "Property damage liability excluded"],
    ["auto", "damage", "Personal auto", ["Collision", "$40,000"], "Collision coverage waived", "Other than collision coverage waived"],
    ["auto", "stolen", "Personal auto", ["Comprehensive", "$40,000"], "Comprehensive coverage declined", "Collision coverage declined"],
    ["auto", "stolen", "Personal auto", ["Other than collision", "$40,000"], "Other than collision coverage waived", "Collision coverage waived"],
    ["valuables", "stolen", "Scheduled personal property", ["Ring", "$20,000"], "Theft exclusion", "Theft from vehicles exclusion"],
    ["business", "injury", bop, gl, "General liability exclusion", "Professional liability exclusion"],
    ["business", "closed", bop, ["Business income", "$200,000"], "Business income exclusion", "Dependent business income exclusion"],
  ]) {
    assert.equal(pays(type, id, line, cover, all), 0, all);
    assert.equal(pays(type, id, line, cover, part), 10000, part);
  }
});

test("a label with a word nobody knows is not used, and the amount is said to be unknown", () => {
  const you = (type, id, line, coverages) => {
    const a = { type, value: 500000, policies: [active({ line, coverages: coverages.map(([label, limit]) => ({ label, limit })) })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === id), loss: 100000 }).you;
  };
  const bop = "Business owner's policy (BOP)";
  for (const [type, id, line, known, other] of [
    ["home", "injury", "Homeowners (HO-3)", "Personal liability", "Dog liability"],
    ["home", "fire", "Homeowners (HO-3)", "Dwelling", "Building ordinance or law"],
    ["home", "theft", "Homeowners (HO-3)", "Personal property", "Personal property of others"],
    ["home", "flood", "Flood (NFIP)", "Flood", "Flood debris removal"],
    ["auto", "crash", "Personal auto", "Bodily injury liability", "Rideshare liability"],
    ["auto", "damage", "Personal auto", "Collision", "Collision with animals"],
    ["watercraft", "damage", "Watercraft", "Hull", "Boat trailer"],
    ["watercraft", "injury", "Watercraft", "Watercraft liability", "Fuel spill liability"],
    ["business", "injury", "General liability", "General liability", "Garage liability"],
    ["business", "closed", bop, "Business income", "Dependent business income"],
    ["business", "hack", bop, "Data breach", "Cyber extortion"],
  ]) {
    assert.equal(you(type, id, line, [[known, "Included"], [other, "$50,000"]]), null, `${other} beside ${known}: Included`);
    assert.equal(you(type, id, line, [[other, "$50,000"], [known, "$100,000"]]), 0, `${known} after ${other}`);
  }
});

test("actual cash value keeps the most it pays", () => {
  const car = (limit, value) => {
    const a = { type: "auto", value, policies: [active({ line: "Personal auto", coverages: [{ label: "Collision", limit }], deductibles: [["Collision", "$500"]] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === "damage"), loss: 35000 });
  };
  const capped = car("Actual cash value, maximum $25,000", 40000);
  assert.equal(car("ACV up to $25,000", 40000).pays, 25000);
  for (const limit of ["ACV, $5,000 per wheel", "80% of actual cash value", "ACV less salvage"]) {
    assert.deepEqual([car(limit, 40000).pays, car(limit, 40000).limitText], [null, limit]);
  }
  assert.deepEqual([capped.pays, capped.you, capped.limitText], [25000, 10000, "Actual cash value, maximum $25,000"]);
  assert.equal(car("ACV up to $60,000", 30000).pays, 30000);
  assert.equal(car("ACV", 40000).pays, 34500);
  assert.equal(car("ACV up to $25,000", null).pays, null);
});

test("a schedule of valuables pays its total once, and a home policy's wind deductible is read by any name", () => {
  const paid = (rows) => {
    const a = { type: "valuables", policies: [active({ line: "Personal articles", coverages: rows.map(([label, limit]) => ({ label, limit })) })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a)[0], loss: 80000 }).pays;
  };
  const items = [["Jewelry", "$20,000"], ["Fine art", "$30,000"]];
  assert.equal(paid(items), 50000);
  for (const label of ["Total scheduled value", "Scheduled personal property", "Blanket limit"]) assert.equal(paid([[label, "$50,000"], ...items]), 50000, label);
  assert.equal(paid([["Scheduled items", "$50,000"]]), 50000);
  for (const rows of [[["Total", "$50,000"], ["Blanket limit", "$10,000"]], [["Limit per item", "$10,000"], ...items], [["Jewelry", "On file"], ["Fine art", "$30,000"]], [["Jewelry", "$10,000 per item"]], [["Jewelry", "$10,000 each"]]]) assert.equal(paid(rows), null);

  const home = { type: "home", policies: [active({ id: "w", line: "Windstorm", status: "expired" }), active({ line: "Home", coverages: [{ label: "Dwelling", limit: "$500,000" }], deductibles: [["Wind deductible", "$5,000"]] })] };
  assert.equal(whatIf({ asset: home, entity: { assets: [home] }, event: eventsFor(home).find((e) => e.id === "storm"), loss: 20000 }).pays, 15000);
});

test("a limit counts only when its words leave the amount as what one event pays", () => {
  const pays = (limit) => {
    const a = { type: "business", policies: [active({ line: "Business owner's policy (BOP)", coverages: [{ label: "Business income", limit }] })] };
    return whatIf({ asset: a, entity: { assets: [a] }, event: eventsFor(a).find((e) => e.id === "closed"), loss: 60000 }).pays;
  };
  for (const limit of ["$50,000", "$50K / $100K", "Up to $50,000", "$50,000 per occurrence", "$50,000 each claim / $100,000 aggregate"]) assert.equal(pays(limit), 50000, limit);
  for (const limit of ["$5,000 per month", "80% of $50,000", "$500 per day", "$50,000 after 72 hours", "12 months"]) assert.equal(pays(limit), null, limit);
});

test("a policy that renews by itself still pays for a month past its date, as the review says", () => {
  const fire = (over) => {
    const { asset } = findAsset("home-marina");
    return run("home-marina", "fire", 100000, { policies: asset.policies.map((p) => ({ ...p, ...over })) });
  };
  for (const days of [0, -1, -29]) assert.equal(fire({ autoRenew: true, renewalInDays: days }).policy?.id, "ho3-marina", `${days}`);
  assert.equal(fire({ autoRenew: true, renewalInDays: -30 }).policy, null);
  assert.equal(fire({ autoRenew: false, renewalInDays: -1 }).policy, null);
});

test("once a new policy is on file, the one it took over from pays nothing, even for what the new one leaves out", () => {
  const auto = (id, limit, over) => ({ id, line: "Personal auto", status: "active", coverages: [{ label: "Collision", limit }], ...over });
  const asset = { id: "car", name: "Car", type: "auto", value: 60000, policies: [auto("old", "$50,000", { autoRenew: true, renewalInDays: -5 }), auto("new", "Not carried", { renewalInDays: 360 })] };
  const entity = { assets: [asset] };
  const event = eventsFor(asset).find((e) => e.id === "damage");
  assert.equal(whatIf({ asset, entity, event, loss: 20000 }).policy?.id, "old", "the records as they arrive");
  markReplaced([entity]);
  const r = whatIf({ asset, entity, event, loss: 20000 });
  assert.deepEqual([r.policy, r.refused.id, r.you], [null, "new", 20000]);
});
