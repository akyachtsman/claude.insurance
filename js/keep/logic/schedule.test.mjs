import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleGroups, scheduleCsv, limitLines } from "./schedule.js";

const row = (eid, line, over = {}) => ({ entity: { id: eid, name: `Entity ${eid}` }, asset: { name: "Home" }, policy: { line, status: "active", renewalInDays: 90, carrier: "Acme", number: "1", premiumAmount: 100, premiumPeriod: "yr", coverages: [{ label: "Dwelling", limit: "$500,000" }, { label: "No limit on file" }], ...over } });
const rows = [row("a", "Flood"), row("b", "Auto"), row("a", "Home", { premiumAmount: null }), row("a", "Boat", { status: "cancelled" })];
const text = () => ({ status: "Active", from: "Jan 1, 2026", to: "Jan 1, 2027" });

test("policies group under their entity, or show one entity alone", () => {
  assert.deepEqual(scheduleGroups(rows).map((g) => [g.entity.id, g.rows.length, g.premium]), [["a", 3, 100], ["b", 1, 100]], "a cancelled policy is listed but not added up");
  assert.deepEqual(scheduleGroups(rows, "b").map((g) => g.entity.id), ["b"]);
});

test("a coverage with no limit on file is left out", () => {
  assert.deepEqual(limitLines(rows[0].policy), [{ label: "Dwelling", limit: "$500,000" }]);
  assert.deepEqual(limitLines({}), []);
});

test("the spreadsheet quotes commas, and leaves premiums out when asked", () => {
  const csv = scheduleCsv(scheduleGroups(rows, "b"), { premiums: true, text });
  assert.equal(csv, '\uFEFFEntity,Insured item,Coverage,Carrier,Policy number,Status,From,To,Limits,Annual premium ($)\r\n'
    + 'Entity b,Home,Auto,Acme,1,Active,"Jan 1, 2026","Jan 1, 2027","Dwelling $500,000",100\r\n');
  assert.doesNotMatch(scheduleCsv(scheduleGroups(rows), { premiums: false, text }), /premium/i);
});

test("a name that looks like a formula opens as text", () => {
  const csv = scheduleCsv(scheduleGroups([row("a", '=HYPERLINK("x")')]), { premiums: false, text });
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  for (const name of [" =1+1", "\n=1+1", "\u00a0@x", "＝1+1"]) assert.ok(scheduleCsv(scheduleGroups([row("a", name)]), { premiums: false, text }).includes(`'${name}`), JSON.stringify(name));
});
