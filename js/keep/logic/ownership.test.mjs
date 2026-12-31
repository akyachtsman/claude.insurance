// node --test js/keep/logic/ownership.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePct, totalStake, validateOwnership, stakeLabel, OWNERSHIP_ROLES, ownedBelow, ownershipChanges } from "./ownership.js";

test("parsePct: numbers, percents, blanks, junk", () => {
  assert.equal(parsePct("60"), 60);
  assert.equal(parsePct("60%"), 60);
  assert.equal(parsePct(" 40 "), 40);
  assert.equal(parsePct(""), null);
  assert.equal(parsePct("   "), null);
  assert.equal(parsePct(null), null);
  assert.ok(Number.isNaN(parsePct("abc")));
});

test("totalStake: sums valid, ignores blanks", () => {
  assert.equal(totalStake([{ pct: "50" }, { pct: "40" }, { pct: "" }]), 90);
  assert.equal(totalStake([{ pct: "60%" }, { pct: null }]), 60);
});

test("validateOwnership: empty is allowed", () => {
  assert.deepEqual(validateOwnership([]), { ok: true });
});

test("validateOwnership: each row needs an owner", () => {
  const r = validateOwnership([{ ownerId: "", role: "Owner", pct: "50" }]);
  assert.equal(r.ok, false);
  assert.match(r.error, /owner/i);
});

test("validateOwnership: rejects out-of-range stakes", () => {
  assert.equal(validateOwnership([{ ownerId: "a", pct: "0" }]).ok, false);
  assert.equal(validateOwnership([{ ownerId: "a", pct: "150" }]).ok, false);
  assert.equal(validateOwnership([{ ownerId: "a", pct: "abc" }]).ok, false);
});

test("validateOwnership: rejects totals over 100", () => {
  const r = validateOwnership([{ ownerId: "a", pct: "60" }, { ownerId: "b", pct: "60" }]);
  assert.equal(r.ok, false);
  assert.match(r.error, /exceed 100/);
});

test("validateOwnership: accepts a valid split and partial ownership", () => {
  assert.deepEqual(validateOwnership([{ ownerId: "a", pct: "60" }, { ownerId: "b", pct: "40" }]), { ok: true });
  assert.deepEqual(validateOwnership([{ ownerId: "a", pct: "30" }]), { ok: true });
});

test("validateOwnership: allows a row with no stake (e.g. trustee)", () => {
  assert.deepEqual(validateOwnership([{ ownerId: "a", role: "Trustee", pct: "" }]), { ok: true });
});

test("stakeLabel: formats or nulls", () => {
  assert.equal(stakeLabel("60"), "60%");
  assert.equal(stakeLabel(""), null);
  assert.equal(stakeLabel("abc"), null);
});

test("roles list is non-empty and includes Owner", () => {
  assert.ok(OWNERSHIP_ROLES.includes("Owner"));
});

// ── Regression: duplicate owner rows (audit 2026-10-05) ────────────────────
// Only the 100% total was checked, so two rows naming one owner validated and
// both inserted — entity_relationships has no unique (from,to) constraint.
test("validateOwnership rejects the same owner listed twice", () => {
  const r = validateOwnership([{ ownerId: "X", pct: "50" }, { ownerId: "X", pct: "50" }]);
  assert.equal(r.ok, false);
  assert.match(r.error, /already listed/);
});

test("validateOwnership still accepts distinct owners totalling 100", () => {
  assert.deepEqual(validateOwnership([{ ownerId: "X", pct: "50" }, { ownerId: "Y", pct: "50" }]), { ok: true });
});

test("nobody below an entity can be offered as its owner, through any chain", () => {
  const rel = [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "b" }, { from: "x", to: "a" }];
  assert.deepEqual([...ownedBelow(rel, "a")].sort(), ["b", "c"]);
  assert.deepEqual([...ownedBelow(rel, "zzz")], []);
});

test("an edit stores only what changed", () => {
  const before = [{ id: "1", from: "me", role: "Owner", stake: "60%" }, { id: "2", from: "sam", role: "Member", stake: "40%" }, { id: "3", from: "t", role: "Trustee", stake: null }];
  const same = [{ id: "1", ownerId: "me", role: "Owner", pct: "60" }, { id: "2", ownerId: "sam", role: "Member", pct: "40" }, { id: "3", ownerId: "t", role: "Trustee", pct: "" }];
  assert.deepEqual(ownershipChanges(before, same), { add: [], update: [], remove: [] });
  const edited = [{ ...same[0], pct: "50" }, { id: "", ownerId: "new", role: "Member", pct: "50" }, same[2]];
  assert.deepEqual(ownershipChanges(before, edited), {
    add: [{ from: "new", role: "Member", stake: "50%" }],
    update: [{ id: "1", from: "me", role: "Owner", stake: "50%", was: { from_entity: "me", role: "Owner", stake: "60%" } }],
    remove: ["2"],
  });
});

test("stakes that add up to 100% are accepted whatever the arithmetic leaves over", () => {
  const rows = (...pcts) => pcts.map((pct, i) => ({ ownerId: `o${i}`, pct: String(pct) }));
  assert.equal(validateOwnership(rows(1.37, 67.01, 31.62)).ok, true);
  assert.equal(totalStake(rows(1.37, 67.01, 31.62)), 100, "the total shown while typing");
  assert.equal(validateOwnership(rows(50, 50.01)).ok, false);
});
