import test from "node:test";
import assert from "node:assert/strict";
import { ASSET_META } from "./asset-meta.js";
import { analyzeAsset } from "./analysis.js";
import { validateRequest } from "./requests.js";
import { RISK_TYPES, TRAIT_ASKS, US_STATES, answerRows, answersOf, attrsWith, fieldsFor, mergeForm, openShopRequest, readField, shopRequest, traitsFor } from "./underwriting.js";

const home = (attrs = {}) => ({ id: "a", type: "home", name: "Lake house", value: 500000, held: [], policies: [], attrs });

test("every asset type has questions, and every question has words", () => {
  assert.deepEqual([...RISK_TYPES].sort(), Object.keys(ASSET_META).sort());
  for (const t of RISK_TYPES) {
    assert.equal(fieldsFor(t)[0].key, "state");
    for (const f of fieldsFor(t)) assert.ok(f.label && f.kind, `${t}.${f.key}`);
    for (const k of traitsFor(t)) assert.ok(TRAIT_ASKS[k], `${t}: ${k}`);
  }
  assert.equal(US_STATES.length, 51);
  assert.deepEqual(fieldsFor("constructor").map((f) => f.key), ["state"]);
});

test("answers survive the round trip, and nothing else on the asset is lost", () => {
  const asset = home({ mortgage: "x", uw: { note: "kept" } });
  const { ok, attrs } = attrsWith(asset, { values: { state: "CA", built: "1998", roof: "", area: "2,400", walls: "Wood frame", floodZone: "Yes" }, traits: ["coastal", "charter"] });
  assert.equal(ok, true);
  assert.deepEqual(attrs, { mortgage: "x", floodZone: true, uw: { note: "kept", state: "CA", built: 1998, area: 2400, walls: "Wood frame", traits: ["coastal"] } });
  assert.deepEqual(answersOf(home(attrs)), { values: { state: "CA", built: "1998", roof: "", area: "2400", walls: "Wood frame", floodZone: "Yes" }, traits: ["coastal"] });
});

test("clearing an answer removes it, and No is not the same as blank", () => {
  const cleared = attrsWith(home({ floodZone: true, uw: { state: "CA" } }), { values: {}, traits: [] }).attrs;
  assert.ok(!("floodZone" in cleared) && !("state" in cleared.uw));
  const no = attrsWith(home(), { values: { floodZone: "No" }, traits: [] }).attrs;
  assert.equal(no.floodZone, false);
  assert.equal(answersOf(home(no)).values.floodZone, "No");
});

test("a flood answer reaches the coverage analysis", () => {
  const flood = (attrs) => analyzeAsset(home(attrs), {}).recommended.find((c) => c.id === "flood");
  assert.equal(flood(attrsWith(home(), { values: { floodZone: "Yes" }, traits: [] }).attrs).status, "gap");
  // No settles it: flood is no longer suggested as unknown.
  const no = flood(attrsWith(home(), { values: { floodZone: "No" }, traits: [] }).attrs);
  assert.ok(flood({}) && !no, JSON.stringify(no));
});

test("saving keeps what someone else saved since the page opened", () => {
  const before = answersOf(home({ uw: { state: "CA", traits: ["coastal"] } }));
  const now = home({ mortgage: "new", uw: { state: "NV", built: 1990, traits: ["coastal", "vacant"] } });
  // The client only filled in the roof and unticked coastal.
  const form = mergeForm(now, before, { values: { ...before.values, roof: "2015" }, traits: [] });
  assert.deepEqual(attrsWith(now, form).attrs, { mortgage: "new", uw: { state: "NV", built: 1990, roof: 2015, traits: ["vacant"] } });
});

test("bad values are named and nothing is returned to save", () => {
  const r = attrsWith(home(), { values: { state: "ZZ", built: "98", area: "big", walls: "Straw" }, traits: [] });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors), ["state", "built", "area", "walls"]);
  assert.equal(r.attrs, undefined);
  const built = fieldsFor("home").find((f) => f.key === "built");
  assert.deepEqual([1599, 1600, 2027, 2028, 1998.5].map((y) => "value" in readField(built, y, 2026)), [false, true, true, false, false]);
  const area = fieldsFor("home").find((f) => f.key === "area");
  assert.ok(readField(area, "-1").error);
  assert.deepEqual(readField(area, "0"), { value: 0 });
});

test("the broker reads answers as questions and words", () => {
  const { attrs } = attrsWith({ type: "business", attrs: {} }, { values: { state: "TX", employees: "12", revenue: "$1,500,000" }, traits: ["cooking", "prior-losses"] });
  assert.deepEqual(answerRows({ type: "business", attrs }), [["State", "Texas"], ["Employees", "12"], ["Yearly revenue (US dollars)", "$1,500,000"],
    ["Also", "Commercial cooking on site, Claims in the last 5 years"]]);
  assert.deepEqual(answerRows(home()), []);
});

test("the shop request always passes the request rules", () => {
  for (const [name, note] of [["Lake house", ""], ["x".repeat(400), "y".repeat(9000)]]) {
    assert.equal(validateRequest(shopRequest({ name }, note)).ok, true);
  }
  const asked = shopRequest(home({ uw: { state: "CA", built: 1998, traits: ["wildfire"] } }), " Closing in May ");
  assert.equal(asked.message, "Please find the right insurer for this asset.\n\n- State: California\n- Year built: 1998\n- Also: In a wildfire area\n\nClosing in May");
  // Every answer and the longest note the form takes fit without a cut.
  for (const type of RISK_TYPES) {
    const values = Object.fromEntries(fieldsFor(type).map((f) => [f.key, f.kind === "state" ? "DC" : f.kind === "choice" ? f.options[0] : f.kind === "year" ? "1998" : String(f.max)]));
    const { attrs } = attrsWith({ type, attrs: {} }, { values, traits: traitsFor(type) });
    assert.ok(shopRequest({ type, name: "x", attrs }, "y".repeat(3000)).message.endsWith("y".repeat(3000)), type);
  }
});

test("only an open shop request about this asset counts as already asked", () => {
  const r = (over) => ({ id: "r", assetId: "a", status: "underwriting", subject: "Shop for cover: Lake house", ...over });
  assert.equal(openShopRequest(home(), [r()]).id, "r");
  for (const over of [{ status: "approved" }, { status: "declined" }, { assetId: "b" }, { subject: "Add flood" }]) assert.equal(openShopRequest(home(), [r(over)]), null);
});
