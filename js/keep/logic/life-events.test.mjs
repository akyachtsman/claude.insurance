import test from "node:test";
import assert from "node:assert/strict";
import { homeForm } from "./coverage-details.js";
import { validateRequest } from "./requests.js";
import { LIFE_EVENTS, alreadySent, applies, lifeEvent, missingFor, optionsFor, planFor, questionsOf, readAnswers, resume } from "./life-events.js";

const live = (id, line, carrier) => ({ id, line, carrier, status: "active", effectiveInDays: -100, renewalInDays: 200, coverages: [], endorsements: [], interests: [] });
const asset = (id, type, name, over = {}) => ({ id, type, name, meta: "", value: null, facts: [], attrs: {}, held: [], policies: [], ...over });
const CTX = () => ({
  today: "2026-12-29", businessKinds: ["Restaurant", "Trades"], relationships: [],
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
  for (const words of ["December 20, 2026", "$38,000", "Florida", "Quote gap cover", "It replaces Tesla, which has on file: Personal auto, Geico", "Two keys."]) assert.ok(p.request.message.includes(words), words);
  assert.equal(p.request.entityId, "me");
  assert.equal(validateRequest(p.request).ok, true);
});

test("a request is there already when it says the same about the same records, whatever was decided", () => {
  const { request } = tell("rental", { asset: "h1", part: "The whole home", stays: "Both" });
  const there = { id: "r1", status: "requested", createdInDays: 0, ...request };
  assert.equal(alreadySent([there], request), there);
  assert.ok(alreadySent([{ ...there, status: "approved", createdInDays: -1 }], request));
  for (const other of [{ createdInDays: -30 }, { assetId: "h9" }, { entityId: "biz" }, { policyId: null }, { message: "" }]) assert.equal(alreadySent([{ ...there, ...other }], request), undefined);
});

test("only another car with the same name is in the way of a new one", () => {
  const ctx = CTX();
  ctx.entities[0].assets.push(asset("v1", "valuables", "Vintage Vespa"));
  assert.equal(tell("car", { name: "Vintage Vespa", owner: "me", date: "2026-12-20" }, ctx).writes.length, 1);
});

test("another car with the same name is added, when it replaces the first or is said to be another", () => {
  const base = { name: "Tesla", owner: "me", date: "2026-12-20" };
  const asks = (raw) => applies(questionsOf(lifeEvent("car"), CTX()), raw).some((q) => q.key === "same");
  assert.deepEqual([asks(base), asks({ ...base, replaces: "c1" }), asks({ ...base, owner: "biz" })], [true, false, false]);
  assert.deepEqual(Object.keys(tell("car", base)), ["same"]);
  const it = tell("car", { ...base, same: "Yes" });
  assert.deepEqual([it.writes, it.request.assetId], [[], "c1"]);
  assert.doesNotMatch(it.request.message, /is on file/);

  // Its save landed and the request did not: the next press means the new one, whatever was
  // answered before, and not until then.
  for (const raw of [{ ...base, replaces: "c1", same: "" }, { ...base, same: "No, add another" }]) {
    const ctx = CTX(), first = tell("car", raw, ctx);
    assert.deepEqual([first.writes.length, first.request.assetId], [1, null]);
    assert.deepEqual(resume(lifeEvent("car"), ctx, CTX(), raw), raw);
    const now = CTX();
    now.entities[0].assets.push(asset("c2", "auto", "Tesla"));
    const again = tell("car", resume(lifeEvent("car"), ctx, now, raw), now);
    assert.deepEqual([again.writes, again.request.assetId, again.request.message], [[], "c2", first.request.message]);
  }
});

test("two of one name are told apart in a list, and the request reads as before", () => {
  const ctx = CTX();
  ctx.entities[0].assets.push(asset("c2", "auto", "tesla"));
  const q = questionsOf(lifeEvent("driver"), ctx).find((x) => x.key === "asset");
  assert.deepEqual(optionsFor(q).map(([id, text]) => [id, text]), [["c1", "Tesla (1 of 2, oldest first)"], ["c2", "tesla (2 of 2, oldest first)"]]);
  const { request } = tell("driver", { who: "sam", license: "Driver's license", asset: "c2" }, ctx);
  assert.match(request.message, /The car they drive most: tesla$/m);
  assert.equal(request.assetId, "c2");

  // The car replaced is only named, so the request says which of the two, the same once the new one is saved.
  const cars = CTX(), typed = { name: "Tesla", owner: "me", date: "2026-12-20", same: "No, add another" };
  cars.entities[0].assets.push(asset("c2", "auto", "Tesla"));
  const [one, two] = ["c1", "c2"].map((replaces) => tell("car", { ...typed, replaces }, cars).request.message);
  assert.match(one, /It replaces Tesla \(1 of 2, oldest first\), which has on file: Personal auto, Geico\./);
  assert.match(two, /It replaces Tesla \(2 of 2, oldest first\)\./);
  cars.entities[0].assets.push(asset("new", "auto", "Tesla"));
  assert.equal(tell("car", { ...typed, same: "Yes", replaces: "c2" }, cars).request.message, two);
  // Another owner's is told apart by its owner.
  cars.entities[1].assets.push(asset("c3", "commercial-auto", "Tesla"));
  assert.match(tell("car", { ...typed, same: "Yes", replaces: "c3" }, cars).request.message, /It replaces Tesla \(Cafe LLC\)\./);
  // Two owners of one name are told apart too.
  cars.entities.push({ id: "biz2", kind: "business", name: "Cafe LLC", assets: [asset("c4", "commercial-auto", "Tesla")] });
  assert.match(tell("car", { ...typed, same: "Yes", replaces: "c4" }, cars).request.message, /It replaces Tesla \(Cafe LLC \(2\)\)\./);
  // "Yes, the same" is the newest one, and the page says so.
  const again = tell("car", { ...typed, same: "Yes" }, cars);
  assert.equal(again.request.assetId, "new");
  assert.deepEqual(again.changes, ["Tesla, the newest of the 3 with that name, is on file already and is not added again."]);
});

test("a person or a company whose name is on file is asked about, and can be another one", () => {
  const sam = { who: "new", name: "sam", relation: "Child", license: "Driver's license" };
  const cafe = { name: "cafe llc", type: "LLC", does: "holds" };
  for (const [id, raw] of [["driver", sam], ["company", cafe]]) {
    assert.deepEqual(Object.keys(tell(id, raw)), ["same"], id);
    assert.equal(tell(id, { ...raw, same: "No, add another" }).writes[0].do, "entity", id);
    assert.ok(!tell(id, { ...raw, same: "Yes" }).writes.some((w) => w.do === "entity"), id);
  }
  assert.equal(tell("driver", { ...sam, same: "Yes" }).request.entityId, "sam");

  // A second person of one name has a request of their own, for the same car too.
  const ctx = CTX(), ana = { who: "new", name: "Ana", relation: "Child", license: "Driver's license", asset: "c1", same: "Yes" };
  const ask = (id) => { ctx.entities.push({ id, kind: "person", name: "Ana", assets: [] }); return tell("driver", ana, ctx).request; };
  const first = ask("ana1"), second = ask("ana2");
  assert.ok(alreadySent([{ ...first, createdInDays: 0 }], first));
  assert.equal(alreadySent([{ ...first, createdInDays: 0 }], second), undefined);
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
  // Two digits of a year are not a day long past.
  assert.deepEqual(Object.keys(tell("rental", { asset: "h1", part: "The whole home", stays: "Both", date: "0027-06-01" })), ["date"]);
  const roof = { asset: "h1", status: "Finished", jobs: ["roof"], roof: "2027" };
  assert.deepEqual(tell("renovation", roof), { roof: "Enter this year or an earlier one." });
  assert.equal(tell("renovation", { ...roof, roof: "2026" }).writes[0].uw.roof, 2026);
  // The home is not a rental until the day comes.
  const soon = tell("rental", { asset: "h1", part: "The whole home", stays: "Both", date: "2027-01-01" });
  assert.deepEqual([soon.writes, soon.changes.length], [[], 1]);
  assert.match(soon.changes[0], /until January 1, 2027/);
  assert.match(soon.request.message, /^I'm going to rent out Harbour House\./);
  assert.equal(tell("rental", { asset: "h1", part: "The whole home", stays: "Both", date: "2026-12-29" }).writes.length, 1);
});

test("an age that cannot be is answered with one that can", () => {
  assert.deepEqual(tell("driver", { who: "sam", license: "Driver's license", age: "0" }), { age: "Enter 1 or more." });
  assert.deepEqual(tell("renovation", { asset: "h1", status: "Finished", jobs: ["space"], area: "0" }), { area: "Enter 1 or more." });
  assert.deepEqual(tell("driver", { who: "sam", license: "Driver's license", age: "150" }), { age: "Enter a number, such as 16." });
});

test("telling it again after it was cut off leaves out what was saved, and asks the broker the same", () => {
  const again = (id, raw, land) => {
    const ctx = CTX(), first = tell(id, raw, ctx);
    land(ctx);
    const second = tell(id, resume(lifeEvent(id), CTX(), ctx, raw), ctx);
    assert.deepEqual([second.request.subject, second.request.message, second.request.policyId], [first.request.subject, first.request.message, first.request.policyId]);
    return second;
  };
  const car = again("car", { name: "kia", owner: "me", date: "2026-12-20" }, (ctx) => ctx.entities[0].assets.push(asset("new", "auto", "Kia")));
  assert.deepEqual([car.writes, car.changes, car.request.assetId, car.request.entityId], [[], ["Kia is on file already and is not added again."], "new", "me"]);
  const rental = again("rental", { asset: "h1", part: "The whole home", stays: "Both" }, (ctx) => { ctx.entities[0].assets[0].meta = "Rental property · Naples, FL"; });
  assert.deepEqual([rental.writes, rental.changes, rental.request.assetId], [[], [], "h1"]);
  const driver = again("driver", { who: "new", name: "Ana", relation: "Child", license: "Driver's license" }, (ctx) => ctx.entities.push({ id: "ana", kind: "person", name: "Ana", assets: [] }));
  assert.deepEqual([driver.writes, driver.request.entityId], [[], "ana"]);

  // The form had no "Who is driving" while nobody was on file: it reads the same after.
  const alone = CTX(), raw1 = { name: "Ana", relation: "Child", license: "Driver's license" };
  alone.entities = alone.entities.filter((e) => e.kind !== "person");
  const before = tell("driver", raw1, alone);
  alone.entities.push({ id: "ana", kind: "person", name: "Ana", assets: [] });
  const after = tell("driver", { ...raw1, same: "Yes" }, alone);
  assert.deepEqual([after.writes, after.request.entityId, after.request.message], [[], "ana", before.request.message]);

  // A company is saved in three steps, and each may be the last that landed.
  const raw = { name: "New LLC", type: "LLC", does: "Trades", share: "60" };
  const firm = { id: "new", kind: "business", name: "New LLC", assets: [] };
  const one = again("company", raw, (ctx) => ctx.entities.push({ ...firm }));
  assert.deepEqual(one.writes.map((w) => [w.do, w.to || w.entityId]), [["owner", "new"], ["asset", "new"]]);
  assert.deepEqual(one.changes, ["New LLC is on file already and is not added again.", "Me is added as its owner (60%).", "Its business is added as an asset, and checked for the cover it should carry."]);
  const link = { from: "me", to: "new", stake: "60%" };
  const two = again("company", raw, (ctx) => { ctx.entities.push({ ...firm }); ctx.relationships.push(link); });
  assert.deepEqual(two.writes.map((w) => w.do), ["asset"]);
  assert.equal(two.changes.length, 2, "nothing to say of the same share");
  const three = again("company", raw, (ctx) => { ctx.entities.push({ ...firm, assets: [asset("b1", "business", "New LLC")] }); ctx.relationships.push(link); });
  assert.deepEqual([three.writes, three.request.assetId, three.request.entityId], [[], "b1", "new"]);
  // Somebody else owning it already does not leave the person's share out.
  const shared = again("company", raw, (ctx) => { ctx.entities.push({ ...firm }); ctx.relationships.push({ from: "sam", to: "new" }); });
  assert.deepEqual(shared.writes[0], { do: "owner", from: "me", to: "new", stake: "60%" });
  // Unless the two would come to more than all of it. The broker is told the share on file.
  const told = (...links) => {
    const ctx = CTX();
    ctx.entities.push({ ...firm });
    ctx.relationships.push(...links.map(([from, stake]) => ({ from, to: "new", stake })));
    const p = tell("company", { ...raw, same: "Yes" }, ctx);
    return { writes: p.writes.map((w) => w.do), says: p.changes[1], share: (p.request.message.match(/Your share \(%\): (.*)/) || [])[1] };
  };
  assert.deepEqual(told(["sam", "40%"]), { writes: ["owner", "asset"], says: "Me is added as its owner (60%).", share: "60%" });
  const over = told(["sam", "50%"]), less = told(["me", "50%"]);
  assert.deepEqual([over.writes, over.share], [["asset"], undefined]);
  assert.match(over.says, /^Your share is not added: other owners on file hold 50% already\./);
  assert.deepEqual([less.writes, less.share], [["asset"], "50%"]);
  assert.match(less.says, /^Your share on file, 50%, stays as it is\./);
  assert.equal(told(["me", null]).share, undefined);
});

test("a bad amount and a missing name are refused", () => {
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

test("the broker reads every policy in force on the asset, and the request points at one only when it is the only one", () => {
  const ask = (...policies) => {
    const ctx = CTX();
    ctx.entities[0].assets.push(asset("x", "home", "The place", { policies }));
    return tell("renovation", { asset: "x", status: "Planned", jobs: ["roof"] }, ctx).request;
  };
  const home = live("a", "Home and contents", "Chubb"), flood = live("b", "Flood (NFIP)", "Wright");
  assert.match(ask(home).message, /^- Policy on file: Home and contents, Chubb$/m);
  assert.deepEqual([ask(home).policyId, ask(home).context], ["a", "Home and contents · The place"]);
  assert.match(ask(home, flood, { ...flood, line: "Old", status: "cancelled" }).message, /^- Policies on file: Home and contents, Chubb; Flood \(NFIP\), Wright$/m);
  assert.deepEqual([ask(home, flood).policyId, ask(home, flood).context], [null, "The place"]);
  assert.match(ask(...Array(8).fill(flood)).message, /; and 2 more$/m);
  assert.doesNotMatch(ask().message, /on file/);
});

test("a new driver becomes a person on file, and one already there is not added again", () => {
  const p = tell("driver", { who: "new", name: "Ana", relation: "Child", license: "Learner's permit", age: "15", asset: "c1", away: "Yes" });
  assert.deepEqual(p.writes, [{ do: "entity", kind: "person", name: "Ana", typeLabel: "Child" }]);
  assert.deepEqual([p.request.policyId, p.request.assetId, p.request.entityId], ["p2", "c1", null], "the person it adds");
  assert.match(p.request.message, /They are your: Son or daughter|away at school/);
  const known = tell("driver", { who: "sam", name: "typed before", license: "Driver's license" });
  assert.deepEqual([known.writes, known.changes, known.request.subject, known.request.entityId], [[], [], "New driver: Sam", "sam"]);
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
});

test("a company that works is filed with its owner and its business; one that only holds things is not a business", () => {
  const p = tell("company", { name: "Bright Wiring LLC", type: "LLC", does: "Trades", share: "60", state: "CA", employees: "0", revenue: "250,000", space: "Space it leases", vehicles: "Yes" });
  assert.deepEqual(p.writes, [
    { do: "entity", kind: "business", name: "Bright Wiring LLC", typeLabel: "LLC", industry: "Trades" },
    { do: "owner", from: "me", to: null, stake: "60%" },
    { do: "asset", entityId: null, type: "business", name: "Bright Wiring LLC", meta: "Trades", value: null, facts: ["Leased space"], attrs: { employees: 0, revenue: 250000, uw: { state: "CA" } } },
  ]);
  assert.doesNotMatch(p.request.message, /workers' compensation/);
  assert.match(p.request.message, /Yearly revenue: \$250,000/);
  const holds = tell("company", { name: "Harbour Holdings", type: "LLC", does: "holds", share: "", employees: "4" });
  assert.deepEqual(holds.writes.map((w) => w.do), ["entity", "owner"]);
  assert.equal(holds.writes[1].stake, null);
  assert.doesNotMatch(holds.request.message, /Employees|general liability/);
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
