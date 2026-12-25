import { test } from "node:test";
import assert from "node:assert/strict";
import { eventsFor, firstAmount, lossRange, whatIf } from "./what-if.js";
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
  const named = run("home-marina", "storm", 200000);
  assert.equal(named.policy.id, "ho3-marina");
  assert.equal(named.deductible.amount, 18400);
  const { asset } = findAsset("home-marina");
  const silent = run("home-marina", "storm", 200000, { policies: asset.policies.map((p) => (p.id === "ho3-marina" ? { ...p, deductibles: [["All-peril", "$5,000"]] } : p)) });
  assert.equal(silent.policy, null);
  assert.equal(silent.ended.id, "wind-marina");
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
