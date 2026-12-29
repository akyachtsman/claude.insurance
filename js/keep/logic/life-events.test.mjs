import test from "node:test";
import assert from "node:assert/strict";
import { homeForm } from "./coverage-details.js";
import { validateRequest } from "./requests.js";
import { LIFE_EVENTS, alreadySent, applies, lifeEvent, missingFor, planFor, questionsOf, readAnswers, settle } from "./life-events.js";

const live = (id, line, carrier) => ({ id, line, carrier, status: "active", effectiveInDays: -100, renewalInDays: 200, coverages: [], endorsements: [], interests: [] });
const asset = (id, type, name, over = {}) => ({ id, type, name, meta: "", value: null, facts: [], attrs: {}, held: [], policies: [], ...over });
const CTX = () => ({
  today: "2026-12-29", businessKinds: ["Restaurant", "Trades"],
  entities: [
    { id: "me", kind: "personal", name: "Me", assets: [
      asset("h1", "home", "Harbour House", { meta: "Home · Naples, FL", policies: [live("p1", "Homeowners (HO-3)", "Chubb")] }),
      asset("h2", "home", "Lake rental", { meta: "Rental property" }),
      asset("c1", "auto", "Tesla", { policies: [live("p2", "Personal auto", "Geico")] }),
    ] },
    { id: "biz", kind: "business", name: "Cafe LLC", assets: [] },
    { id: "sam", kind: "person", name: "Sam", assets: [] },
  ],
});
const tell = (id, raw, ctx = CTX()) => {
  const event = lifeEvent(id), read = readAnswers(event, ctx, raw);
  return read.ok ? planFor(event, ctx, read.values) : read.errors;
};

test("every event has a question for each answer it needs, and stays quiet until they are given", () => {
  const ctx = CTX();
  assert.deepEqual(LIFE_EVENTS.map((e) => e.id), ["car", "renovation", "driver", "rental", "company"]);
  for (const e of LIFE_EVENTS) {
    assert.ok(e.label && e.title && e.why && e.icon && e.hint, e.id);
    const qs = questionsOf(e, ctx);
    assert.equal(new Set(qs.map((q) => q.key)).size, qs.length, e.id);
    for (const q of qs) assert.ok(q.label && q.kind, `${e.id}.${q.key}`);
    assert.equal(readAnswers(e, ctx, {}).ok, false, e.id);
  }
  assert.equal(lifeEvent("constructor"), null);
  assert.equal(lifeEvent(undefined), null);
});

test("a new car goes under its owner with its state, year and loan, and names the one it replaces", () => {
  const p = tell("car", { name: " 2026 Honda CR-V ", owner: "me", date: "2026-12-20", paid: "Leased", value: "$38,000", state: "FL", replaces: "c1", note: "Two keys." });
  assert.deepEqual(p.writes, [{ do: "asset", entityId: "me", type: "auto", name: "2026 Honda CR-V", meta: "Car, truck or SUV", value: 38000, facts: ["Leased"], attrs: { uw: { state: "FL", year: 2026 } } }]);
  assert.deepEqual(p.changes, ["2026 Honda CR-V is added to Me."]);
  assert.match(p.request.message, /^I leased a car\.\n\n- Year, make and model: 2026 Honda CR-V\n/);
  for (const words of ["December 20, 2026", "$38,000", "Florida", "Quote gap cover", "It replaces Tesla (Personal auto, Geico)", "Two keys."]) assert.ok(p.request.message.includes(words), words);
  assert.equal(p.request.entityId, "me");
  assert.equal(validateRequest(p.request).ok, true);
});

test("a request is there already only when it is open and about the same records", () => {
  const { request } = tell("rental", { asset: "h1", part: "The whole home", stays: "Both" });
  const there = { id: "r1", status: "requested", ...request };
  assert.equal(alreadySent([there], request), there);
  for (const other of [{ status: "approved" }, { assetId: "h9" }, { entityId: "biz" }, { policyId: null }, { message: "" }]) assert.equal(alreadySent([{ ...there, ...other }], request), undefined);
});

test("only another car with the same name is in the way of a new one", () => {
  const ctx = CTX();
  ctx.entities[0].assets.push(asset("v1", "valuables", "Vintage Vespa"));
  assert.ok(tell("car", { name: "Vintage Vespa", owner: "me", date: "2026-12-20" }, ctx).writes);
});

test("a car a company owns is a commercial vehicle, and a paid one needs no lender", () => {
  const p = tell("car", { name: "Ford Transit", owner: "biz", date: "2026-12-20", paid: "Paid in full" });
  assert.equal(p.writes[0].type, "commercial-auto");
  assert.deepEqual([p.writes[0].facts, p.writes[0].attrs, p.writes[0].value], [[], {}, null]);
  assert.doesNotMatch(p.request.message, /gap cover|replaces/i);
  assert.match(p.request.message, /my company's vehicle policy/);
});

test("the first line of the message says only what the answers say", () => {
  const first = (id, raw) => tell(id, raw).request.message.split("\n")[0];
  const work = (status) => first("renovation", { asset: "h1", status, jobs: ["roof"] });
  assert.deepEqual(["Finished", "Under way", "Planned"].map(work), ["I renovated Harbour House.", "I'm renovating Harbour House.", "I'm planning to renovate Harbour House."]);
  assert.equal(first("driver", { who: "sam", license: "Driver's license" }), "Sam started driving.");
  assert.equal(first("driver", { who: "sam", license: "Learner's permit" }), "Sam is learning to drive.");
  assert.equal(first("rental", { asset: "h1", part: "Part of it, and I still live there", stays: "Both" }), "I'm renting out part of Harbour House.");
  assert.equal(first("company", { name: "Harbour Holdings", type: "LLC", does: "holds" }), "I formed Harbour Holdings.");
});

test("a model named like a year is not the car's year", () => {
  const year = (name) => tell("car", { name, owner: "me", date: "2026-12-20" }).writes[0].attrs;
  assert.deepEqual([year("BMW 2002"), year("1974 BMW 2002"), year("20265 Kia"), year("2062 Kia"), year("2027 Kia")], [{}, { uw: { year: 1974 } }, {}, {}, { uw: { year: 2027 } }]);
});

test("what has happened cannot be on a day still to come, but renting can start later", () => {
  assert.deepEqual(tell("car", { name: "Kia", owner: "me", date: "2026-12-30" }), { date: "Choose today or an earlier day." });
  assert.deepEqual(Object.keys(tell("driver", { who: "sam", license: "Driver's license", date: "2027-01-01" })), ["date"]);
  assert.deepEqual(Object.keys(tell("company", { name: "X", type: "LLC", does: "holds", date: "2027-01-01" })), ["date"]);
  // The home is not a rental until the day comes.
  const soon = tell("rental", { asset: "h1", part: "The whole home", stays: "Both", date: "2027-01-01" });
  assert.deepEqual([soon.writes, soon.changes.length], [[], 1]);
  assert.match(soon.changes[0], /until January 1, 2027/);
  assert.match(soon.request.message, /^I'm going to rent out Harbour House\./);
  assert.equal(tell("rental", { asset: "h1", part: "The whole home", stays: "Both", date: "2026-12-29" }).writes.length, 1);
});

test("an age that cannot be is answered with one that can", () => {
  assert.deepEqual(tell("driver", { who: "sam", license: "Driver's license", age: "150" }), { age: "Enter a number, such as 16." });
});

test("new records carry their ids through every later step and the request", () => {
  const ids = { entity: "E", asset: "A", owner: "O" };
  const firm = settle(tell("company", { name: "X", type: "LLC", does: "Trades", share: "100" }), ids);
  assert.deepEqual(firm.writes.map((w) => [w.do, w.id, w.to || w.entityId]), [["entity", "E", undefined], ["owner", "O", "E"], ["asset", "A", "E"]]);
  assert.deepEqual([firm.request.assetId, firm.request.entityId], ["A", "E"]);
  const bought = settle(tell("car", { name: "Kia", owner: "biz", date: "2026-12-20" }), ids);
  assert.deepEqual([bought.writes[0].entityId, bought.request.assetId, bought.request.entityId], ["biz", "A", "biz"]);
  // An edit adds nothing, so nothing new is named.
  const work = settle(tell("renovation", { asset: "h1", status: "Finished", jobs: ["other"], value: "5" }), ids);
  assert.deepEqual([work.request.assetId, work.request.entityId], ["h1", "me"]);
  const known = settle(tell("driver", { who: "sam", license: "Driver's license" }), ids);
  assert.deepEqual([known.request.assetId, known.request.entityId], [null, "sam"]);
});

test("the same car twice, a bad amount and a missing name are refused", () => {
  assert.deepEqual(tell("car", { name: "tesla", owner: "me", date: "2026-12-20" }), { name: "Me already has a car with this name on file." });
  assert.deepEqual(Object.keys(tell("car", { name: "", owner: "me", date: "2026-12-20", value: "lots" })), ["name", "value"]);
  assert.deepEqual(Object.keys(tell("car", { name: "Kia", owner: "someone else", date: "20 Dec" })), ["owner", "date"]);
});

test("finished work changes the value, floor area and roof year; unfinished work changes nothing yet", () => {
  const done = tell("renovation", { asset: "h1", status: "Finished", jobs: ["space", "roof", "pool"], cost: "80000", value: "950,000", area: "2,600", roof: "2026" });
  assert.deepEqual(done.writes, [{ do: "update", assetId: "h1", patch: { value: 950000 } }, { do: "answers", assetId: "h1", uw: { area: 2600, roof: 2026 } }]);
  assert.equal(done.changes.length, 3);
  assert.deepEqual([done.request.policyId, done.request.assetId, done.request.entityId], ["p1", "h1", "me"]);
  assert.equal(done.request.context, "Homeowners (HO-3) · Harbour House");
  assert.match(done.request.message, /umbrella/);
  // Answers typed before the choice changed are not used.
  const open = tell("renovation", { asset: "h1", status: "Under way", jobs: ["space", "roof"], value: "950000", area: "2600", roof: "2026", empty: "Yes" });
  assert.deepEqual([open.writes, open.changes], [[], []]);
  assert.match(open.request.message, /while nobody is there/);
  assert.doesNotMatch(open.request.message, /950,000|2,600/);
  assert.deepEqual(tell("renovation", { asset: "h1", status: "Planned", jobs: [] }), { jobs: "Tick at least one." });
  // A house worth nothing is an answer; a blank one is not.
  assert.deepEqual(tell("renovation", { asset: "h1", status: "Finished", jobs: ["other"], value: "0" }).writes, [{ do: "update", assetId: "h1", patch: { value: 0 } }]);
  assert.deepEqual(tell("renovation", { asset: "h1", status: "Finished", jobs: ["other"], value: "" }).writes, []);
});

test("a new driver becomes a person on file, and one already there is not added again", () => {
  const p = tell("driver", { who: "new", name: "Ana", relation: "Child", license: "Learner's permit", age: "15", asset: "c1", away: "Yes" });
  assert.deepEqual(p.writes, [{ do: "entity", kind: "person", name: "Ana", typeLabel: "Child" }]);
  assert.deepEqual([p.request.policyId, p.request.assetId, p.request.entityId], ["p2", "c1", "me"]);
  assert.match(p.request.message, /They are your: Son or daughter|away at school/);
  const known = tell("driver", { who: "sam", name: "typed before", license: "Driver's license" });
  assert.deepEqual([known.writes, known.changes, known.request.subject, known.request.entityId], [[], [], "New driver: Sam", "sam"]);
  assert.deepEqual(Object.keys(tell("driver", { who: "new", name: "sam", relation: "Child", license: "Driver's license" })), ["name"]);
  // Nobody on file: the name is asked at once.
  const ctx = CTX();
  ctx.entities = ctx.entities.filter((e) => e.kind !== "person");
  assert.ok(applies(questionsOf(lifeEvent("driver"), ctx), {}).some((q) => q.key === "name"));
  assert.ok(!applies(questionsOf(lifeEvent("driver"), CTX()), { who: "" }).some((q) => q.key === "name"));
});

test("a home rented out whole is then read as a landlord's, address kept; a room is not", () => {
  const ctx = CTX();
  const p = tell("rental", { asset: "h1", part: "The whole home", stays: "Guests for short stays", rent: "3000" }, ctx);
  assert.deepEqual(p.writes, [{ do: "update", assetId: "h1", patch: { meta: "Rental property · Naples, FL" } }]);
  assert.equal(homeForm({ ...ctx.entities[0].assets[0], ...p.writes[0].patch }), "landlord");
  assert.match(p.request.message, /^I'm renting out Harbour House\./);
  assert.match(p.request.message, /short stays are covered/);
  assert.deepEqual(tell("rental", { asset: "h1", part: "Part of it, and I still live there", stays: "Both" }).writes, []);
  ctx.entities[0].assets[0].meta = "Condo";
  assert.equal(tell("rental", { asset: "h1", part: "The whole home", stays: "Both" }, ctx).writes[0].patch.meta, "Rental property · Condo");
  // One that is a rental already is not offered.
  assert.deepEqual(Object.keys(tell("rental", { asset: "h2", part: "The whole home", stays: "Both" })), ["asset"]);
});

test("a company that works is filed with its owner and its business; one that only holds things is not a business", () => {
  const p = tell("company", { name: "Bright Wiring LLC", type: "LLC", does: "Trades", share: "60", state: "CA", employees: "0", revenue: "250,000", space: "Space it leases", vehicles: "Yes" });
  assert.deepEqual(p.writes, [
    { do: "entity", kind: "business", name: "Bright Wiring LLC", typeLabel: "LLC", industry: "Trades" },
    { do: "owner", from: "me", stake: "60%" },
    { do: "asset", type: "business", name: "Bright Wiring LLC", meta: "Trades", value: null, facts: ["Leased space"], attrs: { employees: 0, revenue: 250000, uw: { state: "CA" } } },
  ]);
  assert.doesNotMatch(p.request.message, /workers' compensation/);
  assert.match(p.request.message, /Yearly revenue: \$250,000/);
  const holds = tell("company", { name: "Harbour Holdings", type: "LLC", does: "holds", share: "", employees: "4" });
  assert.deepEqual(holds.writes.map((w) => w.do), ["entity", "owner"]);
  assert.equal(holds.writes[1].stake, null);
  assert.doesNotMatch(holds.request.message, /Employees|general liability/);
  assert.deepEqual(tell("company", { name: "cafe llc", type: "LLC", does: "holds" }), { name: "A company with this name is already on file." });
  assert.deepEqual(Object.keys(tell("company", { name: "X", type: "LLC", does: "holds", share: "140" })), ["share"]);
});

test("an event with nothing on file to be about says what to add first", () => {
  const empty = { ...CTX(), entities: [] };
  for (const id of ["car", "renovation", "rental"]) assert.match(missingFor(lifeEvent(id), empty).href, /^#\/keep\/add-/, id);
  for (const id of ["driver", "company"]) assert.equal(missingFor(lifeEvent(id), empty), null, id);
  for (const e of LIFE_EVENTS) assert.equal(missingFor(e, CTX()), null, e.id);
});

test("the longest answers still make a request that can be sent", () => {
  const p = tell("company", { name: "N".repeat(120), type: "LLC", does: "Trades", note: "n".repeat(5000) });
  assert.equal(validateRequest(p.request).ok, true);
  assert.ok(p.request.context.length <= 300);
});
