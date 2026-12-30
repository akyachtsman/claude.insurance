import { test } from "node:test";
import assert from "node:assert/strict";
import { NOBODY, coOwnerCheck, linkCoOwners, mayShare, names, partnersOf, unnamedText, withCoOwner } from "./co-owner.js";
import { CO_OWNER, askedAbout, requestFor, reviewEntities } from "./standards.js";
import { entityDeletion } from "./record-edit.js";
import { outreachJobs } from "../../desk/logic/outreach.js";
import { SETTINGS } from "../../test-settings.mjs";

const policy = (over = {}) => ({ id: "p1", line: "Homeowners", status: "active", effectiveInDays: -100, renewalInDays: 200, coverages: [], namedInsured: "Jordan Mercer", ...over });
const home = (over = {}) => ({ id: "h", type: "home", name: "12 Main St", attrs: {}, held: [], policies: [policy()], ...over });
const couple = (asset, { spouse = "Spouse", owner = "u1" } = {}) => linkCoOwners([
  { id: "me", owner, kind: "personal", name: "Jordan Mercer", assets: asset ? [asset] : [] },
  { id: "alex", owner, kind: "person", subtype: spouse, name: "Alex Mercer", assets: [] },
  { id: "kid", owner, kind: "person", subtype: "Child", name: "Sam Mercer", assets: [] },
  { id: "llc", owner, kind: "business", subtype: "LLC", name: "Mercer LLC", assets: [] },
]);
const findingOn = (entities) => reviewEntities(entities, SETTINGS).items[0].findings.find((f) => f.id === CO_OWNER);

test("only the account holder and their partner can own something together", () => {
  const [me, alex, kid, llc] = couple();
  const all = [me, alex, kid, llc];
  assert.deepEqual(partnersOf(me, all).map((e) => e.id), ["alex"]);
  assert.deepEqual(partnersOf(alex, all).map((e) => e.id), ["me"]);
  assert.deepEqual([partnersOf(kid, all), partnersOf(llc, all)], [[], []]);
  assert.deepEqual([me, alex, kid, llc].map((e) => mayShare("home", e)), [true, true, false, false]);
  assert.equal(mayShare("commercial-auto", me), false);
  assert.equal(mayShare("home", null), false);
});

test("another client's spouse is never offered or linked on a broker's screen", () => {
  const asset = home({ attrs: { coOwner: "theirs" } });
  const me = { id: "me", owner: "u1", kind: "personal", name: "Jordan Mercer", assets: [asset] };
  linkCoOwners([me, { id: "theirs", owner: "u2", kind: "person", subtype: "Spouse", name: "Pat Doe", assets: [] }]);
  assert.deepEqual([asset.coOwner, asset.askJoint], [null, null]);
});

test("the answer is read off the asset, and an answer that no longer fits is no answer", () => {
  const of = (attrs, more) => { const a = home({ attrs, ...more }); couple(a); return [a.coOwner && a.coOwner.name, a.askJoint && a.askJoint.name]; };
  assert.deepEqual(of({}), [null, "Alex Mercer"]);
  assert.deepEqual(of({ coOwner: "alex" }), ["Alex Mercer", null]);
  assert.deepEqual(of({ coOwner: NOBODY }), [null, null]);
  assert.deepEqual(of({ coOwner: "gone" }), [null, "Alex Mercer"]);
  assert.deepEqual(of({ coOwner: "kid" }), [null, "Alex Mercer"]);
  assert.deepEqual(of({ coOwner: "alex" }, { type: "business" }), [null, null]);
});

test("a partner who is not a spouse can co-own, and is not asked about marriage", () => {
  const a = home(); couple(a, { spouse: "Domestic Partner" });
  assert.equal(a.askJoint, null);
  const b = home({ attrs: { coOwner: "alex" } }); couple(b, { spouse: "Domestic Partner" });
  assert.equal(b.coOwner.name, "Alex Mercer");
});

test("saving an answer keeps what else is on the asset", () => {
  assert.deepEqual(withCoOwner({ uw: { state: "CA" } }, "alex"), { uw: { state: "CA" }, coOwner: "alex" });
  assert.deepEqual(withCoOwner({ uw: { state: "CA" }, coOwner: "alex" }, ""), { uw: { state: "CA" } });
  assert.deepEqual(withCoOwner(null, NOBODY), { coOwner: NOBODY });
});

test("whom a named insured names", () => {
  for (const [said, who, yes] of [
    ["Jordan & Alex Mercer", "Alex Mercer", true], ["MERCER, JORDAN AND ALEX", "Alex Mercer", true], ["Jordan Mercer and Alex Reyes", "Alex Reyes-Mercer", true],
    ["José Núñez", "Jose Nunez", true], ["Mr. Sean O'Brien Jr.", "Sean OBrien", true], ["Jordan Mercer", "Me", true],
    ["Jordan Mercer", "Alex Mercer", false], ["Jordan A. Mercer", "Alex Mercer", false], ["Alex Kim", "Alex Lee", false], ["Alexander Mercer", "Alex Mercer", false],
  ]) assert.equal(names(said, who), yes, `${said} / ${who}`);
});

test("a policy that names one of two owners is something to fix, said in its own words", () => {
  const entities = couple(home({ attrs: { coOwner: "alex" } }));
  const f = findingOn(entities);
  assert.equal(f.group, "fix");
  assert.equal(f.policyId, "p1");
  assert.match(f.why, /The Homeowners policy names “Jordan Mercer”, so we don't see Alex Mercer on it/);
  const item = reviewEntities(entities, SETTINGS).items[0];
  const { context, subject } = requestFor(item, CO_OWNER);
  assert.equal(subject, "A policy may not name both owners: 12 Main St");
  assert.equal(askedAbout(item, CO_OWNER, [{ assetId: "h", context, policyId: "p1" }]), true);
});

test("nothing is said when both are named, when one owner is on file, or of a policy that ended", () => {
  const on = (over) => findingOn(couple(home({ attrs: { coOwner: "alex" }, policies: [policy(over)] })));
  assert.equal(on({ namedInsured: "Jordan & Alex Mercer" }), undefined);
  assert.equal(on({ namedInsured: "Jordan Mercer and spouse" }), undefined);
  assert.equal(on({ renewalInDays: -40 }), undefined);
  assert.equal(findingOn(couple(home())), undefined);
  assert.equal(findingOn(couple(home({ attrs: { coOwner: NOBODY } }))), undefined);
  // "and spouse" of somebody else entirely names neither.
  assert.equal(on({ namedInsured: "Pat Doe and spouse" }).group, "fix");
});

test("a policy with no named insured on file is a question, not a fault", () => {
  const entities = couple(home({ attrs: { coOwner: "alex" }, policies: [policy({ namedInsured: null }), policy({ id: "p2", line: "Flood", namedInsured: " " })] }));
  const f = findingOn(entities);
  assert.deepEqual([f.group, f.policyId], ["consider", null]);
  assert.match(f.why, /who the Homeowners and Flood policies name\./);
});

test("two policies that miss a name are one finding that names each", () => {
  const a = home({ attrs: { coOwner: "alex" }, policies: [policy(), policy({ id: "p2", line: "Flood", namedInsured: "Alex Mercer" })] });
  const [me] = couple(a);
  assert.equal(unnamedText(coOwnerCheck(a, me)),
    "The Homeowners policy names “Jordan Mercer”, so we don't see Alex Mercer on it. The Flood policy names “Alex Mercer”, so we don't see Jordan Mercer on it.");
});

test("the outreach list has no message about it, so it is not a line there", () => {
  const jobs = outreachJobs({ entities: couple(home({ attrs: { coOwner: "alex" } })), clients: [{ id: "u1", name: "Jordan Mercer" }], settings: SETTINGS });
  assert.ok(jobs.length);
  assert.ok(!jobs.some((j) => j.parts.some((p) => p.finding.id === CO_OWNER)));
});

test("deleting a spouse says what they co-own", () => {
  const alex = { kind: "person", name: "Alex Mercer", assets: [] };
  assert.match(entityDeletion(alex, 2).also, /^2 assets owned with Alex Mercer will show one owner\. Its ownership links/);
  assert.equal(entityDeletion(alex).also, "Its ownership links go with it. ");
});
