import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { KINDS, LIMITS, byRoom, askSubject, askWords, contentsCover, filesKept, findItems, fitWithin, inventoryCsv, inventoryNotices, inventoryTotals, itemRow, itemTotal, sameRoom, withStored } from "./inventory.js";

const item = (over = {}) => ({ id: "i", name: "Sofa", room: "Living room", kind: "furniture", quantity: 1, valueEach: 1000, year: null, notes: "", apart: false, files: [], ...over });
const DEFS = JSON.parse(readFileSync(new URL("../../../content/coverage-parameters.json", import.meta.url))).home;
const policy = (over = {}) => ({ id: "p", line: "Homeowners (HO-3)", status: "active", effectiveInDays: -30, renewalInDays: 200, coverages: [{ label: "Personal property", limit: "$460,000" }], endorsements: [], deductibles: [], terms: {}, ...over });
const home = (...policies) => ({ id: "h", type: "home", name: "Home", meta: "Single-family home · Naples, FL", facts: [], attrs: {}, policies });
const none = { contents: { amount: null }, special: { amount: null } };

test("the form's words become the row the table takes", () => {
  assert.deepEqual(itemRow({ name: " Sofa ", room: "Den", kind: "furniture", quantity: "2", value: "$1,250.505", year: "2021", notes: " blue ", apart: true }, 2026),
    { ok: true, row: { name: "Sofa", room: "Den", kind: "furniture", quantity: 2, value_each: 1250.51, bought_year: 2021, notes: "blue", insured_apart: true } });
  const bare = itemRow({ name: "Sofa", room: "Den", kind: "other", quantity: "", value: "", year: "" });
  assert.deepEqual([bare.row.quantity, bare.row.value_each, bare.row.bought_year], [1, null, null]);
  assert.equal(itemRow({ name: "Gift", room: "Den", kind: "other", value: "0" }).row.value_each, 0, "worth nothing is an answer, not a blank");
});

test("a file that never arrived is not counted as kept", () => {
  const files = [{ kind: "photo", path: "a" }, { kind: "receipt", path: "b" }];
  const [marked] = withStored([item({ files })], new Map([["a", "https://x"]]));
  assert.deepEqual([filesKept(marked).length, filesKept(marked, "photo").length, filesKept(marked, "receipt").length], [1, 1, 0]);
  assert.match(inventoryCsv([{ room: "Den", items: [marked] }]), /,1,0\s*$/);
  assert.equal(filesKept(withStored([item({ files })], null)[0]).length, 2, "not knowing is not the same as missing");
});

test("a room typed again is the one already there, and a request says the amounts", () => {
  assert.deepEqual([sameRoom(" garage ", ["Garage"]), sameRoom("Wine cellar", ["Garage"])], ["Garage", "Wine cellar"]);
  assert.match(askWords([{ id: "over", total: 12000, limit: 10000 }], { name: "Home" }), /at Home would cost about \$12,000 .* limit is \$10,000\./);
  assert.match(askWords([{ id: "capped", kind: "art", total: 4000 }, { id: "capped", kind: "cash", total: 1500 }], { name: "Home" }), /art worth about \$4,000; cash and coins worth about \$1,500\./);
  assert.deepEqual([askSubject([{ id: "over" }], { name: "Home" }), askSubject([{ id: "capped" }], { name: "Home" })], ["A higher contents limit: Home", "Insuring things by name: Home"]);
});

test("a mistake names its field", () => {
  const field = (over) => itemRow({ name: "Sofa", room: "Den", kind: "other", quantity: "1", value: "", year: "", ...over }, 2026).field;
  assert.equal(field({ name: "  " }), "name");
  assert.equal(field({ room: "" }), "room");
  for (const quantity of ["0", "1.5", "-1", "two", "1001"]) assert.equal(field({ quantity }), "quantity", quantity);
  for (const value of ["abc", "-5", "100000001"]) assert.equal(field({ value }), "value", value);
  for (const year of ["21", "2027", "1600", "abcd"]) assert.equal(field({ year }), "year", year);
});

test("totals leave out what is insured on its own, and count what has no value", () => {
  const items = [item({ quantity: 4, valueEach: 100 }), item({ valueEach: 9000, apart: true, kind: "jewelry" }), item({ quantity: 3, valueEach: null })];
  assert.deepEqual(inventoryTotals(items), { count: 8, contents: 400, apart: 9000, apartCount: 1, unvalued: 3 });
  assert.equal(itemTotal(item({ valueEach: null })), null);
});

test("usual rooms come first in their order, then the client's own by name", () => {
  const rooms = byRoom([item({ room: "Wine cellar" }), item({ room: "Garage" }), item({ room: "Boat house" }), item({ room: "Kitchen", quantity: 3 }), item({ room: "Kitchen" })]);
  assert.deepEqual(rooms.map((r) => r.room), ["Kitchen", "Garage", "Boat house", "Wine cellar"]);
  assert.deepEqual([rooms[0].count, rooms[0].total], [4, 4000]);
});

test("a search looks at the name, room, kind and notes, every word", () => {
  const items = [item({ name: "TV", notes: "Serial 55X" }), item({ name: "Ring", kind: "jewelry", room: "Main bedroom" })];
  assert.deepEqual(findItems(items, "serial living").map((i) => i.name), ["TV"]);
  assert.deepEqual(findItems(items, "jewelry").map((i) => i.name), ["Ring"]);
  assert.equal(findItems(items, " ").length, 2);
});

test("the contents limit is the policy in force's own", () => {
  assert.deepEqual([contentsCover(home(policy()), DEFS).contents.amount, contentsCover(home(policy()), DEFS).contents.policy.id], [460000, "p"]);
  const ended = contentsCover(home(policy({ status: "cancelled" })), DEFS).contents;
  assert.deepEqual([ended.status, ended.amount], ["ended", null], "a cancelled policy pays nothing");
  assert.equal(contentsCover(home(), DEFS).contents.status, "none");
  const flood = policy({ line: "Flood (NFIP)", coverages: [{ label: "Contents", limit: "$100,000" }] });
  assert.equal(contentsCover(home(flood), DEFS).contents.amount, null, "a flood policy's contents limit is for floods alone");
  const words = contentsCover(home(policy({ coverages: [{ label: "Personal property", limit: "70% of dwelling" }] })), DEFS).contents;
  assert.deepEqual([words.status, words.amount, words.text], ["carried", null, "70% of dwelling"]);
  const renewal = (over) => contentsCover(home(policy({ previous: { id: "before" }, ...over })), DEFS).contents.unconfirmed;
  assert.deepEqual([contentsCover(home(policy()), DEFS).contents.unconfirmed, renewal(), renewal({ termsCheckedAt: "2026-12-01" }), renewal({ status: "cancelled" })], ["", "all", "", ""], "a renewal starts with the last term's figure");
  const old = policy({ id: "r", previous: { id: "before" }, coverages: [{ label: "Personal property", limit: "$200,000" }] });
  for (const pair of [[policy(), old], [old, policy()]]) {
    const both = contentsCover(home(...pair), DEFS).contents;
    assert.deepEqual([both.unconfirmed, both.amount, both.text.includes("$200,000")], ["some", null, true], "two policies, either order");
  }
  const special = (limit) => contentsCover(home(policy({ coverages: [{ label: "Special limits", limit }] })), DEFS).special;
  for (const [limit, amount] of [["$1,500", 1500], ["$2,500 total", 2500], ["$10K", 10000]]) assert.equal(special(limit).amount, amount, limit);
  for (const limit of ["$10,000 jewelry", "$1,500 per item", "$1,500 jewelry / $2,500 firearms", "50% of dwelling, minimum $25,000"]) assert.deepEqual([special(limit).amount, special(limit).text], [null, limit]);
});

test("belongings above the contents limit are raised, and nothing at it", () => {
  const cover = { contents: { amount: 5000 }, special: { amount: null } };
  assert.deepEqual(inventoryNotices([item({ valueEach: 5000 })], cover), []);
  assert.deepEqual(inventoryNotices([item({ valueEach: 5000.25 })], cover), [], "never $0 over");
  assert.deepEqual(inventoryNotices([item({ valueEach: 5001 })], cover), [{ id: "over", total: 5001, limit: 5000, by: 1 }]);
  assert.deepEqual(inventoryNotices([item({ valueEach: 9000, apart: true })], cover), []);
});

test("valuables are held against the special limit on file, or raised as worth asking", () => {
  const ring = item({ kind: "jewelry", valueEach: 1800 });
  assert.deepEqual(inventoryNotices([ring], none), [{ id: "capped", kind: "jewelry", total: 1800, limit: null }]);
  assert.deepEqual(inventoryNotices([ring], { ...none, special: { amount: 1500 } }), [{ id: "capped", kind: "jewelry", total: 1800, limit: 1500 }]);
  assert.deepEqual(inventoryNotices([ring], { ...none, special: { amount: 2000 } }), []);
  assert.deepEqual(inventoryNotices([{ ...ring, apart: true }], none), []);
  assert.deepEqual(inventoryNotices([{ ...ring, valueEach: 999 }], none), []);
  assert.deepEqual(inventoryNotices([item({ valueEach: 90000 })], none), [], "furniture has no limit of its own");
  assert.deepEqual(contentsCover(home(policy({ terms: { "home.special_limits": { has: true, value: "$1,500" } } })), DEFS).special.amount, 1500);
});

test("the spreadsheet has a row for each thing, and no cell runs as a formula", () => {
  const csv = inventoryCsv(byRoom([item({ name: "=1+1", quantity: 2, valueEach: 10.5, year: 2020, files: [{ kind: "photo" }, { kind: "receipt" }, { kind: "photo" }] }), item({ name: "Vase", valueEach: null, room: "Hall" })]));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[1], "Living room,'=1+1,Furniture,2,10.5,21,2020,,No,2,1");
  assert.equal(lines[2], "Hall,Vase,Furniture,1,,,,,No,0,0");
});

test("a photo is made smaller, never larger", () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 6000), { width: 800, height: 1600 });
  assert.deepEqual(fitWithin(640, 480), { width: 640, height: 480 });
  assert.deepEqual(fitWithin(5000, 1), { width: 1600, height: 1 });
});

test("the kinds and limits are the ones the table takes", () => {
  const at = ["migrations", "proposed"].map((d) => new URL(`../../../supabase/${d}/`, import.meta.url));
  const sql = at.flatMap((d) => readdirSync(d).filter((f) => f.endsWith("_home_inventory.sql")).map((f) => readFileSync(new URL(f, d), "utf8"))).join("");
  const kinds = sql.match(/kind in \(([^)]*'cash')\)/)[1].match(/'(\w+)'/g).map((k) => k.slice(1, -1));
  assert.deepEqual(kinds.sort(), KINDS.map((k) => k.key).sort());
  assert.match(sql, new RegExp(`char_length\\(room\\) <= ${LIMITS.room} `));
  assert.match(sql, new RegExp(`char_length\\(name\\) <= ${LIMITS.name} `));
  assert.match(sql, new RegExp(`char_length\\(notes\\) <= ${LIMITS.notes}`));
  assert.match(sql, new RegExp(`quantity between 1 and ${LIMITS.quantity}`));
  assert.match(sql, new RegExp(`value_each between 0 and ${LIMITS.value}`));
  assert.match(sql, new RegExp(`>= ${LIMITS.files}\\n`));
});
