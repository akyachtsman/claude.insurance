import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changes, panelCount, withChoice } from "./client-list.js";

const panelOf = (name) => JSON.parse(readFileSync(new URL(`../../../content/coverage-panels/${name}.json`, import.meta.url), "utf8"));
const FL = panelOf("auto-fl"), CA = panelOf("auto-ca");

test("only what differs from the starting list is kept", () => {
  let c = withChoice({}, "common", "auto.glass", false);
  assert.deepEqual(c, { "auto.glass": false });
  c = withChoice(c, "specialized", "auto.storage", true);
  assert.deepEqual(c, { "auto.glass": false, "auto.storage": true });
  assert.deepEqual(withChoice(withChoice(c, "common", "auto.glass", true), "specialized", "auto.storage", false), {});
});

test("the count follows the ticks", () => {
  assert.deepEqual(panelCount(FL, {}), { shown: 20, total: 30 });
  assert.deepEqual(panelCount(CA, {}), { shown: 20, total: 31 });
  assert.deepEqual(panelCount(FL, { "auto.glass": false, "auto.storage": true, "auto.pd": false }), { shown: 19, total: 30 });
});

test("a save names what clients lose and gain, and why to think twice", () => {
  const { hides, shows } = changes([FL], { "auto.glass": false }, { "auto.pd": false, "auto.storage": true });
  assert.deepEqual(hides, [{ key: "auto.pd", asset: "auto", ask: "The law requires this cover." }]);
  assert.deepEqual(shows.map((s) => s.key), ["auto.glass", "auto.storage"]);
  assert.deepEqual(changes([FL], {}, { "auto.mexico": true }), { hides: [], shows: [] }, "a row this state does not list");
});

test("a business and commercial property are ticked apart, though they share rows", () => {
  const panels = [panelOf("business-fl"), panelOf("commercial-space-fl")];
  const { hides } = changes(panels, {}, { "property.contents": false });
  assert.deepEqual(hides.map((h) => [h.key, h.asset]), [["business.contents", "commercial-space"]]);
  assert.equal(panelCount(panels[0], { "property.contents": false }).shown, panelCount(panels[0], {}).shown);
});
