// directory.test.mjs — the brokerage's own underwriter list. Run: node --test js/desk/logic/directory.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companyFrom, companyRow, linkParts, readStates, traitChoices, traitsForTypes, underwriterFrom, underwriterRow } from "./directory.js";
import { COMPANY_KINDS, MARKET_NAMES, NETWORK, RISK_TYPES, TRAITS, findMarkets, valueRange } from "./markets.js";

const company = { name: " Alpha  Mutual ", kind: "insurer", market: "standard", network: "in", since: "2020", partner: "left over", states: "ca, Nevada; CA", strength: "A" };
const person = { name: "Una Reed", title: "", email: "", phone: "", about: "", submit: "", needs: "Photos\n\n Loss history ", writes: ["home"], traits: { wildfire: "welcomes", coastal: "declines", cooking: "declines" }, min: "$150,000", max: "2,500,000", days: "3" };

test("a company as typed becomes a row", () => {
  assert.deepEqual(companyRow(company), { ok: true, row: { name: "Alpha Mutual", partner: "", states: ["CA", "NV"], kind: "insurer", market: "standard", network: "in", since: "2020", strength: "A" } });
  assert.equal(companyRow({ ...company, network: "none" }).row.since, "", "no route has no start");
});

test("web addresses in a note become links, and nothing else does", () => {
  assert.deepEqual(linkParts("Apply at https://example.com/agents. Then call."), [
    { text: "Apply at " }, { text: "https://example.com/agents", href: "https://example.com/agents" }, { text: ". Then call." }]);
  const plain = "Ask javascript:alert(1), http://example.com or https://";
  assert.deepEqual(linkParts(plain), [{ text: plain }]);
  assert.deepEqual(linkParts(null), []);
});

test("a company that would mislead the finder is refused, field by field", () => {
  const errs = (over, others) => Object.keys(companyRow({ ...company, ...over }, others).errors || {});
  assert.deepEqual(errs({ name: " " }), ["name"]);
  assert.deepEqual(errs({ states: "" }), ["states"]);
  assert.deepEqual(errs({ states: "CA, Narnia" }), ["states"]);
  assert.deepEqual(errs({ network: "partner", partner: "" }), ["partner"]);
  assert.deepEqual(errs({ kind: "constructor" }), ["kind"]);
  assert.deepEqual(errs({}, [{ name: "ALPHA mutual" }]), ["name"]);
});

test("an underwriter as typed becomes a row, and answers about other assets are dropped", () => {
  const { ok, row } = underwriterRow(person);
  assert.equal(ok, true);
  assert.deepEqual([row.min_value, row.max_value, row.days, row.needs], [150000, 2500000, 3, ["Photos", "Loss history"]]);
  assert.deepEqual([row.welcomes, row.declines], [["wildfire"], ["coastal"]], "cooking is not asked about a home");
  assert.deepEqual([underwriterRow({ ...person, min: "", max: "", days: "" }).row].map((r) => [r.min_value, r.max_value, r.days]), [[null, null, null]]);
});

test("an underwriter entry with a mistake says which field", () => {
  const errs = (over) => Object.keys(underwriterRow({ ...person, ...over }).errors || {});
  assert.deepEqual(errs({ name: "" }), ["name"]);
  assert.deepEqual(errs({ writes: [] }), ["writes"]);
  assert.deepEqual(errs({ min: "9", max: "5" }), ["max"]);
  assert.deepEqual(errs({ min: "lots" }), ["min"]);
  assert.deepEqual(errs({ days: "soon" }), ["days"]);
  for (const email of ["una", "a@b", "a@b.com?cc=c@d.com", "a b@c.com"]) assert.deepEqual(errs({ email }), ["email"], email);
});

test("states are read by code or name, and the rest is reported", () => {
  assert.deepEqual(readStates("ca, new york\nZZ"), { states: ["CA", "NY"], unknown: ["ZZ"] });
});

test("every question an asset type asks can be answered, once", () => {
  const all = traitsForTypes(RISK_TYPES);
  assert.equal(new Set(all).size, all.length);
  for (const k of all) assert.ok(traitChoices(k).length > 1, k);
});

test("a saved entry works in the finder, also when its size range and answer time are not known", () => {
  const c = companyFrom({ id: "c", ...companyRow(company).row, updated_at: "t" });
  const u = underwriterFrom({ id: "u", company_id: "c", ...underwriterRow({ ...person, min: "", max: "", days: "" }).row, updated_at: "t" });
  const { matches } = findMarkets({ companies: [c], underwriters: [u] }, { type: "home", state: "CA", value: "900000", traits: ["wildfire"] });
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].goods, ["Takes wildfire areas"]);
  assert.equal(valueRange(u), "");
  assert.equal(valueRange({ min: 5000, max: null }), "From $5,000");
  assert.equal(valueRange({ min: null, max: 5000 }), "Up to $5,000");
  assert.equal(valueRange({ min: 1, max: 5000 }), "$1 to $5,000");
});

test("the database accepts exactly the choices the form offers", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261225184704_underwriter_list.sql", import.meta.url), "utf8");
  const listed = (col) => sql.match(new RegExp(`check \\(${col} in \\(([^)]*)\\)`))[1].split(",").map((s) => s.trim().replace(/'/g, "")).sort();
  assert.deepEqual(listed("kind"), Object.keys(COMPANY_KINDS).sort());
  assert.deepEqual(listed("market"), Object.keys(MARKET_NAMES).sort());
  assert.deepEqual(listed("network"), Object.keys(NETWORK).sort());
  assert.ok(Object.keys(TRAITS).length <= 30 && RISK_TYPES.length <= 20);
});
