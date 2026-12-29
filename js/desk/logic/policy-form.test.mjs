import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSET_META } from "../../keep/logic/asset-meta.js";
import { policyPresentation } from "../../keep/logic/policies.js";
import { termMonths, monthsAfter, KIND_GROUPS, OTHER, STATE_OPTIONS, fillFrom, kindType, lineOptions, lineParts, newAsset, newOwner, newPolicy, nextTerm, policyChanges, prefill, prefillRenewal, statusOptions, termBefore, termOnFile, yearAfter } from "./policy-form.js";
import { factsToSave, needsRenewForm } from "./policy-read.js";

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

test("a renewal starts the day this term ends, and never shows last year's premium as the new one", () => {
  const of = (q, on = {}) => prefillRenewal(new URLSearchParams(q), { ...onFile, ...on });
  const v = of("");
  assert.deepEqual([v.line, v.carrier, v.effective, v.renewal, v.premium, v.period, v.autoRenew], ["Homeowners (HO-3)", "Example Mutual", "2027-03-01", "2028-03-01", "", "yr", true]);
  const quoted = of("carrier=Other&premium=210&period=mo&effective=2027-03-05");
  assert.deepEqual([quoted.carrier, quoted.effective, quoted.renewal, quoted.premium, quoted.period], ["Other", "2027-03-05", "2028-03-05", "210", "mo"]);
  // As long as the last term ran, where its dates say so in whole months.
  const six = { effectiveDate: "2026-07-15", renewalDate: "2027-01-15" };
  assert.deepEqual([of("", six), of("effective=2027-02-01", six), of("renewal=2028-01-15", six)].map((r) => [r.effective, r.renewal]),
    [["2027-01-15", "2027-07-15"], ["2027-02-01", "2027-08-01"], ["2027-01-15", "2028-01-15"]]);
  assert.deepEqual([["2026-08-31", "2027-02-28"], ["2026-03-10", "2026-07-01"], ["2026-07-01", "2026-07-01"], [null, "2027-01-01"]].map(([effectiveDate, renewalDate]) => termMonths({ effectiveDate, renewalDate })), [6, 12, 12, 12]);
  assert.equal(monthsAfter("2027-10-31", 4), "2028-02-29");
  assert.deepEqual([of("", { renewalDate: null }).effective, of("", { premiumPeriod: "mo" }).period], ["", "mo"]);
});

test("a term filed in place of a cancelled renewal follows the term before it", () => {
  const first = { ...onFile, id: "a" }, off = { ...onFile, id: "b", status: "Cancelled", previous: first, effectiveDate: "2027-03-01", renewalDate: "2028-03-01" };
  assert.deepEqual(["no", "yes"].map((ran) => termBefore(off, ran).id), ["a", "b"]);
  assert.deepEqual([termBefore(off, ""), termBefore(first, "").id], [null, "a"], "not known until it is answered");
  assert.equal(termBefore({ ...off, status: "active" }, "no").id, "b");
  assert.equal(termBefore({ ...off, status: "Non-renewed" }, "no").id, "a", "declined before it began");
  assert.equal(termBefore({ ...off, status: "Expired" }, "no").id, "b", "it ran its course");
  assert.equal(prefillRenewal(new URLSearchParams(""), { ...off, status: "Expired" }).effective, "2028-03-01");
  assert.equal(termBefore({ ...off, previous: null }, "no").id, "b");
  const v = prefillRenewal(new URLSearchParams(""), off);
  assert.deepEqual([v.effective, v.renewal], ["", ""], "its own end is no guide to when the next begins");
});

test("a corrected start date can't pass the terms beside it", () => {
  const a = { ...onFile, id: "a" }, b = { ...onFile, id: "b", renews: "a", previous: a, effectiveDate: "2027-03-01", renewalDate: "2028-03-01" };
  a.current = b.current = Object.assign(a, { next: b, past: [] });
  const change = (policy, effective, renewal) => policyChanges({ ...again, effective, renewal }, policy).errors.effective || "";
  assert.match(change(b, "2026-03-01", "2028-03-01"), /after the one before/);
  assert.match(change(a, "2027-03-01", "2028-03-01"), /before the next one/);
  assert.deepEqual([change(b, "2027-03-01", "2028-03-02"), change(b, "2027-03-05", "2028-03-01"), change(a, "2026-03-02", "2027-03-01")], ["", "", ""]);
  const typed = (policy, effective, renewal) => factsToSave({ effective, renewal, premium: "2400", period: "yr" }, policy).errors.effective || "";
  assert.match(typed(b, "2026-02-20", "2028-03-01"), /after the one before/);
  assert.equal(typed(a, "2027-03-01", "2028-03-01"), "", "a later term's dates are filed as the next one");
});

test("a PDF from another insurer, or with another number, needs the Renew form", () => {
  const facts = (over) => needsRenewForm({ insurer: "Example Mutual Insurance Co.", last4: "8812", ...over }, onFile);
  assert.deepEqual([facts({}), facts({ insurer: "Palm Insurance" }), facts({ last4: "1234" }), facts({ insurer: "", last4: "" })], [false, true, true, false]);
});

test("the next term starts after this one, and is checked like any policy", () => {
  const next = (over) => nextTerm({ ...again, effective: "2027-03-01", renewal: "2028-03-01", ...over }, onFile);
  assert.deepEqual([next({}).ok, next({}).row.number, next({}).row.effective_date], [true, null, "2027-03-01"]);
  assert.match(next({ effective: "2026-03-01" }).errors.effective, /after the one on file/);
  assert.match(next({ effective: "" }).errors.effective, /Choose/);
  assert.ok(next({ carrier: " " }).errors.carrier);
  assert.equal(nextTerm({ ...again }, { ...onFile, effectiveDate: null }).ok, true);
});

test("a later term read from a PDF keeps what the page did not say", () => {
  const facts = { effective: "2027-03-01", renewal: "2028-03-01", premium: null, period: null };
  assert.deepEqual(termOnFile(onFile, facts), { line: "Homeowners (HO-3)", form: null, carrier: "Example Mutual", number: null, named_insured: null,
    effective_date: "2027-03-01", renewal_date: "2028-03-01", auto_renew: true, premium_amount: 2400, premium_period: "yr" });
  const none = termOnFile({ ...onFile, premiumAmount: null, premiumPeriod: null }, facts);
  assert.deepEqual([none.premium_amount, none.premium_period], [null, null]);
  assert.equal(termOnFile(onFile, { ...facts, premium: 210, period: "mo" }).premium_period, "mo");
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
  // The same amount for another period is another premium.
  assert.deepEqual(fillFrom(facts, { ...blank, premium: "1800", period: "mo" }).differs, ["premium"]);
  // A renewal date the form offered gives way, unless the PDF is about another term.
  const dated = { ...blank, effective: "2026-03-01", renewal: "2027-03-01" };
  assert.equal(fillFrom(facts, dated, { offered: "2027-03-01" }).fill.renewal, "2026-09-01");
  assert.deepEqual(fillFrom(facts, dated).differs, ["renewal"]);
  assert.deepEqual(fillFrom(facts, { ...dated, effective: "2026-04-01" }, { offered: "2027-03-01" }).differs, ["effective", "renewal"]);
});

test("a second PDF replaces what the first one filled in, and never what the broker typed", () => {
  const facts = { insurer: "Second Mutual", insured: "", number: "B-2", line: "Umbrella", effective: "2026-05-01", renewal: "2027-05-01", premium: "$300.00", premiumFor: "year" };
  const ours = { line: "Dwelling", carrier: "First Mutual", number: "A-1", insured: "Pat Example", premium: "1800", period: "yr" };
  const now = { ...typed, ...ours, line: OTHER, other: "Dwelling", number: "A-1 corrected", effective: "", renewal: "" };
  const res = fillFrom(facts, now, { ours });
  assert.deepEqual([res.fill, res.differs], [{ line: "Umbrella", carrier: "Second Mutual", insured: "", effective: "2026-05-01", renewal: "2027-05-01", premium: "300", period: "yr" }, ["number"]]);
});
