// node --test js/keep/logic/on-file.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { holds, leftToChange, sameValue } from "./on-file.js";

test("sameValue: amounts as text, nothing as null or empty, keys in any order", () => {
  assert.ok(sameValue("4200.00", 4200));
  assert.ok(!sameValue(null, 0));
  assert.ok(!sameValue("", 0));
  assert.ok(sameValue(null, ""));
  assert.ok(sameValue({ b: { y: 1, x: 2 }, a: 1 }, { a: 1, b: { x: 2, y: 1 } }));
  assert.ok(!sameValue(["CA", "FL"], ["CA"]));
  assert.ok(!sameValue(true, false));
});

test("holds: every value sent, whatever else the row has; no row holds nothing", () => {
  const row = { id: 1, name: "Ana", title: null };
  assert.ok(holds(row, { name: "Ana", title: "" }));
  assert.ok(!holds(row, { name: "Ana", title: "Senior" }));
  assert.ok(!holds(null, {}));
});

test("leftToChange: nothing when the earlier press saved it all", () => {
  const changes = { premium_amount: { was: 2400, now: 2600 }, premium_period: { was: "yr", now: "yr" } };
  assert.deepEqual(leftToChange({ premium_amount: "2600", premium_period: "yr" }, changes, [changes]), {});
});

test("leftToChange: all of it when the earlier press never arrived", () => {
  const changes = { carrier: { was: "Alder", now: "Birch" } };
  assert.deepEqual(leftToChange({ carrier: "Alder" }, changes, [changes]), changes);
});

test("leftToChange: what was typed since goes over what the earlier press saved", () => {
  const first = { carrier: { was: "Alder", now: "Birch" } };
  assert.deepEqual(leftToChange({ carrier: "Birch" }, { carrier: { was: "Alder", now: "Cedar" } }, [first]), { carrier: { was: "Birch", now: "Cedar" } });
});

test("leftToChange: a field put back since is put back on file too", () => {
  const first = { carrier: { was: "Alder", now: "Birch" }, form: { was: null, now: "HO-3" } };
  assert.deepEqual(leftToChange({ carrier: "Birch", form: "HO-3" }, { form: { was: null, now: "HO-3" } }, [first]), { carrier: { was: "Birch", now: "Alder" } });
});

test("leftToChange: null when somebody else's value stands there", () => {
  const changes = { carrier: { was: "Alder", now: "Birch" } };
  assert.equal(leftToChange({ carrier: "Cedar" }, changes, [changes]), null);
  assert.equal(leftToChange({ carrier: "Cedar" }, changes, []), null);
});
