import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareTerms, coverChanges, cutShortBy, foldTerms, isNextTerm, latestTerm, newlyDenied, openTerms, outOfOrder, termOn, percentText, premiumChange, renewalRows, risePercent, rosePast, termById, wasCalledOff } from "./terms.js";
import { draftFor, outreachJobs, ownSubject } from "../../desk/logic/outreach.js";
import { coverageDetails, homeForm, withRecorded } from "./coverage-details.js";
import { isCarriedOver, isPastTerm, isRenewed, policyKind, policyStatusLabel } from "./policies.js";
import { attentionItems, renewalNotices } from "./attention.js";
import { askedAbout, requestFor, reviewAsset, reviewEntities } from "./standards.js";
import { searchRecords } from "./search.js";
import { renewalMark } from "./entity-mark.js";
import { renewalMonths, renewalsCalendar } from "./renewals.js";
import { termGap, termOnFile } from "../../desk/logic/policy-form.js";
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
  assert.deepEqual([off.next, ids(off.past), wasCalledOff(off.past[0]), policyStatusLabel(off.past[0])], [null, ["b"], true, "Cancelled"]);
  assert.equal(latestTerm(off).id, "a");
  const [lapsed] = chain(term("a", -375, -10), term("b", 5, 370));
  assert.deepEqual([lapsed.id, policyKind(lapsed), lapsed.next.id], ["a", "exp", "b"]);
});

test("a cancelled renewal leaves the term before it in force; with neither in force the newest shows", () => {
  assert.equal(chain(term("a", -300, 65), term("b", -10, 355, { status: "cancelled" }))[0].id, "a");
  assert.equal(chain(term("a", -700, -335), term("b", -335, 30, { status: "cancelled" }))[0].id, "b");
  assert.equal(chain(term("a", 10, 375), term("b", 375, 740))[0].id, "a");
});

test("a renewal called off does not hide the term filed in its place, however late it was to start", () => {
  const off = { status: "cancelled" }, tree = (...rows) => foldTerms(rows.map(([id, renews, from, to, over]) => ({ ...term(id, from, to, over), renews })));
  // b was filed with the wrong year; c took its place, and c's own renewal d was called off.
  const rows = [["a", null, -718, -353], ["b", "a", 13, 378, off], ["c", "a", -353, 12], ["d", "c", 12, 377, off]];
  for (const list of [rows, [...rows].reverse()]) {
    const [p, ...rest] = tree(...list);
    assert.deepEqual([p.id, rest.length, ids(p.past).sort()], ["c", 0, ["a", "b", "d"]]);
  }
  assert.equal(tree(["a", null, -718, -353], ["b", "a", -340, 25, off], ["c", "a", -353, -3, { status: "expired" }])[0].id, "c", "one that ran its course stands above one called off");
});

test("a renewal that was not taken up leaves the term before it in force until its last day", () => {
  const off = { status: "Non-renewed" };
  const [p] = chain(term("a", -355, 10), term("b", -3, 362, off));
  assert.deepEqual([p.id, policyKind(p), p.next, ids(p.past)], ["a", policyKind(term("a", -355, 10)), null, ["b"]]);
  assert.equal(outOfOrder(p, "2099-01-01"), "", "it holds no place in the order");
  const day = (id, from, to, d1, d2, over) => term(id, from, to, { effectiveDate: d1, renewalDate: d2, ...over });
  const [c] = chain(day("a", -355, 10, "2025-06-01", "2026-06-01"), day("b", -3, 362, "2026-05-19", "2027-05-19", off));
  assert.equal(termOn(c, "2026-05-20").id, "a", "a loss falls under the one that ran");
  // It ran: the one before has ended, or leaves its end out, or another was filed after it.
  assert.equal(chain(term("a", -400, -35), term("b", -35, 330, off))[0].id, "b");
  assert.equal(chain(term("a", -400, null), term("b", -35, 330, off))[0].id, "b");
  for (const c of [off, { status: "Cancelled" }]) assert.equal(chain(term("a", -355, 10), term("b", -30, 335, off), term("c", -3, 362, c))[0].id, "c");
  assert.equal(chain(term("a", -355, 10), term("b", -3, 362, { status: "Lapsed" }))[0].id, "b");
});

test("a renewal that ran its course ended the term before it, whatever that one's dates", () => {
  for (const to of [null, 30]) {
    const open = term("a", -735, to), [p] = chain(open, term("b", -370, -5));
    assert.deepEqual([p.id, p.next, policyKind(p)], ["b", null, "exp"]);
    assert.equal(chain(open, term("b", -370, -5, { status: "expired" }))[0].id, "b");
    assert.equal(chain(open, term("b", -370, -5, { status: "cancelled" }))[0].id, "a");
    assert.equal(chain(open, term("b", -370, -5, { status: "quoted" }))[0].id, "a");
  }
});

test("a cancelled renewal does not hide the terms that followed its replacement", () => {
  const terms = (status, from) => [term("t2", from, 300, { renews: "t1", status: "cancelled" }), term("t1", -735, -370), term("t2b", -370, -40, { renews: "t1", status }), term("t3", -40, 325, { renews: "t2b" })];
  for (const status of ["cancelled", "expired", "active"]) for (const from of [-370, -300]) {
    const [p, ...rest] = foldTerms(terms(status, from));
    assert.deepEqual([p.id, rest.length, p.next, ids(p.past).sort()], ["t3", 0, null, ["t1", "t2", "t2b"]]);
  }
  // It ended a policy set to renew by itself: the broker has said that the renewal did not hold.
  assert.equal(chain(term("a", -370, -5, { autoRenew: true }), term("b", -5, 360, { status: "cancelled" }))[0].id, "b");
});

test("a loss belongs to the term the policy was in that day", () => {
  const on = (id, from, to, renews, status = "active") => term(id, 0, 0, { effectiveDate: from, renewalDate: to, renews, status });
  const a = on("a", "2025-06-01", "2026-06-01", null), off = on("x", "2026-05-20", "2027-05-20", "a", "cancelled"), b = on("b", "2026-06-10", "2027-06-10", "a");
  const p = { ...b, past: [off, a] };
  assert.deepEqual(["2026-05-25", "2026-06-01", "2026-06-05", "2026-06-10", "2025-01-01"].map((day) => termOn(p, day).id), ["a", "a", "b", "b", "b"]);
});

test("policies without a term before them stand alone, and one whose earlier term is gone still shows", () => {
  const list = foldTerms([term("a", -10, 355), term("b", -10, 355, { renews: "gone" }), term("c", -10, 355)]);
  assert.deepEqual([ids(list), list[1].past, list[1].next], [["a", "b", "c"], [], null]);
});

test("a renewal filed in place of one that was called off is the next term, and both stay on file", () => {
  const [now] = foldTerms([term("c", 20, 385, { renews: "a" }), term("b", 20, 385, { renews: "a", status: "cancelled" }), term("a", -345, 20)]);
  assert.deepEqual([now.id, now.next.id, ids(now.past), isRenewed(now), now.next.previous.id], ["a", "c", ["b"], true, "a"]);
  const [then] = foldTerms([term("b", -10, 355, { renews: "a", status: "cancelled" }), term("a", -375, -10), term("c", -10, 355, { renews: "a" })]);
  assert.deepEqual([then.id, ids(then.past).sort()], ["c", ["a", "b"]]);
  // What followed the called-off one is not lost either.
  const [odd] = foldTerms([term("a", -345, 20), term("b", 20, 385, { renews: "a", status: "cancelled" }), term("d", 385, 750, { renews: "b", status: "cancelled" }), term("c", 20, 385, { renews: "a" })]);
  assert.deepEqual(ids(odd.past).sort(), ["b", "d"]);
});

test("a past term is one by its place, whatever its status", () => {
  const [p] = chain(term("a", -400, -35, { status: null }), term("b", -35, 330));
  assert.deepEqual([isPastTerm(p.past[0]), policyStatusLabel(p.past[0]), wasCalledOff(p.past[0])], [true, "Status not on file", false]);
  assert.equal(wasCalledOff(chain(term("a", -400, -35, { status: "cancelled" }), term("b", -35, 330))[0].past[0]), false);
});

test("a renewal is said not to have gone ahead only when it was called off before its start", () => {
  const off = (from) => foldTerms([term("a", -345, 20), term("b", from, 385, { renews: "a", status: "cancelled" }), term("c", 20, 385, { renews: "a" })])[0].past.map(wasCalledOff);
  assert.deepEqual([off(20), off(-10), off(null)], [[true], [false], [false]]);
  assert.equal(wasCalledOff(chain(term("a", 20, 385, { status: "cancelled" }))[0]), false, "a first term");
});

test("a past term ends where the next one began, if that came first", () => {
  const cut = (to, from, over) => cutShortBy(chain(term("a", -300, to), term("b", from, from + 365, over))[0].past[0])?.id;
  assert.deepEqual([cut(65, -10), cut(null, 0), cut(-10, -10), cut(-20, -10)], ["b", "b", undefined, undefined]);
  assert.equal(cutShortBy(chain(term("a", -300, 65), term("b", 10, 375))[0]), null, "one still running");
});

test("so does one whose renewal ran and was then stopped", () => {
  const [p] = chain(term("a", -300, 65, { effectiveDate: "2026-03-01" }), term("b", -60, 305, { status: "cancelled", effectiveDate: "2026-10-30" }), term("c", -10, 355));
  const a = p.past.find((t) => t.id === "a");
  assert.deepEqual([p.id, cutShortBy(a).id, Boolean(outOfOrder(a, "2026-11-05")), outOfOrder(a, "2026-04-01")], ["c", "b", true, ""]);
  assert.equal(cutShortBy(chain(term("a", -300, 65), term("b", -60, -5, { status: "expired" }))[0].past[0]).id, "b");
});

test("every term still to come stays off the earlier terms", () => {
  const [p] = chain(term("a", -300, 65), term("b", 5, 370), term("c", 363, 728));
  assert.deepEqual([p.id, p.next.id, ids(p.past), ids(openTerms(p)), openTerms(p).map(isNextTerm)], ["a", "b", [], ["a", "b", "c"], [false, true, true]]);
  assert.equal(policyStatusLabel(p.later[0]), policyStatusLabel(p.next));
  assert.equal(termById([p], "c").id, "c");
});

test("terms keep their order when a date is corrected", () => {
  const on = (id, day, renews = null, over = {}) => term(id, 0, 0, { effectiveDate: day, renews, ...over });
  const [p] = foldTerms([on("a", "2026-03-01"), { ...on("b", "2027-03-01", "a"), effectiveInDays: 90, renewalInDays: 455 }]);
  assert.match(outOfOrder(p.next, "2026-03-01"), /after the one before/);
  assert.match(outOfOrder(p, "2027-03-01"), /before the next one/);
  assert.deepEqual([outOfOrder(p.next, "2027-03-02"), outOfOrder(p, "2026-03-05"), outOfOrder({ id: "x" }, "2020-01-01")], ["", "", ""]);
});

test("a request and a decision made in one term still stand in the next", () => {
  const low = { coverages: [{ label: "Dwelling", limit: "$500,000", recommended: "$600,000" }] };
  const review = (...terms) => reviewEntities([{ id: "e", owner: "c", assets: [{ id: "h", name: "Home", type: "home", meta: "", held: [], policies: chain(...terms) }] }]).items[0];
  const before = review(term("a", -345, 20, low)), after = review(term("a", -365, 0, low), term("b", 0, 365, low));
  const idOf = (item) => item.findings.map((f) => f.id).find((id) => id.startsWith("recommended-"));
  assert.deepEqual([idOf(before), idOf(after)], ["recommended-a-dwelling", "recommended-a-dwelling"]);
  const moved = review(term("a", -365, 0, low), term("b", 0, 365, { coverages: [{ label: "Other structures", limit: "$1", recommended: "$2" }, ...low.coverages] }));
  assert.deepEqual(moved.findings.map((f) => f.id).filter((id) => id.startsWith("recommended-")), ["recommended-a-other-structures", "recommended-a-dwelling"], "whatever its row");
  const { context, policyId } = requestFor(before, idOf(before));
  assert.equal(policyId, "a");
  assert.equal(askedAbout(after, idOf(after), [{ assetId: "h", context, policyId }]), true);
  assert.equal(askedAbout(after, idOf(after), [{ assetId: "h", context, policyId: "other" }]), false);
});

test("search finds a document of any term, at that term", () => {
  const policies = chain(term("a", -400, -35, { documents: [{ name: "Old declarations" }] }), term("b", -35, 330, { documents: [{ name: "New declarations" }] }));
  const hrefs = searchRecords("declarations", [{ id: "e", name: "E", assets: [{ id: "h", name: "Home", policies }] }]).filter((r) => r.type === "document").map((r) => r.href);
  assert.deepEqual(hrefs.sort(), ["#/keep/policy/a", "#/keep/policy/b"]);
});

test("the year of renewals counts a renewed policy at its new premium, and reminds of nothing", () => {
  const rows = (policies) => policies.map((policy) => ({ policy, asset: { name: "Home" }, entity: { name: "E" } })), today = new Date(2026, 5, 1, 12);
  const alone = rows(chain(term("a", -345, 20))), renewed = rows(chain(term("a", -345, 20), term("b", 20, 385, { premiumAmount: 1300 })));
  assert.deepEqual([alone, renewed].map((r) => renewalMonths(r, today).reduce((n, m) => n + m.premium, 0)), [1000, 1300]);
  assert.deepEqual([alone, renewed].map((r) => renewalsCalendar(r, today).split("BEGIN:VALARM").length - 1), [2, 0]);
});

test("a next term filed from Record cover says what it lacks", () => {
  const on = { ...term("a", -345, 20), effectiveDate: "2026-01-01", renewalDate: "2027-01-01" };
  const gap = (policy, facts) => termGap(termOnFile(policy, { effective: "2027-01-01", renewal: null, premium: null, period: null, ...facts }), policy);
  assert.match(gap(on, {}), /renewal date/);
  assert.match(gap({ ...on, carrier: "" }, { renewal: "2028-01-01" }), /insurer/);
  assert.equal(gap(on, { renewal: "2028-01-01" }), "");
  assert.match(gap(on, { effective: "2026-12-20" }), /renewal date/, "this term's own end");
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

test("amounts are held against each other only where the rest of the value agrees", () => {
  const kindOf = (a, b) => coverChanges(home({ line: "Collection", coverages: [cover("X", a)] }), home({ line: "Collection", coverages: [cover("X", b)] }), "other", []).map((r) => r.kind)[0] ?? "same";
  for (const [a, b, kind] of [
    ["$500,000 replacement cost", "$500,000 actual cash value", "changed"], ["$500,000 replacement cost", "$600,000 actual cash value", "changed"], ["$500,000 replacement cost", "$600,000 replacement cost", "more"],
    ["$250,000 per person / $500,000 per accident", "$250K/$500K", "same"], ["$500,000 per accident", "$500,000 per person", "changed"], ["$500,000 per accident", "$250,000 per person", "changed"], ["$500,000", "$500,000 per accident", "same"],
    ["100/300/100", "100/300/50", "less"], ["100/300/100", "$100K/$300K/$100K", "same"], ["100/300", "$100K/$300K", "same"], ["$250K/$500K", "$300K/$400K", "changed"], ["2%", "5%", "more"], ["2%", "2.0 %", "same"], ["2%", "$5,000", "changed"], ["$1 million", "$1,000,000", "same"], ["$500 for 2 years", "$500 for 3 years", "changed"], ["100/300", "$100,000 / $300,000", "same"],
  ]) assert.equal(kindOf(a, b), kind, `${a} to ${b}`);
  const perils = (a, b) => coverChanges(home({ deductibles: [["Hurricane", a]] }), home({ deductibles: [["Hurricane", b]] }), "home", DEFS.home).map((r) => r.kind);
  assert.deepEqual([perils("2%", "5%"), perils("5%", "2%"), perils("2% ($500 minimum)", "5% ($500 minimum)")], [["less"], ["more"], ["changed"]]);
});

test("a cover turned down says so, and an included one with an amount is neither lost nor gained", () => {
  const was = home({ endorsements: ["Water backup $10K", "Identity theft"] });
  const now = home({ endorsements: ["Water backup excluded"], coverages: [cover("Identity theft", "$25,000")] });
  assert.deepEqual(coverChanges(was, now, "home", DEFS.home).map((r) => [r.kind, r.was, r.now]), [["dropped", "$10K", "Not covered"], ["changed", "Included", "$25,000"]]);
});

test("collision or comprehensive dropped from a car's policy is a loss, though a deductible is its amount", () => {
  const car = (coverages, deductibles = [], terms = {}) => ({ line: "Personal auto", carrier: "Acme", endorsements: [], coverages, deductibles, terms });
  const full = car([cover("Bodily injury liability", "$250K / $500K"), cover("Collision", "ACV"), cover("Comprehensive", "ACV")], [["Collision", "$500"], ["Comprehensive", "$500"]]);
  const less = car([cover("Bodily injury liability", "$250K / $500K"), cover("Comprehensive", "ACV")], [["Comprehensive", "$500"]]);
  assert.deepEqual(coverChanges(full, less, "auto", DEFS.auto).map((r) => [r.kind, r.name, r.now]), [["dropped", "Collision", "Not listed"]]);
  assert.deepEqual(coverChanges(less, full, "auto", DEFS.auto).map((r) => [r.kind, r.name]), [["added", "Collision"]]);
  const said = (has) => car([], [], { "auto.comprehensive": { has, value: has ? "$500" : "" } });
  assert.deepEqual(coverChanges(said(true), said(false), "auto", DEFS.auto).map((r) => [r.kind, r.name, r.now]), [["dropped", "Comprehensive", "Not covered"]]);
});

test("a cover the new term turns down, which the last one never mentioned, is named", () => {
  const recorded = (terms) => home({ terms }), no = { has: false, value: "" }, yes = { has: true, value: "$10,000" };
  const named = (a, b) => newlyDenied(a, b, "home", DEFS.home);
  assert.deepEqual(named(home({}), recorded({ "home.water_backup": no })), ["Water backup"]);
  assert.deepEqual([named(recorded({ "home.water_backup": yes }), recorded({ "home.water_backup": no })), named(recorded({ "home.water_backup": no }), recorded({ "home.water_backup": no })), named(home({}), recorded({ "home.water_backup": yes }))], [[], [], []]);
  assert.deepEqual(compareTerms(home({}), recorded({ "home.water_backup": no }), "home", DEFS.home).denied, ["Water backup"]);
});

test("cents in a monthly premium count", () => {
  const of = (was, now) => premiumChange({ premiumAmount: was, premiumPeriod: "mo" }, { premiumAmount: now, premiumPeriod: "mo" });
  assert.deepEqual([percentText(of(20.5, 20.49)), of(199.5, 219.49).pct, rosePast({ premium: of(199.5, 219.49) }, 10)], ["No change", 10.03, true]);
  assert.equal(percentText({ pct: 0.04, diff: 1 }), "Under 0.1%");
});

test("a deductible only one term lists is a difference, and one where there was none is less cover", () => {
  const of = (...deductibles) => home({ deductibles }), rows = (a, b) => coverChanges(a, b, "home", DEFS.home).map((r) => [r.kind, r.name, r.was, r.now]);
  assert.deepEqual(rows(of(), of(["Hurricane", "5%"])), [["changed", "Hurricane deductible", "Not listed", "5% deductible"]]);
  assert.deepEqual(rows(of(["Glass", "$100"]), of()), [["changed", "Glass deductible", "$100", "Not listed"]]);
  assert.deepEqual([rows(of(["All other perils", "$0"]), of(["All other perils", "$2,500"])), rows(of(["All other perils", "$2,500"]), of(["All other perils", "None"]))].map((r) => r[0][0]), ["less", "more"]);
  assert.deepEqual(rows(of(["Glass", "$0"]), of(["Glass", "None"])), []);
  // A fact that states no amount, such as a named lender, is not one of these.
  const lender = home({ coverages: [cover("Mortgagee", "")] });
  assert.deepEqual(rows(lender, of()), []);
});

test("a gap between two terms is still an alarm, and says when cover starts again", () => {
  const homes = (...terms) => [{ id: "e", owner: "c", assets: [{ id: "h", name: "Home", type: "home", meta: "", held: [], policies: chain(...terms) }] }];
  const bell = (...terms) => renewalNotices(homes(...terms)).map((n) => [n.kind, n.sub]);
  assert.deepEqual(bell(term("a", -370, -5)), [["exp", "Home · action needed"]]);
  assert.deepEqual(bell(term("a", -370, -5), term("b", 3, 368)), [["exp", "Home · next term starts in 3 days"]]);
  assert.deepEqual(bell(term("a", -370, -5, { autoRenew: true }), term("b", 3, 368)), [["exp", "Home · next term starts in 3 days"]], "one that renews by itself");
  assert.deepEqual(bell(term("a", -370, -5, { autoRenew: true })), [["warn", "Home · confirm that it renewed"]]);
  assert.deepEqual(bell(term("a", -370, -5), term("b", 3, 368, { status: "quoted" })), [["exp", "Home · action needed"]]);
  const said = (...terms) => reviewEntities(homes(...terms)).items[0].findings.map((f) => f.why).filter((w) => w.includes("Its next term starts in 1 day."));
  assert.ok(said(term("a", -370, -5), term("b", 1, 366)).length);
  assert.equal(said(term("a", -370, -5)).length, 0);
  // Before the end too, whether or not the policy renews by itself.
  for (const autoRenew of [false, true]) {
    const early = (starts) => homes(term("a", -345, 20, { autoRenew }), term("b", starts, 386));
    const findings = (starts) => reviewEntities(early(starts)).items[0].findings.filter((f) => /^(renew|gap)-/.test(f.id)).map((f) => f.why);
    assert.deepEqual([findings(20), findings(21)], [[], ["It ends in 20 days. Its next term starts in 21 days. There is no cover between the two."]]);
    assert.deepEqual(renewalNotices(early(21)).map((n) => n.sub), ["Home · next term starts in 21 days"]);
    // What was decided about "ends soon", before the next term was filed, was not about this.
    const [gap] = reviewEntities(early(21)).items[0].findings.filter((f) => /^(renew|gap)-/.test(f.id));
    assert.deepEqual([gap.id, attentionItems(early(21)).filter((i) => i.policy).map((i) => i.kind)], ["gap-b", ["expiring"]]);
  }
});

test("on the map, a renewed policy does not hide one that is about to end", () => {
  const mark = (...policies) => renewalMark({ assets: [{ policies }] }, new Date(2026, 0, 1, 12));
  const [renewed] = chain(term("a", -355, 10), term("b", 10, 375)), car = term("z", -350, 15);
  assert.deepEqual([mark(renewed, car), mark(renewed).tone], [{ text: "Renews Jan 16", tone: "warn" }, "ok"]);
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

test("a term nobody has confirmed yet loses nothing when the one before it is updated", () => {
  const yes = (value) => ({ "home.water_backup": { has: true, value } }), at = { termsCheckedAt: "2026-12-01T00:00:00Z" };
  const covers = (was, now) => {
    const [p] = foldTerms([withRecorded(term("a", -300, 65, was), DEFS.home), withRecorded({ ...term("b", 65, 430, now), renews: "a" }, DEFS.home)]);
    const c = compareTerms(p, p.next, "home", DEFS.home);
    return [...c.covers.map((x) => x.kind), ...c.first, ...c.denied];
  };
  assert.deepEqual(covers({ ...at, terms: yes("$10,000") }, {}), [], "recorded after the renewal was filed");
  assert.deepEqual(covers({ ...at, terms: yes("$20,000") }, { terms: yes("$10,000") }), [], "raised after it");
  assert.deepEqual(covers({ ...at, terms: yes("$20,000") }, { ...at, terms: yes("$10,000") }), ["less"], "confirmed, it is a real difference");
  const typed = (limit) => ({ coverages: [{ tag: "A", label: "Dwelling", limit }] });
  assert.deepEqual(covers(typed("$500,000"), typed("$400,000")), ["less"], "what the policies' own text says still counts");
});

test("a recorded cover is held against the last term's once, under whatever title it was typed", () => {
  const typed = { coverages: [{ label: "Mold", limit: "$10,000" }, { label: "Dwelling", limit: "$500,000" }] };
  const recorded = (value) => withRecorded(term("x", -5, 360, { ...typed, terms: value ? { "home.mold": value } : {} }), DEFS.home);
  const kinds = (a, b) => compareTerms(recorded(a), recorded(b), "home", DEFS.home).covers.map((c) => [c.name, c.kind]);
  const at = (value) => ({ has: true, value });
  assert.deepEqual([kinds(at("$5,000"), at("$10,000")), kinds(at("$20,000"), at("$30,000")), kinds(null, at("$30,000"))], Array(3).fill([["Mold and rot", "more"]]));
  assert.deepEqual([kinds(at("$20,000"), { has: false }), kinds(at("$20,000"), null)], [[["Mold and rot", "dropped"]], [["Mold and rot", "less"]]]);
  assert.deepEqual([kinds(at("$20,000"), at("$20,000")), kinds(null, at(""))], [[], []]);
  // The home's own wind cover is still there when a separate wind policy is recorded.
  const wind = (terms) => withRecorded(term("x", -5, 360, { coverages: [{ label: "Windstorm", limit: "$10,000" }], terms }), DEFS.home);
  assert.deepEqual(coverChanges({ ...wind({}), termsCheckedAt: "2025-01-01" }, wind({ "home.windstorm_policy": at("") }), "home", DEFS.home).map((c) => c.kind), ["added"]);
  // A list's recorded total is compared; one that only adds up its items is not.
  const listed = (value, ring = "$22,000") => withRecorded(term("x", -5, 360, { line: "Scheduled personal property", coverages: [{ label: "Diamond ring", limit: ring }, { label: "Watch", limit: "$10,000" }], terms: value ? { "valuables.scheduled": at(value) } : {} }), DEFS.valuables);
  const totals = (a, b) => coverChanges(a, b, "valuables", DEFS.valuables).map((c) => [c.was, c.now, c.kind]);
  assert.deepEqual([totals(listed("$60,000"), listed("$32,000")), totals(listed("$60,000"), listed(""))], Array(2).fill([["$60,000", "$32,000", "less"]]));
  assert.deepEqual([totals(listed(""), listed("$32,000")), totals(listed(""), listed("", "$20,000"))], [[], [["$22,000", "$20,000", "less"]]]);
  // Items the broker recorded as gone are not still compared one by one.
  const rings = (terms) => withRecorded(term("x", -5, 360, { line: "Scheduled personal property", coverages: [{ label: "Diamond ring", limit: "$22,000" }], terms }), DEFS.valuables);
  assert.ok(coverChanges(rings({}), rings({ "valuables.scheduled": { has: false } }), "valuables", DEFS.valuables).some((c) => c.kind === "dropped"));
});

test("each line of a cover that states several is compared", () => {
  const of = (line, type, ...rows) => withRecorded(term("x", -5, 360, { line, coverages: rows.map(([label, limit]) => ({ label, limit })) }), DEFS[type]);
  const flood = (...rows) => of("Flood (NFIP)", "home", ...rows), building = ["Building", "$250,000"], contents = ["Contents", "$100,000"];
  const kinds = (a, b, type = "home") => coverChanges(a, b, type, DEFS[type]).map((c) => [c.name, c.was, c.now, c.kind]);
  assert.deepEqual(kinds(flood(building, contents), flood(building)), [["Contents", "$100,000", "Not listed", "dropped"]]);
  assert.deepEqual(kinds(flood(building, contents), flood(contents)), [["Building", "$250,000", "Not listed", "dropped"]]);
  assert.deepEqual(kinds(flood(building, contents), flood(building, ["Contents", "$10,000"])), [["Contents", "$100,000", "$10,000", "less"]]);
  assert.deepEqual(kinds(flood(building, contents), flood(contents, building)), []);
  const work = (total) => of("Professional liability", "business", ["Each claim", "$1,000,000"], ["Aggregate", total]);
  assert.deepEqual(kinds(work("$3,000,000"), work("$1,000,000"), "business").map((c) => c[3]), ["less"]);
});

test("a cover written down for the first time is not called added", () => {
  const D = DEFS.home, of = (terms, over) => withRecorded(term("x", -5, 360, { coverages: [{ label: "Dwelling", limit: "$500,000" }], terms, ...over }), D);
  const read = of({ "home.other_structures": { has: true, value: "$50,000" } });
  const said = (was, ...rest) => { const c = compareTerms(was, read, "home", D, ...rest); return [c.covers.map((x) => x.kind), c.first.length]; };
  assert.deepEqual([said(of({})), said(of({}, { termsCheckedAt: "2025-01-01" })), said(of({}), new Set(["home.dwelling"]))], [[[], 1], [["added"], 0], [[], 0]]);
});

test("a client's page leaves out a row the brokerage hides, unless the policy names it", () => {
  const shown = new Set(["home.dwelling"]), D = DEFS.home, name = D.find((d) => d.key === "home.vacant_or_building").labels[0];
  const was = (over) => withRecorded(term("a", -370, -5, { terms: { "home.vacant_or_building": { has: true, value: "" } }, ...over }), D);
  const now = withRecorded(term("b", -5, 360, { terms: { "home.vacant_or_building": { has: false }, "home.food_spoilage": { has: false } } }), D);
  const both = (a, ...rest) => { const c = compareTerms(a, now, "home", D, ...rest); return [c.covers.length, c.denied.length]; };
  assert.deepEqual([both(was()), both(was(), shown), both(was(), new Set(["home.vacant_or_building", "home.food_spoilage"]))], [[1, 1], [0, 0], [1, 1]]);
  assert.deepEqual(both(was({ coverages: [{ label: name, limit: "$5,000" }] }), shown), [1, 0]);
});

test("a policy that ended just before its next term is about that term, wherever it is raised", () => {
  const next = { coverages: [{ label: "Dwelling", limit: "$500,000" }] };
  const home = (...terms) => ({ id: "h", name: "House", type: "home", meta: "", held: [], policies: chain(...terms) });
  const jobs = (...terms) => outreachJobs({ entities: [{ id: "e", owner: "c", name: "Me", assets: [home(...terms)] }], clients: [{ id: "c", name: "Ana Reyes" }] }).filter((j) => /^ended-/.test(j.id));
  const [gap] = jobs(term("a", -370, -5, next), term("b", 3, 368, next)), [gone] = jobs(term("a", -370, -5, next));
  assert.deepEqual([gap.messageId, gone.messageId], ["not-started", "ended"]);
  assert.match(gap.finding.why, /^It is no longer in force\. Its next term starts in 3 days\. Until then, no policy on file carries: /);
  assert.equal(draftFor(gap, { subject: "{date}", body: "" }, { dateOf: (d) => `day ${d}` }).subject, "day 3");
  // One called off before it began, with another in its place: the day is that one's.
  const [instead] = jobs(term("a", 10, 375, { ...next, status: "cancelled" }), term("b", 20, 385, next));
  assert.equal(draftFor(instead, { subject: "{date}", body: "" }, { dateOf: (d) => `day ${d}` }).subject, "day 20");
  // Written to about the end, before the next term was filed: the days between are not settled by that.
  const lapse = { subject: "{policy} ends {date}", body: "{date}" }, on = { dateOf: (d) => `day ${d}` }, subjectOf = (j) => ownSubject(j, lapse, on);
  const book = (...terms) => ({ entities: [{ id: "e", owner: "c", name: "Me", assets: [home(...terms)] }], clients: [{ id: "c", name: "Ana Reyes" }], subjectOf });
  const ending = (sent, ...terms) => outreachJobs({ ...book(...terms), messages: sent }).find((j) => j.messageId === "lapse");
  const early = [term("a", -345, 20, next), term("b", 25, 390, next)];
  const wrote = (...terms) => [{ clientId: "c", assetId: "h", campaign: "lapse", at: Date.now(), subject: subjectOf(ending([], ...terms)) }];
  assert.deepEqual([wrote(early[0])[0].subject, wrote(...early)[0].subject, draftFor(ending([], ...early), lapse, on).body], ["Homeowners (HO-3) ends day 20", "Homeowners (HO-3) ends day 20 to day 25", "day 20"]);
  assert.deepEqual([ending(wrote(early[0]), early[0]).state, ending(wrote(early[0]), ...early).state, ending(wrote(...early), ...early).state], ["sent", "open", "sent"]);
  const panel = { asset: "home", top: [{ key: "home.dwelling" }] };
  assert.equal(coverageDetails(home(term("a", -370, -5, next), term("b", 3, 368, next)), { defs: DEFS.home, panel }).bands[0].rows[0].status, "pending");
  const condo = { line: "Condo (HO-6)" };
  assert.equal(homeForm(home(term("a", -370, -5, condo), term("b", 3, 368, condo))), "condo", "the next term says what kind of home it is");
  // An umbrella already bought is not advised.
  const cars = (...terms) => [{ id: "e", owner: "c", assets: ["x", "y"].map((id, i) => ({ id, name: id, type: "auto", held: [], policies: i ? [] : chain(...terms.map((t) => ({ ...t, line: "Personal umbrella" }))) })) }];
  const advised = (...terms) => reviewEntities(cars(...terms), { residential: { umbrellaVehicleCount: 2 } }).items.flatMap((i) => i.findings).some((f) => f.id === "umbrella" && f.group === "consider");
  assert.deepEqual([advised(term("a", -370, -5)), advised(term("a", -370, -5), term("b", 3, 368))], [true, false]);
});

test("cover copied from the last term is not the broker's word on this one", () => {
  const [p] = chain(term("a", -370, -5, { termsCheckedAt: "2025-01-01" }), term("b", -5, 360)), checked = chain(term("a", -370, -5), term("b", -5, 360, { termsCheckedAt: "2026-01-01" }))[0];
  assert.deepEqual([isCarriedOver(p), isCarriedOver(p.previous), isCarriedOver(checked)], [true, false, false]);
});

test("the desk lists renewals by how much they rose, and marks those past the percentage", () => {
  const row = (name, ...premiums) => ({ asset: { name }, entity: {}, policy: chain(...premiums.map((n, i) => term(`${name}${i}`, -300 + i * 365, 65 + i * 365, { premiumAmount: n })))[0] });
  const rows = renewalRows([row("Alone", 500), row("Small", 1000, 1050), row("Big", 1000, 1300), row("Exact", 1000, 1100), row("Unknown", null, 900)]);
  assert.deepEqual(rows.map((r) => r.asset.name), ["Big", "Exact", "Small", "Unknown"]);
  assert.deepEqual(rows.map((r) => rosePast(r, 10)), [true, false, false, false]);
  assert.deepEqual([rows[0].was.id, rows[0].now.id], ["Big0", "Big1"]);
  const [off] = chain(term("a", -375, -10, { premiumAmount: 1000 }), term("b", -10, 355, { premiumAmount: 2000, status: "cancelled" }));
  assert.equal(renewalRows([{ policy: off, asset: { name: "Off" }, entity: {} }]).length, 0, "a cancelled renewal is no rise");
});

test("the percentage is a plain number", () => {
  assert.deepEqual(["10", " 7.5 % ", "0", "", "abc", "-5", "1000"].map(risePercent), [10, 7.5, 0, null, null, null, null]);
});
