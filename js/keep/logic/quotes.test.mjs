import test from "node:test";
import assert from "node:assert/strict";
import { canChoose, compareRows, lowestOf, parts, premiumOf, quoteSets, setNotice, toChoose, yearlyNote } from "./quotes.js";

const NOW = new Date(2026, 11, 29, 20);
const row = (id, over) => ({ id, placement_id: "p1", asset_id: "a1", asset_name: "Lake house", cover: "Homeowners", request_id: null, company_name: id, market: "standard", stage: "offered",
  premium: "4200", premium_period: "yr", limits: "", deductible: "", leaves_out: "", valid_until: null, seen: "s", chosen_at: null, chosen_changed: false, ...over });
const one = (...rows) => quoteSets(rows, NOW)[0];

test("one set for each cover being placed, lowest yearly price first", () => {
  const sets = quoteSets([row("A"), row("B", { premium: "340", premium_period: "mo" }), row("C", { placement_id: "p2", cover: "Flood" })], NOW);
  assert.deepEqual(sets.map((s) => [s.cover, s.quotes.map((q) => q.company)]), [["Homeowners", ["B", "A"]], ["Flood", ["C"]]]);
  assert.equal(premiumOf(sets[0].quotes[0]), "$340 / mo");
  assert.equal(yearlyNote(sets[0].quotes[0]), "$4,080 for a year");
  assert.equal(yearlyNote(sets[0].quotes[1]), "");
  assert.equal(premiumOf({ premium: 99.5, period: "mo" }), "$99.50 / mo");
});

test("where a set stands, and which of its quotes can be chosen", () => {
  const states = {
    open: one(row("A"), row("B", { valid_until: "2026-12-01" })),
    past: one(row("A", { valid_until: "2026-12-28" })),
    chosen: one(row("A", { chosen_at: "2026-12-29T01:00:00Z" }), row("B")),
    changed: one(row("A", { chosen_at: "2026-12-29T01:00:00Z", chosen_changed: true }), row("B")),
    bound: one(row("A", { stage: "bound" }), row("B", { chosen_at: "2026-12-29T01:00:00Z" })),
    issued: one(row("A", { stage: "issued" })),
  };
  for (const [want, set] of Object.entries(states)) assert.equal(set.state, want);
  const open = (s) => states[s].quotes.filter((q) => canChoose(states[s], q)).map((q) => q.company);
  assert.deepEqual(Object.keys(states).map(open), [["A"], [], ["B"], ["A", "B"], [], []]);
  assert.equal(one(row("A", { chosen_at: "2026-12-20T01:00:00Z", chosen_changed: true, valid_until: "2026-12-28" })).state, "past", "nothing left to choose again");
  assert.equal(one(row("A", { valid_until: "2026-12-29" })).state, "open", "good on its last day");
  assert.equal(states.bound.pick.company, "A", "the bound one, not the one chosen before");
  assert.deepEqual(toChoose(Object.values(states)).map((s) => s.state), ["open", "changed"]);
});

test("the lowest price is marked only when there is one", () => {
  assert.equal(lowestOf(one(row("A")).quotes), null);
  assert.equal(lowestOf(one(row("A"), row("B")).quotes), null);
  assert.equal(lowestOf(one(row("A"), row("B", { premium: 1 })).quotes).company, "B");
  const past = one(row("A"), row("B", { premium: 1, valid_until: "2026-12-01" }), row("C", { premium: 9000 })).quotes;
  assert.deepEqual([past.map((q) => q.company), lowestOf(past).company], [["A", "C", "B"], "A"], "one past its date is last, and not the lowest");
});

test("typed limits split into named amounts, and nothing is lost", () => {
  assert.deepEqual(parts("Dwelling: $1,850,000\nLiability: $500K", "Limits"), [["Dwelling", "$1,850,000"], ["Liability", "$500K"]]);
  assert.deepEqual(parts("$1,850,000 dwelling, $500,000 liability", "Limits"), [["dwelling", "$1,850,000"], ["liability", "$500,000"]]);
  assert.deepEqual(parts("$1.5M dwelling; loss of use included", "Limits"), [["dwelling", "$1.5M"], ["Limits", "loss of use included"]]);
  assert.deepEqual(parts("2% hurricane, $5,000 all other", "Deductible"), [["hurricane", "2%"], ["all other", "$5,000"]]);
  assert.deepEqual(parts("2% of dwelling", "Deductible"), [["Deductible", "2% of dwelling"]]);
  assert.deepEqual(parts("$5,000", "Deductible"), [["Deductible", "$5,000"]]);
  assert.deepEqual(parts("250/500/100", "Limits"), [["Limits", "250/500/100"]]);
  assert.deepEqual(parts("", "Limits"), []);
  assert.deepEqual(parts("Dwelling: $1,850,000, Liability: $500,000", "Limits"), [["Dwelling", "$1,850,000"], ["Liability", "$500,000"]]);
  assert.deepEqual(parts("Dwelling: $1,850,000, $500,000 liability", "Limits"), [["Dwelling", "$1,850,000"], ["liability", "$500,000"]]);
  assert.deepEqual(parts("$1,000,000 per occurrence / $2,000,000 aggregate", "Limits"), [["per occurrence", "$1,000,000"], ["aggregate", "$2,000,000"]]);
  assert.deepEqual(parts("2% hurricane / $5,000 all other", "Deductible"), [["hurricane", "2%"], ["all other", "$5,000"]]);
  assert.deepEqual(parts("Injury: $250,000 / $500,000", "Limits"), [["Injury", "$250,000 / $500,000"]]);
  for (const odd of ["$500,000 / $1,000,000 liability", "$1,850,000 dwelling and $500,000 liability", "Dwelling $1M, Liability $500K", "Dwelling: $1M Liability: $500K", "2% hurricane, $5,000", "$1M dwelling, loss of use included"]) {
    assert.deepEqual(parts(odd, "Limits"), [["Limits", odd]], odd);
  }
});

test("the comparison lines up what two quotes name the same way", () => {
  const { quotes } = one(
    row("A", { limits: "Dwelling: $1,850,000\nLiability: $500,000", deductible: "2% hurricane, $5,000 all other", leaves_out: "Flood" }),
    row("B", { premium: "5000", limits: "$1,900,000 dwelling", deductible: "$10,000" }));
  assert.deepEqual(compareRows(quotes), [
    { label: "Dwelling", values: ["$1,850,000", "$1,900,000"] },
    { label: "Liability", values: ["$500,000", null] },
    { label: "Hurricane deductible", values: ["2%", null] },
    { label: "All other deductible", values: ["$5,000", null] },
    { label: "Deductible", values: [null, "$10,000"] },
    { label: "What it leaves out", values: ["Flood", null] },
  ]);
  assert.deepEqual(compareRows(one(row("A")).quotes).map((r) => r.label), ["Limits", "Deductible", "What it leaves out"]);
  assert.deepEqual(compareRows(one(row("A", { limits: "Water: $5,000; water: $9,000" })).quotes)[0].values, ["$5,000, $9,000"], "said twice, both kept");
});

test("the home page's line", () => {
  assert.deepEqual(setNotice(one(row("A"))), { title: "A quote for Lake house", text: "Homeowners, $4,200 / yr." });
  assert.deepEqual(setNotice(one(row("A"), row("B", { premium: "9000" }))), { title: "2 quotes to compare for Lake house", text: "Homeowners, from $4,200 / yr." });
  assert.equal(setNotice(one(row("A", { valid_until: "2026-12-01" }), row("B", { premium: "9000" }))).text, "Homeowners, $9,000 / yr.", "one past its date is not offered");
  assert.match(setNotice(one(row("A", { chosen_at: "2026-12-29T01:00:00Z", chosen_changed: true }))).title, /A changed its quote/);
});
