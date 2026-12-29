import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMoney, assetPatch, entityPatch, assetDeletion, entityDeletion } from "./record-edit.js";

test("money reads what people type, and blank means none", () => {
  assert.deepEqual(parseMoney("$1,250,000"), { ok: true, value: 1250000 });
  assert.deepEqual(parseMoney(""), { ok: true, value: null });
  assert.deepEqual(parseMoney("0"), { ok: true, value: 0 });
  assert.equal(parseMoney("-5").ok, false);
  assert.equal(parseMoney("lots").ok, false);
});

test("an asset needs a name and an entity", () => {
  assert.equal(assetPatch({ name: " ", value: "", entityId: "e" }).field, "name");
  assert.equal(assetPatch({ name: "Boat", value: "x", entityId: "e" }).field, "value");
  assert.equal(assetPatch({ name: "Boat", value: "", entityId: "" }).field, "entity");
  assert.deepEqual(assetPatch({ name: " Boat ", value: "9,000", entityId: "e" }).patch, { name: "Boat", value: 9000, entity_id: "e" });
});

test("your own entity keeps its kind; a new type moves the kind with it", () => {
  assert.deepEqual(entityPatch({ kind: "personal" }, { name: "Pat", typeLabel: "LLC" }).patch, { name: "Pat" });
  assert.deepEqual(entityPatch({ kind: "business", subtype: "LLC" }, { name: "A", typeLabel: "Revocable Trust", industry: "Media" }).patch,
    { name: "A", kind: "trust", subtype: "Revocable Trust", industry: null });
  assert.deepEqual(entityPatch({ kind: "trust", subtype: "Old kind of trust" }, { name: "A", typeLabel: "Old kind of trust" }).patch.kind, "trust");
  assert.deepEqual(entityPatch({ kind: "trust", subtype: "" }, { name: "B", typeLabel: "" }).patch, { name: "B", kind: "trust", subtype: null, industry: null });
});

test("an entity with owners can't become a person", () => {
  const spouse = { name: "A", typeLabel: "Spouse" };
  assert.equal(entityPatch({ kind: "business", subtype: "LLC", owned: true }, spouse).field, "type");
  assert.equal(entityPatch({ kind: "business", subtype: "LLC", owned: false }, spouse).patch.kind, "person");
  assert.equal(entityPatch({ kind: "business", subtype: "LLC", owned: true }, { name: "A", typeLabel: "Revocable Trust" }).ok, true);
});

test("a record with policies under it cannot be deleted by the client", () => {
  const policy = { id: "p" };
  assert.equal(assetDeletion({ name: "Home", policies: [policy] }).ok, false);
  assert.equal(assetDeletion({ name: "Home", policies: [] }).ok, true);
  assert.equal(entityDeletion({ kind: "business", name: "A", assets: [{ policies: [policy, policy] }] }).ok, false);
  assert.equal(entityDeletion({ kind: "personal", name: "Me", assets: [] }).ok, false);
  assert.match(entityDeletion({ kind: "trust", name: "T", assets: [{}, {}] }).also, /2 assets/);
});

test("a refused edit is never also a saved one, and says which field", () => {
  const asset = (over) => assetPatch({ name: "Home", value: "", entityId: "e1", ...over });
  for (const [over, field] of [[{ name: " " }, "name"], [{ value: "lots" }, "value"], [{ value: "-1" }, "value"], [{ entityId: "" }, "entity"]]) {
    const r = asset(over);
    assert.deepEqual([r.ok, r.field, r.patch], [false, field, undefined]);
  }
  const mine = { kind: "personal", name: "Me" };
  assert.deepEqual([entityPatch(mine, { name: "" }).ok, entityPatch(mine, { name: "" }).field], [false, "name"]);
  assert.deepEqual(entityPatch(mine, { name: " Ana " }), { ok: true, patch: { name: "Ana" } });
  const owned = entityPatch({ kind: "business", subtype: "LLC", owned: true }, { name: "X", typeLabel: "Spouse" });
  assert.deepEqual([owned.ok, owned.field], [false, "type"]);
});

test("a record with policies says how many it would take with it", () => {
  const asset = (n) => ({ name: "Van", policies: Array(n).fill({}) });
  assert.equal(assetDeletion(asset(1)).why, "Van has 1 policy on file, and deleting it would delete that record too. Ask your broker to remove the policy first.");
  assert.equal(assetDeletion(asset(2)).why, "Van has 2 policies on file, and deleting it would delete those records too. Ask your broker to remove the policies first.");
  assert.deepEqual(assetDeletion({ name: "Van" }), { ok: true });
  const entity = (...assets) => ({ kind: "business", name: "Cafe", assets });
  assert.match(entityDeletion(entity(asset(1), asset(0))).why, /1 policy on file, and deleting it would delete that record too\. .* remove the policy first/);
  assert.match(entityDeletion(entity(asset(1), asset(2))).why, /3 policies on file, and deleting it would delete those records too\. .* remove the policies first/);
  assert.deepEqual(entityDeletion(entity()), { ok: true, also: "Its ownership links go with it. " });
  assert.equal(entityDeletion(entity(asset(0))).also, "Its 1 asset and its ownership links go with it. ");
  assert.equal(entityDeletion(entity(asset(0), asset(0))).also, "Its 2 assets and its ownership links go with it. ");
});
