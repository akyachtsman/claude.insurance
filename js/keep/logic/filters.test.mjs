import { test } from "node:test";
import assert from "node:assert/strict";
import { policyFilters, assetFilters, readFilters, matchesFilters, filterQuery } from "./filters.js";

const ent = (id, name) => ({ id, name });
const pol = (over) => ({ carrier: "Acme", status: "active", renewalInDays: 200, ...over });
const rows = [
  { entity: ent("e1", "Me"), policy: pol() },
  { entity: ent("e1", "Me"), policy: pol({ renewalInDays: 10 }) },
  { entity: ent("e2", "Cafe"), policy: pol({ carrier: "Zed", renewalInDays: -4 }) },
  { entity: ent("e2", "Cafe"), policy: pol({ carrier: null, status: "cancelled" }) },
];
const keep = (filters, chosen, from = rows) => from.filter((r) => matchesFilters(filters, chosen, r)).length;

test("policies filter by entity, carrier and status, and by all at once", () => {
  const f = policyFilters(rows);
  assert.equal(keep(f, {}), 4);
  assert.equal(keep(f, { entity: "e1" }), 2);
  assert.equal(keep(f, { carrier: "Zed" }), 1);
  assert.equal(keep(f, { status: "active" }), 2, "expiring soon is still active");
  assert.equal(keep(f, { status: "expiring" }), 1);
  assert.equal(keep(f, { status: "lapsed" }), 2, "past its date, or cancelled");
  assert.equal(keep(f, { status: "lapsed", carrier: "Zed" }), 1);
  assert.equal(keep(f, { status: "active", entity: "e2" }), 0);
});

test("only choices that would show something are offered, in name order", () => {
  const [entity, carrier, status] = policyFilters(rows);
  assert.deepEqual(entity.options, [["e2", "Cafe"], ["e1", "Me"]]);
  assert.deepEqual(carrier.options, [["Acme", "Acme"], ["Zed", "Zed"]]);
  assert.deepEqual(status.options.map(([v]) => v), ["active", "expiring", "lapsed"]);
});

test("a policy with no date or status counts as not clear, never as active", () => {
  const odd = [{ entity: ent("e", "E"), policy: pol({ renewalInDays: null }) }, { entity: ent("e", "E"), policy: pol({ status: null }) }];
  assert.equal(keep(policyFilters(odd), { status: "unclear" }, odd), 2);
  assert.equal(keep(policyFilters(odd), { status: "active" }, odd), 0);
});

test("assets filter by type and by having a policy; an orphan matches no entity", () => {
  const list = [
    { entity: ent("e1", "Me"), asset: { type: "home", policies: [{}] } },
    { entity: null, asset: { type: "auto", policies: [] } },
    { entity: null, asset: { type: "boat", policies: [pol({ status: "cancelled" }), pol({ effectiveInDays: 10 })] } },
  ];
  const f = assetFilters(list, (a) => a.type);
  assert.equal(keep(f, { cover: "no" }, list), 2, "one cancelled or not started is not in force");
  assert.equal(keep(f, { cover: "yes", type: "home" }, list), 1);
  assert.equal(keep(f, { entity: "e1" }, list), 1);
  assert.deepEqual(f[0].options, [["e1", "Me"]]);
});

test("the address round-trips, and a choice that no longer exists is dropped", () => {
  const f = policyFilters(rows);
  assert.equal(filterQuery({ entity: "", status: "lapsed" }), "?status=lapsed");
  assert.equal(filterQuery({}), "");
  assert.deepEqual(readFilters(f, new URLSearchParams("status=lapsed&entity=gone&other=1")), { status: "lapsed" });
  assert.deepEqual(readFilters(f, new URLSearchParams(filterQuery({ carrier: "Zed" }).slice(1))), { carrier: "Zed" });
});
