import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { listOf } from "../../keep/logic/coverage-details.js";
import { entryBands, mayMarkRest, termsFrom, typedValue } from "./cover-entry.js";

const json = (name) => JSON.parse(readFileSync(new URL(`../../../content/${name}.json`, import.meta.url), "utf8"));
const DEFS = json("coverage-parameters");
const live = (line, over = {}) => ({ id: line, line, carrier: "Acme", status: "active", renewalInDays: 200, effectiveInDays: -100, coverages: [], endorsements: [], deductibles: [], terms: {}, ...over });
const form = (type, policy, choices, asset = {}, state = "FL") => {
  const bands = entryBands({ type, meta: "", policies: [policy], ...asset }, policy, { defs: DEFS[listOf(type)], panel: json(`coverage-panels/${type}-${state.toLowerCase()}`), choices });
  const rows = bands.flatMap((b) => b.rows);
  return { bands, rows, row: (key) => rows.find((r) => r.def.key === key) };
};

test("amounts are written out, and anything else stays as typed", () => {
  for (const [raw, want] of [
    ["300k", "$300,000"], ["$1.5m", "$1,500,000"], ["300000", "$300,000"], ["$1,000", "$1,000"], ["100/300", "$100,000 / $300,000"], ["100/300/50", "$100,000 / $300,000 / $50,000"],
    ["$250,000 / $500,000", "$250,000 / $500,000"], ["2%", "2%"], ["30 days", "30 days"], ["$40 a day / 30 days", "$40 a day / 30 days"], [" Replacement   cost ", "Replacement cost"], ["", ""], [null, ""],
  ]) assert.equal(typedValue(raw), want, String(raw));
});

test("the form starts from what is recorded, else from the policy's text", () => {
  const { row } = form("home", live("Homeowners (HO-3)", {
    coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "Sinkhole", limit: "Not covered" }], deductibles: [["All perils", "$2,500"]],
    terms: { "home.dwelling": { has: true, value: "$700,000" }, "home.flood": { has: false, value: "" } },
  }), { "home.mold": false });
  assert.deepEqual([row("home.dwelling").answer, row("home.dwelling").value, row("home.dwelling").from], ["yes", "$700,000", ""]);
  assert.equal(row("home.flood").answer, "no");
  assert.deepEqual([row("home.sinkhole").answer, row("home.sinkhole").from], ["no", "Sinkhole: Not covered"]);
  assert.deepEqual([row("home.deductible").answer, row("home.deductible").value], ["yes", "$2,500"]);
  assert.deepEqual([row("home.water_backup").answer, row("home.water_backup").from], ["", ""]);
  assert.deepEqual([row("home.mold").shown, row("home.cyber").shown, row("home.dwelling").shown], [false, false, true]);
});

test("what a cover pays is never filled in as its deductible", () => {
  const { row } = form("auto", live("Personal auto", { coverages: [{ label: "Collision", limit: "$40,000" }, { label: "Comprehensive", limit: "$40,000" }], deductibles: [["Comprehensive", "$250"]] }));
  assert.deepEqual([row("auto.collision").answer, row("auto.collision").value], ["yes", ""]);
  assert.deepEqual([row("auto.comprehensive").answer, row("auto.comprehensive").value], ["yes", "$250"]);
});

test("a separate policy asks only about its own cover", () => {
  assert.deepEqual(form("home", live("Flood (NFIP)")).rows.map((r) => r.def.key), ["home.flood"]);
  assert.ok(form("home", live("Homeowners")).rows.length > 35);
  // A row recorded before is always there to be changed.
  assert.ok(form("home", live("Flood (NFIP)", { terms: { "home.mold": { has: true, value: "" } } })).row("home.mold"));
});

test("what is saved: one entry for each answer, and the rest as they were", () => {
  const before = { "auto.bi": { has: true, value: "$50,000 / $100,000" }, "auto.glass": { has: true, value: "" }, "auto.mexico": { has: false, value: "" } };
  const res = termsFrom(DEFS.auto, { "auto.bi": { answer: "yes", value: "100/300" }, "auto.glass": { answer: "", value: "" }, "auto.rental": { answer: "no", value: "left over" }, "auto.roadside": { answer: "yes", value: "" } }, before);
  assert.deepEqual(res, { ok: true, errors: {}, terms: {
    "auto.mexico": { has: false, value: "" }, "auto.bi": { has: true, value: "$100,000 / $300,000" }, "auto.rental": { has: false, value: "" }, "auto.roadside": { has: true, value: "" },
  } });
  assert.ok(before["auto.glass"], "the policy's own record was changed");
});

test("a value the client should not see, or that says nothing, is refused", () => {
  const wrong = (key, value) => termsFrom([...DEFS.auto, ...DEFS.home], { [key]: { answer: "yes", value } }).errors[key];
  assert.match(wrong("auto.lender", "Harbor Bank, loan 99887766"), /account, loan/);
  assert.match(wrong("auto.medpay", "$0"), /Not on the policy/);
  assert.match(wrong("home.deductible", ""), /Type the deductible/);
  assert.match(wrong("home.mold", "x".repeat(121)), /120/);
  assert.equal(wrong("auto.collision", "$0"), undefined);
  assert.equal(wrong("auto.pd", "1000000"), undefined);
});

test("marking the rest leaves out facts and rows that apply to some assets", () => {
  const left = [...DEFS.auto, ...DEFS.home].filter((d) => !mayMarkRest(d)).map((d) => d.key);
  for (const key of ["auto.excluded_driver", "auto.gap", "home.deductible", "home.fair_plan", "home.mortgagee"]) assert.ok(left.includes(key), key);
  for (const key of ["auto.bi", "home.flood", "home.water_backup"]) assert.ok(!left.includes(key), key);
});

test("a business policy is asked about its own part of the list", () => {
  const cafe = { name: "312 Harbor Dr (leased)", facts: ["Food service"], attrs: { employees: 6 } };
  const keys = (line, over) => form("commercial-space", live(line, over), {}, cafe).rows.map((r) => r.def.key.replace("business.", ""));
  const bop = form("commercial-space", live("Business owner's policy (BOP)", { coverages: [{ label: "General liability", limit: "$1M / $2M" }], deductibles: [["Property", "$2,500"]] }), { "property.contents": false }, cafe);
  assert.equal(bop.row("business.liability").value, "$1,000,000 / $2,000,000");
  assert.equal(bop.row("business.deductible").value, "$2,500");
  assert.deepEqual(["contents", "liability"].map((k) => bop.row(`business.${k}`).shown), [false, true]);
  // The space is leased, and a package policy is not a workers' compensation or umbrella policy.
  for (const k of ["building", "rental_income", "workers_comp", "umbrella", "umbrella_retention"]) assert.equal(bop.row(`business.${k}`), undefined, k);
  assert.deepEqual(keys("Workers' compensation"), ["workers_comp", "employers_liability", "wc_states", "wc_officers"]);
  const gl = keys("General liability"), property = keys("Commercial property");
  assert.deepEqual([gl.includes("contents"), gl.includes("products"), property.includes("contents"), property.includes("products")], [false, true, true, false]);
  assert.ok(keys("General liability", { endorsements: ["Spoilage $5,000"] }).includes("spoilage"), "what the policy's text names is asked too");
});

test("the form for valuables starts from the items the policy names", () => {
  const floater = form("valuables", live("Scheduled personal property", { coverages: [{ label: "Diamond ring", limit: "$22,000" }, { label: "Watch", limit: "$15,000" }] }));
  assert.deepEqual([floater.row("valuables.scheduled").answer, floater.row("valuables.scheduled").value], ["yes", "$37,000"]);
  const partly = form("valuables", live("Scheduled personal property", { coverages: [{ label: "Diamond ring", limit: "$22,000" }, { label: "Watch", limit: "To be confirmed" }] })).row("valuables.scheduled");
  assert.deepEqual([partly.answer, partly.value], ["yes", ""], "a part of the total is not suggested as the total");
  const cargo = form("commercial-auto", live("Motor truck cargo", { coverages: [{ label: "Cargo", limit: "$100,000" }] }));
  assert.deepEqual(cargo.rows.map((r) => [r.def.key, r.value]), [["fleet.cargo", "$100,000"]]);
});

test("a date, a symbol or a percentage is never read as money", () => {
  const pro = live("Professional liability", { coverages: [{ label: "Retroactive date", limit: "01/01/2020" }] });
  assert.equal(form("business", pro).row("business.professional_retro").value, "01/01/2020");
  const def = DEFS.business.find((d) => d.key === "business.professional_retro");
  assert.equal(termsFrom([def], { [def.key]: { answer: "yes", value: "1/1/20" } }).terms[def.key].value, "1/1/20");
  const auto = live("Commercial auto", { coverages: [{ label: "Covered auto symbols", limit: "7" }, { label: "Radius", limit: "50" }, { label: "Liability", limit: "1000000" }] });
  const layup = form("watercraft", live("Watercraft", { coverages: [{ label: "Lay-up period", limit: "None" }] })).row("boat.layup");
  assert.deepEqual([layup.answer, layup.value], ["yes", "None"]);
  assert.deepEqual(["which", "radius", "liability"].map((k) => form("commercial-auto", auto).row(`fleet.${k}`).value), ["7", "50", "$1,000,000"]);
  assert.deepEqual(["3/15/2024", "10/20/10"].map((v) => typedValue(v)), ["3/15/2024", "$10,000 / $20,000 / $10,000"]);
});

test("a separate policy stays separate where the state's list has no row for it", () => {
  assert.deepEqual(form("home", live("Windstorm"), {}, {}, "CA").rows, []);
  assert.deepEqual(form("business", live("Earthquake"), {}, {}, "FL").rows, []);
});
