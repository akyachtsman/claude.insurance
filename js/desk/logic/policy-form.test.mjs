import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSET_META } from "../../keep/logic/asset-meta.js";
import { policyPresentation } from "../../keep/logic/policies.js";
import { KIND_GROUPS, OTHER, STATE_OPTIONS, fillFrom, kindType, lineOptions, lineParts, newAsset, newOwner, newPolicy, policyChanges, prefill, statusOptions, yearAfter } from "./policy-form.js";

const typed = { line: "Homeowners (HO-3)", other: "", form: "", carrier: " Example Mutual ", number: "HO-778812", insured: "", effective: "2026-03-01", renewal: "2027-03-01", autoRenew: true, premium: "$2,400", period: "yr", status: "active" };
const onFile = { line: "Homeowners (HO-3)", form: null, carrier: "Example Mutual", number: "…8812", status: "active", namedInsured: null, effectiveDate: "2026-03-01", renewalDate: "2027-03-01", autoRenew: true, premiumAmount: 2400, premiumPeriod: "yr" };
const again = { ...typed, number: "" };

test("every kind of asset offers policies the rest of the app recognises", () => {
  for (const type of Object.keys(ASSET_META)) {
    const lines = lineOptions(type).slice(1, -1).map(([v]) => v);
    assert.ok(lines.length, type);
    for (const line of lines) if (line !== "Earthquake") assert.notEqual(policyPresentation(line).key, "other", line);
  }
  assert.ok(lineOptions("constructor").length > 2);
  assert.deepEqual(lineParts("Pet health", "home"), { line: OTHER, other: "Pet health" });
  assert.deepEqual(lineParts("Umbrella", "home"), { line: "Umbrella", other: "" });
});

test("the choices start with our two states, and every kind has a type", () => {
  assert.deepEqual(STATE_OPTIONS.slice(1, 3).map(([v]) => v), ["CA", "FL"]);
  assert.equal(STATE_OPTIONS.length, 52);
  for (const [, items] of KIND_GROUPS) for (const [label] of items) assert.ok(ASSET_META[kindType(label)], label);
  assert.equal(kindType("constructor"), "");
});

test("a new policy is sent as the database holds it", () => {
  const res = newPolicy(typed);
  assert.equal(res.ok, true);
  assert.deepEqual(res.row, { line: "Homeowners (HO-3)", form: null, carrier: "Example Mutual", number: "HO-778812", named_insured: null, effective_date: "2026-03-01", renewal_date: "2027-03-01", auto_renew: true, premium_amount: 2400, premium_period: "yr" });
  assert.deepEqual(newPolicy({ ...typed, premium: "" }).row.premium_period, null, "no premium has no period");
  assert.equal(newPolicy({ ...typed, line: OTHER, other: " Pet health " }).row.line, "Pet health");
});

test("each mistake is named beside its field", () => {
  const wrong = (over) => Object.keys(newPolicy({ ...typed, ...over }).errors);
  assert.deepEqual(wrong({ line: "" }), ["line"]);
  assert.deepEqual(wrong({ line: OTHER, other: " " }), ["other"]);
  assert.deepEqual(wrong({ carrier: " " }), ["carrier"]);
  assert.deepEqual(wrong({ effective: "", renewal: "" }), ["effective", "renewal"]);
  assert.deepEqual(wrong({ renewal: "2026-03-01" }), ["renewal"]);
  for (const premium of ["about 2,000", "100000000"]) assert.deepEqual(wrong({ premium }), ["premium"], premium);
});

test("an edit sends only what changed, with what it replaces", () => {
  assert.deepEqual(policyChanges(again, onFile).changes, {}, "opening and saving changes nothing");
  assert.deepEqual(policyChanges({ ...again, status: "Active " }, { ...onFile, status: "Active " }).changes, {});
  // A premium on file without its period keeps none until the broker picks one.
  const noPeriod = { ...onFile, premiumPeriod: null };
  assert.deepEqual(policyChanges({ ...again, period: "" }, noPeriod).changes, {});
  assert.deepEqual(policyChanges({ ...again, period: "mo" }, noPeriod).changes, { premium_amount: { was: 2400, now: 2400 }, premium_period: { was: null, now: "mo" } });
  assert.deepEqual(policyChanges({ ...typed, number: "HO-990000" }, onFile).changes, { number: { was: "…8812", now: "HO-990000" } });
  assert.deepEqual(policyChanges({ ...again, status: "cancelled", premium: "200", period: "mo" }, onFile).changes,
    { premium_amount: { was: 2400, now: 200 }, premium_period: { was: "yr", now: "mo" }, status: { was: "active", now: "cancelled" } });
  assert.deepEqual(policyChanges({ ...again, premium: "" }, onFile).changes, { premium_amount: { was: 2400, now: null }, premium_period: { was: "yr", now: "yr" } });
});

test("a record with gaps can still be edited", () => {
  const bare = { ...onFile, effectiveDate: null, renewalDate: null, autoRenew: null, status: "pending" };
  const res = policyChanges({ ...again, effective: "", renewal: "", autoRenew: false, status: "pending" }, bare);
  assert.deepEqual([res.ok, res.changes], [true, {}]);
  assert.equal(policyChanges({ ...again, effective: "" }, onFile).ok, false, "a date on file cannot be blanked");
  assert.deepEqual(statusOptions("pending")[0], ["pending", "Pending"]);
  assert.deepEqual(statusOptions(null)[0], ["", "Not on file"]);
  assert.equal(statusOptions("active").length, 4);
});

test("a new asset carries its state, and a new owner its kind", () => {
  const a = newAsset({ kind: "Condo", name: "Example Tower 4B", value: "$900,000", state: "FL" });
  assert.deepEqual(a.row, { type: "home", name: "Example Tower 4B", meta: "Condo", value: 900000, attrs: { uw: { state: "FL" } } });
  assert.deepEqual(Object.keys(newAsset({ kind: "", name: "", value: "lots", state: "" }).errors), ["kind", "name", "value", "state"]);
  assert.deepEqual(newOwner({ type: "LLC", name: "Example LLC" }).row, { kind: "business", name: "Example LLC", subtype: "LLC" });
  assert.deepEqual(Object.keys(newOwner({ type: "", name: "" }).errors), ["type", "name"]);
});

test("a link fills in what it can and nothing it should not", () => {
  const of = (q) => prefill(new URLSearchParams(q));
  assert.deepEqual(of("carrier=Example&premium=2400&period=mo&effective=2026-05-01"), { line: "", carrier: "Example", effective: "2026-05-01", renewal: "2027-05-01", premium: "2400", period: "mo" });
  assert.deepEqual(of("premium=lots&effective=soon&period=week"), { line: "", carrier: "", effective: "", renewal: "", premium: "", period: "yr" });
  assert.equal(yearAfter("2028-02-29"), "2029-02-28");
  assert.equal(yearAfter("0202-03-01"), "");
  assert.equal(newPolicy({ ...typed, effective: "0026-03-01" }).errors.effective, "Choose the start date.");
});

test("a PDF fills the blanks, and says what it would have changed", () => {
  const facts = { insurer: "Example Mutual", insured: "Pat Example", item: "1 Test Way", last4: "8812", number: "HO-778812", line: "Dwelling", effective: "2026-03-01", renewal: "2026-09-01", premium: "$900.00", premiumFor: "term" };
  const blank = { ...typed, line: "", carrier: "", number: "", effective: "", renewal: "", premium: "" };
  assert.deepEqual(fillFrom(facts, blank), { fill: { line: "Dwelling", carrier: "Example Mutual", number: "HO-778812", insured: "Pat Example", effective: "2026-03-01", renewal: "2026-09-01", premium: "1800", period: "yr" }, differs: [], note: "The PDF shows $900.00 for 6 months." });
  const res = fillFrom(facts, { ...blank, carrier: "Other Casualty", premium: "$1,800", line: OTHER, other: "dwelling" });
  assert.deepEqual([Object.keys(res.fill), res.differs], [["number", "insured", "effective", "renewal"], ["carrier"]]);
  assert.deepEqual(fillFrom({ ...facts, line: "", insurer: "", number: undefined, insured: "", effective: "", renewal: "", premium: "" }, blank).fill, {});
});
