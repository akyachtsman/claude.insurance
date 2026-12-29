import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareTerms, comingTerm, coverChanges, foldTerms, isNextTerm, latestTerm, percentText, premiumChange, renewalRows, risePercent, rosePast, termById } from "./terms.js";
import { isPastTerm, isRenewed, policyKind, policyStatusLabel } from "./policies.js";
import { attentionItems, renewalNotices } from "./attention.js";
import { reviewAsset } from "./standards.js";
import { coverageBoard } from "../../desk/logic/coverage.js";

const DEFS = JSON.parse(readFileSync(new URL("../../../content/coverage-parameters.json", import.meta.url), "utf8"));
const term = (id, from, to, over = {}) => ({ id, line: "Homeowners (HO-3)", carrier: "Acme", status: "active", effectiveInDays: from, renewalInDays: to, renews: null, coverages: [], endorsements: [], deductibles: [], premiumAmount: 1000, premiumPeriod: "yr", ...over });
const chain = (...terms) => foldTerms(terms.map((t, i) => ({ ...t, renews: i ? terms[i - 1].id : null })).reverse());
const ids = (list) => list.map((p) => p.id);

test("a policy is shown once, as the newest term in force", () => {
  const [p, ...rest] = chain(term("a", -800, -435), term("b", -435, -70), term("c", -70, 295));
  assert.deepEqual([p.id, rest.length, ids(p.past), p.next, p.previous.id], ["c", 0, ["b", "a"], null, "b"]);
  assert.deepEqual([isPastTerm(p.past[0]), isPastTerm(p), isNextTerm(p)], [true, false, false]);
  assert.deepEqual([policyStatusLabel(p.past[0]), policyStatusLabel(p)], ["Past term", "Active"]);
  const [q] = chain(term("a", -400, -35, { status: "cancelled" }), term("b", -35, 330));
  assert.equal(policyStatusLabel(q.past[0]), "Cancelled");
});

test("an early renewal waits beside the term in force, and takes over on its first day", () => {
  const [now] = chain(term("a", -345, 20), term("b", 20, 385));
  assert.deepEqual([now.id, now.next.id, isNextTerm(now.next), policyKind(now), isRenewed(now)], ["a", "b", true, "ok", true]);
  const [then] = chain(term("a", -365, 0), term("b", 0, 365));
  assert.deepEqual([then.id, ids(then.past)], ["b", ["a"]]);
});

test("a next term that leaves a gap, was called off or has no date does not hide the end", () => {
  for (const next of [term("b", 25, 385), term("b", 20, 385, { status: "cancelled" }), term("b", null, 385, { status: "quoted" }), term("b", 20, 385, { status: "pending" })]) {
    const [p] = chain(term("a", -345, 20), next);
    assert.deepEqual([p.id, policyKind(p)], ["a", "warn"]);
  }
  const [off] = chain(term("a", -345, 20), term("b", 20, 385, { status: "cancelled" }));
  assert.equal(comingTerm(off), null);
  assert.equal(latestTerm(off).id, "a");
  const [lapsed] = chain(term("a", -375, -10), term("b", 5, 370));
  assert.deepEqual([lapsed.id, policyKind(lapsed), comingTerm(lapsed).id], ["a", "exp", "b"]);
});

test("a cancelled renewal leaves the term before it in force; with neither in force the newest shows", () => {
  assert.equal(chain(term("a", -300, 65), term("b", -10, 355, { status: "cancelled" }))[0].id, "a");
  assert.equal(chain(term("a", -700, -335), term("b", -335, 30, { status: "cancelled" }))[0].id, "b");
  assert.equal(chain(term("a", 10, 375), term("b", 375, 740))[0].id, "a");
});

test("policies without a term before them stand alone, and one whose earlier term is gone still shows", () => {
  const list = foldTerms([term("a", -10, 355), term("b", -10, 355, { renews: "gone" }), term("c", -10, 355)]);
  assert.deepEqual([ids(list), list[1].past, list[1].next], [["a", "b", "c"], [], null]);
});

test("every term can be found by its id", () => {
  const list = [...chain(term("a", -400, -35), term("b", -35, 330), term("c", 330, 695)), term("z", 0, 1)];
  assert.deepEqual(["a", "b", "c", "z"].map((id) => termById(list, id).id), ["a", "b", "c", "z"]);
  assert.equal(termById(list, "x"), null);
});

test("the bell is quiet about a term whose next one is on file", () => {
  const bell = (policies) => renewalNotices([{ id: "e", assets: [{ id: "h", name: "Home", type: "home", policies }] }]).length;
  assert.deepEqual([bell(chain(term("a", -345, 20))), bell(chain(term("a", -345, 20), term("b", 20, 385)))], [1, 0]);
});

test("no page asks a client to renew what is already renewed", () => {
  const home = (policies) => [{ id: "e", owner: "c", assets: [{ id: "h", name: "Home", type: "home", meta: "", held: [], policies }] }];
  const kindsOf = (policies) => attentionItems(home(policies)).filter((i) => i.policy).map((i) => i.kind);
  const findings = (policies) => reviewAsset(home(policies)[0].assets[0]).findings.map((f) => f.id).filter((id) => id.startsWith("renew-"));
  const days = (policies) => coverageBoard({ entities: home(policies) })[0].renewsInDays;
  const alone = chain(term("a", -345, 20)), renewed = chain(term("a", -345, 20), term("b", 20, 385));
  assert.deepEqual([kindsOf(alone), findings(alone), days(alone)], [["expiring"], ["renew-a"], 20]);
  assert.deepEqual([kindsOf(renewed), findings(renewed), days(renewed)], [[], [], 385]);
});

test("premiums are compared by the year", () => {
  const change = premiumChange({ premiumAmount: 100, premiumPeriod: "mo" }, { premiumAmount: 1380, premiumPeriod: "yr" });
  assert.deepEqual(change, { was: 1200, now: 1380, diff: 180, pct: 15 });
  assert.equal(premiumChange({ premiumAmount: null }, { premiumAmount: 1 }), null);
  assert.equal(premiumChange({ premiumAmount: 0, premiumPeriod: "yr" }, { premiumAmount: 5, premiumPeriod: "yr" }).pct, null);
  assert.deepEqual([15, -3.2, 0].map((pct) => percentText({ pct, diff: pct })), ["+15%", "−3.2%", "No change"]);
  assert.deepEqual([percentText({ pct: 0, diff: 1 }), percentText(null)], ["Under 0.1%", ""]);
});

const cover = (label, limit) => ({ label, limit });
const home = (over) => ({ line: "Homeowners (HO-3)", carrier: "Acme", coverages: [], endorsements: [], deductibles: [], ...over });
const kinds = (rows) => rows.map((r) => [r.kind, r.name, r.was, r.now]);

test("covers are held against each other whatever they are called, the losses first", () => {
  const was = home({ coverages: [cover("Dwelling", "$900,000"), cover("Personal liability", "$300,000"), cover("Loss of use", "$90,000")], endorsements: ["Water backup $10K"], deductibles: [["All other perils", "$2,500"]] });
  const now = home({ coverages: [cover("Coverage A - Dwelling", "$950,000"), cover("Personal liability", "$100,000"), cover("Loss of use", "$90K")], endorsements: ["Identity theft"], deductibles: [["All other perils", "$5,000"]] });
  const rows = coverChanges(was, now, "home", DEFS.home);
  assert.deepEqual(rows.map((r) => r.kind), ["dropped", "less", "less", "more", "added"]);
  assert.match(rows[0].name, /water/i);
  assert.equal(rows[0].now, "Not listed");
  assert.deepEqual([rows[3].was, rows[3].now], ["$900,000", "$950,000"]);
  assert.deepEqual(coverChanges(was, was, "home", DEFS.home), []);
});

test("a cover turned down says so, and an included one is not a changed amount", () => {
  const was = home({ endorsements: ["Water backup $10K", "Identity theft"] });
  const now = home({ endorsements: ["Water backup excluded"], coverages: [cover("Identity theft", "$25,000")] });
  assert.deepEqual(coverChanges(was, now, "home", DEFS.home).map((r) => [r.kind, r.was, r.now]), [["dropped", "$10K", "Not covered"]]);
});

test("a kind of asset with no list is compared by its own words", () => {
  const was = home({ line: "Collection", coverages: [cover("Stamps", "$5,000"), cover("Coins", "$2,000")] });
  const now = home({ line: "Collection", coverages: [cover("stamps", "$4,000"), cover("Medals", "$100")] });
  assert.deepEqual(kinds(coverChanges(was, now, "other", [])), [["dropped", "Coins", "$2,000", "Not listed"], ["less", "stamps", "$5,000", "$4,000"], ["added", "Medals", "Not listed", "$100"]]);
});

test("a listed item that was dropped is named", () => {
  const items = (...coverages) => home({ line: "Scheduled personal property", coverages });
  const rows = coverChanges(items(cover("Diamond ring", "$22,000"), cover("Watch", "$9,000")), items(cover("Diamond ring", "$24,000")), "valuables", DEFS.valuables);
  assert.deepEqual(kinds(rows), [["dropped", "Watch", "$9,000", "Not listed"], ["more", "Diamond ring", "$22,000", "$24,000"]]);
});

test("a new insurer or form is part of the comparison", () => {
  const c = compareTerms(home({ form: "HO-3", premiumAmount: 1000 }), home({ carrier: "Other Co", form: "HO-3 ", premiumAmount: 1100 }), "home", DEFS.home);
  assert.deepEqual([c.facts.map((f) => [f.name, f.was, f.now]), c.premium.pct], [[["Insurer", "Acme", "Other Co"]], 10]);
});

test("the desk lists renewals by how much they rose, and marks those past the percentage", () => {
  const row = (name, ...premiums) => ({ asset: { name }, entity: {}, policy: chain(...premiums.map((n, i) => term(`${name}${i}`, -300 + i * 365, 65 + i * 365, { premiumAmount: n })))[0] });
  const rows = renewalRows([row("Alone", 500), row("Small", 1000, 1050), row("Big", 1000, 1300), row("Exact", 1000, 1100), row("Unknown", null, 900)]);
  assert.deepEqual(rows.map((r) => r.asset.name), ["Big", "Exact", "Small", "Unknown"]);
  assert.deepEqual(rows.map((r) => rosePast(r, 10)), [true, false, false, false]);
  assert.deepEqual([rows[0].was.id, rows[0].now.id], ["Big0", "Big1"]);
});

test("the percentage is a plain number", () => {
  assert.deepEqual(["10", " 7.5 % ", "0", "", "abc", "-5", "1000"].map(risePercent), [10, 7.5, 0, null, null, null, null]);
});
