// attention.test.mjs — unit tests for the home page's "Needs your attention".
// Run: node --test js/keep/logic/attention.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { attentionItems, renewalNotices, uncheckedAssets } from "./attention.js";
import { reviewEntities } from "./standards.js";
import { SETTINGS } from "../../test-settings.mjs";

const FULL = [{ label: "Bodily injury", limit: "$250K / $500K" }, { label: "Collision", limit: "$1,000 deductible" }];
const pol = (id, renewalInDays, more = {}) => ({ id, line: "Personal auto", status: "active", renewalInDays, coverages: FULL, ...more });
const car = (id, policies) => ({ id, name: id, type: "auto", policies });
const run = (...assets) => attentionItems([{ assets }], SETTINGS);
const brief = (items) => items.map((i) => `${i.kind}:${i.policy ? i.policy.id : i.asset.id}`);

test("the most urgent comes first, and the nearest date first within a kind", () => {
  const items = run(
    car("a", [pol("renewing", 45)]),
    car("b", [pol("late", 20)]),
    car("c", [pol("soon", 5)]),
    car("d", [pol("ended", -40)]),
    car("e", []),
    car("f", [pol("fine", 200)]),
  );
  assert.deepEqual(brief(items), ["lapsed:ended", "expiring:soon", "expiring:late", "uninsured:e", "renewing:renewing"]);
});

test("a gap row names the missing cover, a low limit names the limit", () => {
  const liabilityOnly = [{ label: "Bodily injury", limit: "$10K / $20K" }];
  const items = run(car("x", [pol("p", 200, { coverages: liabilityOnly })]));
  assert.deepEqual(items.map((i) => i.kind), ["gaps", "limit"]);
  assert.deepEqual(items[0].gaps, ["Collision & comprehensive"]);
  assert.match(items[1].title, /liability is below/i);
});

test("a policy that renews by itself is not called ending", () => {
  assert.deepEqual(brief(run(car("x", [pol("auto", 10, { autoRenew: true })]))), ["renewing:auto"]);
  assert.deepEqual(brief(run(car("x", [pol("auto", -5, { autoRenew: true })]))), ["confirm:auto"]);
});

test("a cancelled policy is lapsed cover whatever its renewal date says, and is listed once", () => {
  assert.deepEqual(brief(run(car("x", [pol("c", 40, { status: "cancelled" })]))), ["lapsed:c"]);
});

test("an ended umbrella is one row, under the asset it is filed with", () => {
  const umbrella = pol("u", -40, { line: "Umbrella", coverages: [] });
  const home = { id: "h", name: "h", type: "home", value: 5e6, policies: [] };
  const items = run(home, { id: "car", name: "car", type: "auto", policies: [pol("p", 200), umbrella] });
  const rows = items.filter((i) => i.policy && i.policy.id === "u");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].asset.id, "car");
});

test("every asset the review faults is on the list, and none it passes", () => {
  const assets = [car("bad", []), car("good", [pol("p", 200)]), car("ending", [pol("q", 9)])];
  const faulted = reviewEntities([{ assets }], SETTINGS).items.filter((i) => !i.met).map((i) => i.asset.id).sort();
  assert.deepEqual([...new Set(run(...assets).map((i) => i.asset.id))].sort(), faulted);
});

test("nothing to act on is an empty list, including unknown dates", () => {
  assert.deepEqual(run(car("x", [pol("fine", 200), pol("undated", null)])), []);
  assert.deepEqual(attentionItems([], SETTINGS), []);
  assert.deepEqual(attentionItems(null, SETTINGS), []);
});

test("an asset with no standard is counted as unchecked, not as fine", () => {
  const assets = [car("ok", [pol("p", 200)]), { id: "lot", name: "lot", type: "other", policies: [] }];
  assert.deepEqual(run(...assets), []);
  assert.equal(uncheckedAssets([{ assets }], SETTINGS), 1);
  assert.equal(uncheckedAssets(null, SETTINGS), 0);
});

test("the bell says of a policy what the home page and its own page say", () => {
  const bell = (...policies) => renewalNotices([{ assets: [car("Van", policies)] }]).map((n) => [n.kind, n.text, n.sub]);
  assert.deepEqual(bell(pol("p", 1)), [["warn", "Personal auto expires in 1 day", "Van · renew soon"]]);
  assert.deepEqual(bell(pol("p", 9)), [["warn", "Personal auto expires in 9 days", "Van · renew soon"]]);
  assert.deepEqual(bell(pol("p", 0)), [["exp", "Personal auto is due today", "Van · action needed"]]);
  assert.deepEqual(bell(pol("p", -3)), [["exp", "Personal auto has lapsed", "Van · action needed"]]);
  assert.deepEqual(bell(pol("p", -3, { autoRenew: true })), [["warn", "Personal auto was due to renew", "Van · confirm that it renewed"]]);
  assert.deepEqual(bell(pol("p", 0, { autoRenew: true })), [["warn", "Personal auto renews today", "Van · confirm that it renewed"]]);
  assert.deepEqual(bell(pol("p", 200), pol("q", null)), []);
});

test("the bell is quiet about a policy another one has taken over from", () => {
  assert.deepEqual(renewalNotices([{ assets: [car("Van", [pol("old", -3), pol("new", 360)])] }]), []);
  assert.deepEqual(renewalNotices([{ assets: [{ id: "bare", name: "bare", type: "auto" }] }, {}]), []);
});
