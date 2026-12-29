// decisions.test.mjs — how a coverage finding is settled. Run: node --test js/keep/logic/decisions.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { decisionOn, decisionRow, findingKey } from "./decisions.js";

const DAY = 86400000;
const now = Date.UTC(2026, 11, 25);
const house = { id: "h1", name: "House" }, cabin = { id: "h2", name: "Cabin" };
const entity = { owner: "c1", assets: [house, cabin] };
const item = { entity, asset: house };
const flood = { id: "flood", group: "missing", title: "Flood insurance" };
const row = (over = {}) => ({ assetId: "h1", finding: "missing/flood", decision: "declined", reason: "", at: now - DAY, ...over });

test("the latest decision stands, and raising it again clears it", () => {
  assert.equal(decisionOn(item, flood, [], now), null);
  assert.equal(decisionOn(item, flood, [row()], now).decision, "declined");
  const again = [row({ at: now - 3 * DAY }), row({ decision: "reopened", at: now - 2 * DAY })];
  assert.equal(decisionOn(item, flood, again, now), null);
  assert.equal(decisionOn(item, flood, [...again, row({ decision: "dismissed" })], now).decision, "dismissed", "in any order");
});

test("a decision lasts a year", () => {
  assert.ok(decisionOn(item, flood, [row({ at: now - 364 * DAY })], now));
  assert.equal(decisionOn(item, flood, [row({ at: now - 365 * DAY })], now), null);
});

test("it settles that finding on that asset only", () => {
  assert.equal(decisionOn({ entity, asset: cabin }, flood, [row()], now), null, "another asset");
  assert.equal(decisionOn(item, { ...flood, id: "dwelling" }, [row()], now), null, "another cover");
  assert.equal(decisionOn(item, flood, [row({ finding: "consider/flood" })], now), null, "turned down while it was optional, and needed now");
});

test("a cover that follows the household is settled for all of its assets", () => {
  const umbrella = { id: "umbrella", group: "consider", title: "Umbrella" };
  assert.ok(decisionOn({ entity, asset: cabin }, umbrella, [row({ finding: findingKey(umbrella) })], now));
});

test("the row names the client, the asset and the finding, within the table's limits", () => {
  assert.deepEqual(decisionRow(item, flood, "dismissed", "  Sold in May. "), {
    owner: "c1", asset_id: "h1", asset_name: "House", finding: "missing/flood", title: "Flood insurance", decision: "dismissed", reason: "Sold in May.",
  });
  assert.equal(decisionRow(item, flood, "declined").reason, null);
  assert.equal(decisionRow({ entity, asset: { id: "x", name: "n".repeat(300) } }, flood, "dismissed", "r".repeat(2000)).asset_name.length, 200);
});

test("a long name, title or reason is cut to what the database holds", () => {
  const long = "x".repeat(3000);
  const row = decisionRow({ entity: { owner: "c1" }, asset: { id: "a", name: long } }, { group: "missing", id: long, title: long }, "dismissed", ` ${long} `);
  assert.deepEqual([row.asset_name, row.finding, row.title, row.reason].map((v) => v.length), [200, 200, 200, 1000]);
});
