import test from "node:test";
import assert from "node:assert/strict";
import { TERRITORY, deskState, inPanel, outside, panelName, panelOf, setDeskState, withState } from "./territory.js";

const store = (start = {}) => { const m = new Map(Object.entries(start)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const broken = { getItem() { throw new Error("off"); }, setItem() { throw new Error("off"); } };

test("a state belongs to its own panel, and one outside the territory to none", () => {
  assert.deepEqual(TERRITORY.map((t) => t.code), ["CA", "FL"]);
  assert.equal(panelOf("FL"), "FL");
  assert.equal(panelOf(" ca "), "CA");
  for (const v of ["NV", "", null, undefined, "constructor"]) assert.equal(panelOf(v), null);
  assert.equal(panelName("FL"), "Florida");
  assert.equal(panelName("NV"), "");
});

test("the address names the panel, then the last one used, then the first", () => {
  const s = store();
  assert.equal(deskState("#/desk/underwriters", s), "CA");
  setDeskState("FL", s);
  assert.equal(deskState("#/desk/underwriters", s), "FL");
  assert.equal(deskState("#/desk/underwriters?state=CA", s), "CA");
  assert.equal(deskState("#/desk/underwriters?state=NV", s), "FL", "a state with no panel is ignored");
  setDeskState("NV", s);
  assert.equal(deskState("", s), "FL", "only a panel is remembered");
  assert.equal(deskState("", store({ "desk.state": "junk" })), "CA");
});

test("with storage off the desk still opens", () => {
  assert.equal(deskState("", broken), "CA");
  assert.equal(deskState("#/x?state=FL", broken), "FL");
  assert.doesNotThrow(() => setDeskState("FL", broken));
  assert.equal(deskState("", null), "CA");
});

test("naming the panel in an address keeps the rest of it", () => {
  assert.equal(withState("#/desk/finder", "FL"), "#/desk/finder?state=FL");
  assert.equal(withState("#/desk/x?tab=a&state=CA", "FL"), "#/desk/x?tab=a&state=FL");
});

test("a company in both states is in both panels, and one in neither is not lost", () => {
  const row = (name, states) => ({ company: { name, states } });
  const rows = [row("both", ["CA", "FL", "NV"]), row("ca", ["CA"]), row("fl", ["FL"]), row("nv", ["NV"]), row("unknown", undefined)];
  const names = (list) => list.map((r) => r.company.name);
  assert.deepEqual(names(inPanel(rows, "CA")), ["both", "ca"]);
  assert.deepEqual(names(inPanel(rows, "FL")), ["both", "fl"]);
  assert.deepEqual(names(outside(rows)), ["nv", "unknown"]);
});
