import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { cardsOf, cardChanges } from "./saved-cards.js";

const doc = (id, kind = "id_cards") => ({ id, kind, name: `Card ${id}`, type: "image/png", path: `p/${id}.png` });
const entities = [{ assets: [
  { name: "Model Y", policies: [{ line: "Auto", carrier: "Acme", status: "active", effectiveDate: "2026-03-01", renewalDate: "2027-03-01", documents: [doc("a"), doc("b", "policy")] }] },
  { name: "Boat", policies: [{ line: "Watercraft", documents: [doc("c")] }, { line: "Umbrella", documents: [] }, { line: "Auto", status: "cancelled", renewalDate: "2027-03-01", documents: [doc("d")] }] },
] }];

test("cardsOf: only ID cards of policies not ended, each with its policy and asset", () => {
  assert.deepEqual(cardsOf(entities), [
    { id: "a", path: "p/a.png", name: "Card a", type: "image/png", line: "Auto", carrier: "Acme", asset: "Model Y", state: "", starts: "2026-03-01", ends: "2027-03-01" },
    { id: "c", path: "p/c.png", name: "Card c", type: "image/png", line: "Watercraft", carrier: "", asset: "Boat", state: "Status not on file", starts: null, ends: null },
  ]);
});

test("cardsOf: a renewal's card is kept before it starts, a past term's is not", () => {
  const term = (id, over) => ({ id, line: "Auto", status: "active", documents: [doc(id)], ...over });
  const now = term("now"), next = term("next", { effectiveInDays: 20 }), later = term("later", { effectiveInDays: 385 }), before = term("before");
  Object.assign(now, { next, later: [later], past: [before] });
  for (const t of [now, next, later, before]) t.current = now;
  assert.deepEqual(cardsOf([{ assets: [{ name: "Model Y", policies: [now] }] }]).map((c) => c.id), ["now", "next", "later"]);
});

test("cardChanges: a replaced card is fetched, the old one dropped, a kept one relabelled with its file", () => {
  const changes = cardChanges(cardsOf(entities), [{ id: "a", name: "Old name", data: "file" }, { id: "x", data: "gone" }]);
  assert.deepEqual(changes.fetch.map((c) => c.id), ["c"]);
  assert.deepEqual(changes.drop, ["x"]);
  assert.deepEqual(changes.relabel.map((c) => [c.id, c.name, c.data]), [["a", "Card a", "file"]]);
});

// The offline page works only if sw.js keeps every file it asks for.
test("sw.js keeps id-cards.html and everything it loads", () => {
  const root = new URL("../../../", import.meta.url), read = (f) => readFileSync(new URL(f, root), "utf8");
  const kept = JSON.parse(read("sw.js").match(/const FILES = (\[[^\]]*\])/)[1]);
  for (const f of kept) assert.ok(existsSync(new URL(f.split("?")[0], root)), `${f} is missing`);
  const html = read("id-cards.html"), page = read("js/cards-page.js");
  const loads = [...html.matchAll(/<(?:link|script)[^>]*(?:href|src)="([^"]+)"/g)].map((m) => m[1]).filter((f) => !f.startsWith("icons/"));
  const imports = [...page.matchAll(/from "\.\/([^"]+)"/g)].map((m) => `js/${m[1]}`);
  assert.ok(loads.length >= 2 && imports.length >= 1);
  for (const f of [...loads, ...imports]) assert.ok(kept.includes(f), `${f} is not kept by sw.js`);
  assert.doesNotMatch(read("js/keep/card-store.js"), /^import /m);
});
