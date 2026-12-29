// outreach.test.mjs — who to contact and with which message. Run: node --test js/desk/logic/outreach.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { JOB_FILTERS, draftFor, filterJobs, messageIdFor, outreachJobs, ownSubject, settleRows } from "./outreach.js";
import { blanksIn } from "./messages.js";
import { requestFor, reviewEntities } from "../../keep/logic/standards.js";
import { SAMPLE } from "../../keep/fixtures/sample.mjs";
import { SETTINGS } from "../../test-settings.mjs";

const library = JSON.parse(readFileSync(new URL("../../../content/outreach-messages.json", import.meta.url)));
const messages = new Map(library.campaigns.map((m) => [m.id, m]));
const clients = [{ id: "c1", name: "Ana Reyes", named: true }, { id: "c2", name: "Bo Lund", named: true }];
const policy = (line, coverages = [], extra = {}) => ({ id: `p-${line}`, line, status: "active", effectiveInDays: -100, renewalInDays: 200, autoRenew: true, coverages, ...extra });
const cov = (label, limit, recommended) => ({ label, limit, ...(recommended ? { recommended } : {}) });
const entity = (owner, ...assets) => ({ id: `e-${owner}`, owner, name: "Household", assets });
const jobsOf = (entities, requests = []) => outreachJobs({ entities, clients, requests, settings: SETTINGS });
const car = (limit, extra) => ({ id: "car", name: "Wagon", type: "auto", held: [], policies: [policy("Personal auto", [cov("Bodily injury liability", limit), cov("Collision", "ACV")], extra)] });

test("everything the coverage review finds has a message, written out with no blank left", () => {
  const all = jobsOf([
    ...SAMPLE.entities.map((e) => ({ ...e, owner: "c1" })),
    entity("c2", car("$50K / $100K", { renewalInDays: 5, autoRenew: false }),
      { id: "boat", name: "Skiff", type: "watercraft", held: ["watercraft-liability"], value: 90000, policies: [policy("Watercraft", [cov("Hull", "$40,000")])] },
      { id: "shop", name: "Shop", type: "business", held: [], attrs: { employees: 4 }, policies: [policy("General liability", [cov("General liability", "$1,000,000", "$2,000,000")])] }),
  ]);
  assert.ok(new Set(all.map((j) => j.messageId)).size >= 9, "the fixture covers most messages");
  for (const j of all) {
    const m = messages.get(j.messageId);
    assert.ok(m, `${j.id} → ${j.messageId}`);
    const d = draftFor(j, m, { broker: "Rosa", dateOf: () => "January 6, 2027" });
    assert.deepEqual(blanksIn(`${d.subject}\n${d.body}`), [], `${j.id} → ${j.messageId}`);
    assert.doesNotMatch(d.body, /your broker|ask your broker/i, `${j.id}: the broker is the one writing`);
  }
});

test("each kind of finding gets the message about it", () => {
  const id = (f, group = "fix", title = "") => messageIdFor({ id: f, group, title });
  assert.equal(id("ended-p1"), "ended");
  assert.deepEqual([id("renew-p1"), id("gap-p2")], ["lapse", "lapse"]);
  assert.equal(id("limit-hull"), "below-value");
  assert.equal(id("limit-liability", "fix", "Auto liability is too low for the umbrella"), "umbrella-hole");
  assert.equal(id("limit-liability", "fix", "Auto liability is below our minimum"), "low-limit");
  assert.equal(id("recommended-p1-0"), "low-limit");
  assert.equal(id("workers-comp", "missing"), "workers-comp");
  assert.equal(id("workers-comp", "consider"), "worth-adding", "no staff on record");
  assert.equal(id("flood", "missing"), "flood");
  assert.equal(id("flood", "consider"), "worth-adding", "no flood zone on record");
  assert.equal(id("dwelling", "missing"), "missing-cover");
  assert.equal(id("something-new", "consider"), "worth-adding");
});

test("an asset with no policy gets one message, not one for each cover", () => {
  const jobs = jobsOf([entity("c1", { id: "h", name: "House", type: "home", held: ["dwelling"], value: 2000000, policies: [] })]);
  assert.deepEqual(jobs.map((j) => [j.id, j.messageId]), [["uninsured", "uninsured"]]);
});

test("only this brokerage's clients are listed, worst first", () => {
  const jobs = jobsOf([entity("someone-else", car("$50K / $100K")), entity("c2", car("$50K / $100K")), entity("c1", { ...car("$100K / $300K"), id: "x", policies: [] })]);
  assert.deepEqual(jobs.map((j) => [j.client.id, j.group]), [["c1", "missing"], ["c2", "fix"]]);
});

test("what a client already asked about is set apart, and the counts agree with the filters", () => {
  const entities = [entity("c1", { ...car("$50K / $100K"), policies: [] }), entity("c2", { ...car("$50K / $100K"), id: "car2" })];
  const item = reviewEntities(entities, SETTINGS).items.find((i) => i.asset.id === "car2");
  const asked = { ...requestFor(item, "limit-liability"), assetId: "car2" };
  const jobs = jobsOf(entities, [{ ...asked, status: "requested" }]);
  assert.deepEqual(jobs.map((j) => j.asked), [false, true]);
  assert.deepEqual(jobsOf(entities, [{ ...asked, status: "declined" }]).map((j) => j.asked), [false, false], "a closed request does not count");
  assert.equal(JOB_FILTERS.reduce((n, f) => n + filterJobs(jobs, { filter: f.key }).length, 0), jobs.length);
  assert.equal(filterJobs(jobs, { clientId: "c2" }).length, 1);
});

test("a draft names the client, the policy and its date, and leaves what it does not know visible", () => {
  const [job] = jobsOf([entity("c1", car("$100K / $300K", { renewalInDays: 9, autoRenew: false }))]);
  const d = draftFor(job, messages.get(job.messageId), { broker: "Rosa Alvarez", dateOf: (n) => `day ${n}` });
  assert.match(d.subject, /Personal auto policy for Wagon: day 9/);
  assert.match(d.body, /^Hello Ana,/);
  assert.match(d.body, /Rosa Alvarez$/);
  const nameless = draftFor({ ...job, client: { id: "c1", name: "Unnamed client", named: false } }, messages.get(job.messageId), {});
  assert.match(nameless.body, /^Hello \{first_name\},/);
});

const home = (id, extra = {}) => ({ id, name: `House ${id}`, type: "home", held: [], value: 400000, attrs: {}, policies: [homeowners(id)], ...extra });
const homeowners = (id, extra = {}) => ({ ...policy("Homeowners", [cov("Dwelling", "$400,000"), cov("Personal liability", "$500,000"), cov("Personal property", "$200,000")], extra), id: `ho-${id}` });
const flood = (extra) => ({ ...policy("Flood", [cov("Building", "$250,000")], extra), id: "fl" });
const write = (job) => draftFor(job, messages.get(job.messageId), { broker: "Rosa", dateOf: (n) => `day ${n}` });

test("a home with no flood zone on record is not told it is in one", () => {
  const job = jobsOf([entity("c1", home("1"))]).find((j) => j.id === "flood");
  assert.equal(job.group, "consider");
  assert.doesNotMatch(JSON.stringify(write(job)), /in a flood zone/);
});

test("a policy that ended is one account notice, however many covers it carried", () => {
  const jobs = jobsOf([entity("c1", home("1", { policies: [homeowners("1", { renewalInDays: -40, autoRenew: false })] }))]).filter((j) => j.group !== "consider");
  assert.deepEqual(jobs.map((j) => [j.id, j.group, j.messageId]), [["ended-ho-1", "missing", "ended"]]);
  assert.equal(messages.get("ended").kind, "account");
  assert.match(jobs[0].finding.why, /Dwelling \(building\), Personal liability, Personal property/);
});

test("a cancelled policy is not said to run until its old renewal date", () => {
  const [job] = jobsOf([entity("c1", home("1", { policies: [homeowners("1", { status: "cancelled", renewalInDays: 120 })] }))]);
  assert.equal(job.messageId, "ended");
  assert.match(write(job).body, /no longer in force/);
  assert.doesNotMatch(JSON.stringify(write(job)), /day 120/);
});

test("a client who has bought the cover is told when it starts, not offered it again", () => {
  const jobs = jobsOf([entity("c1", home("1", { attrs: { floodZone: true }, policies: [homeowners("1"), flood({ effectiveInDays: 5 })] }))]);
  assert.deepEqual(jobs.filter((j) => j.group === "missing").map((j) => j.messageId), ["not-started"]);
  assert.match(write(jobs[0]).subject, /Flood policy for House 1 starts on day 5/);
});

test("an optional cover the client has already bought is not offered either", () => {
  const flooded = (extra) => jobsOf([entity("c1", home("1", { policies: [homeowners("1"), flood(extra)] }))]).filter((j) => /flood/i.test(j.title));
  assert.deepEqual(flooded({ effectiveInDays: 5 }).map((j) => [j.messageId, j.group]), [["not-started", "consider"]]);
  assert.deepEqual(flooded({ status: "" }).map((j) => [j.messageId, j.group]), [["confirm-status", "consider"]]);
  assert.deepEqual(flooded({ renewalInDays: -40, autoRenew: false }).map((j) => [j.messageId, j.group]), [["ended", "fix"]], "one line, not an ended notice and an offer");
});

test("a policy whose status is not on file is asked about, not called missing", () => {
  const jobs = jobsOf([entity("c1", home("1", { attrs: { floodZone: true }, policies: [homeowners("1"), flood({ status: "" })] }))]);
  assert.deepEqual(jobs.filter((j) => j.group === "missing").map((j) => j.messageId), ["confirm-status"]);
});

test("a cover for the whole household is one line, and asking once settles it", () => {
  const entities = [entity("c1", home("1", { value: 2000000, policies: [homeowners("1")] }), home("2", { value: 2000000 }))];
  assert.equal(jobsOf(entities).filter((j) => j.id === "umbrella").length, 1);
  for (const id of ["1", "2"]) {
    const item = reviewEntities(entities, SETTINGS).items.find((i) => i.asset.id === id);
    const jobs = jobsOf(entities, [{ ...requestFor(item, "umbrella"), assetId: id, status: "requested" }]);
    assert.deepEqual(jobs.filter((j) => j.id === "umbrella").map((j) => j.asked), [true], `asked from house ${id}`);
  }
});

test("the same shortfall on two assets stays two lines", () => {
  const second = { ...car("$50K / $100K"), id: "car2", name: "Van" };
  second.policies = [{ ...second.policies[0], id: "other" }];
  assert.equal(jobsOf([entity("c1", car("$50K / $100K"), second)]).filter((j) => j.id === "limit-liability").length, 2);
});

const DAY = 86400000;
const now = Date.UTC(2026, 11, 25);
const jobsWith = (entities, extra) => outreachJobs({ entities, clients, settings: SETTINGS, now, ...extra });
const wrote = (job, over = {}) => ({ clientId: job.client.id, assetId: job.asset.id, campaign: job.messageId, subject: "s", at: now - DAY, readAt: null, ...over });

test("a line already written about is set apart for a month, then listed again", () => {
  const entities = [entity("c1", car("$50K / $100K"))];
  const pick = (extra) => jobsWith(entities, extra).find((j) => j.id === "limit-liability");
  const job = pick();
  assert.equal(job.state, "open");
  assert.equal(pick({ messages: [wrote(job)] }).state, "sent");
  assert.equal(pick({ messages: [wrote(job, { at: now - 31 * DAY })] }).state, "open");
  assert.equal(pick({ messages: [wrote(job, { campaign: "annual" })] }).state, "open", "another message");
  assert.equal(pick({ messages: [wrote(job, { assetId: "other" })] }).state, "open", "another asset");
});

test("two shortfalls on one home: writing about one leaves the other listed, also once the first is fixed", () => {
  const house = (dwelling) => ({ id: "h", name: "House", type: "home", held: [], value: 900000, attrs: { floodZone: true }, policies: [
    policy("Homeowners (HO-3)", [cov("Dwelling", dwelling), cov("Personal property", "$200,000"), cov("Personal liability", "$500,000")]),
    policy("Flood (NFIP)", [cov("Building", "$100,000")])] });
  const subjectOf = (j) => ownSubject(j, messages.get(j.messageId));
  const state = (dwelling, sent) => Object.fromEntries(jobsWith([entity("c1", house(dwelling))], { subjectOf, messages: sent })
    .filter((j) => j.messageId === "below-value").map((j) => [j.id, j.state]));
  const first = jobsWith([entity("c1", house("$400,000"))]).find((j) => j.id === "limit-dwelling");
  const sent = [wrote(first, { subject: subjectOf(first) })];
  assert.deepEqual(state("$400,000", sent), { "limit-dwelling": "sent", "limit-flood": "open" });
  assert.deepEqual(state("$900,000", sent), { "limit-flood": "open" });
});

test("a message has a subject of its own only when it names one cover or policy", () => {
  const all = jobsOf([entity("c1", car("$50K / $100K", { renewalInDays: 9, autoRenew: false }), { id: "h", name: "House", type: "home", held: [], value: 1, policies: [] })]);
  const own = (id) => ownSubject(all.find((j) => j.messageId === id), messages.get(id), { dateOf: () => "January 6, 2027" });
  assert.equal(own("low-limit"), "Wagon: Auto liability is below our minimum");
  assert.equal(own("lapse"), "Your Personal auto policy for Wagon: January 6, 2027");
  assert.equal(own("uninsured"), "");
});

test("long names never make a subject too long to send, and it still says what it is about", () => {
  const long = { ...car("$50K / $100K", { renewalInDays: 9, autoRenew: false, line: `Personal auto ${"x".repeat(106)}` }), name: "W".repeat(120) };
  const all = jobsOf([entity("c1", long)]);
  const subject = (id) => draftFor(all.find((j) => j.messageId === id), messages.get(id), { dateOf: () => "January 6, 2027" }).subject;
  for (const j of all) assert.ok(subject(j.messageId).length <= 200, j.id);
  assert.match(subject("lapse"), /^Your Personal auto x+ policy for W{40}…/);
  assert.match(subject("low-limit"), /: Auto liability is below our minimum$/);
});

test("settling a line settles everything it stands for, and raising it again brings it back", () => {
  const entities = [entity("c1", { id: "h", name: "House", type: "home", held: [], value: 900000, policies: [] })];
  const rows = (job, decision, at) => settleRows(job, decision, "Rented out").map((r) => ({ assetId: r.asset_id, finding: r.finding, decision: r.decision, reason: r.reason, at }));
  const job = jobsWith(entities).find((j) => j.id === "uninsured");
  assert.ok(job.parts.length > 1, "it stands for several covers");
  const settled = rows(job, "dismissed", now - DAY);
  const after = jobsWith(entities, { decisions: settled });
  assert.deepEqual(after.filter((j) => j.group === "missing").map((j) => [j.id, j.state]), [["uninsured", "settled"]]);
  assert.equal(after.find((j) => j.id === "uninsured").decision.reason, "Rented out");
  const again = jobsWith(entities, { decisions: [...settled, ...rows(job, "reopened", now)] });
  assert.equal(again.find((j) => j.id === "uninsured").state, "open");
});

test("a cover the client turned down leaves the rest of the asset's line open", () => {
  const entities = [entity("c1", { id: "h", name: "House", type: "home", held: [], value: 900000, policies: [] })];
  const [first] = settleRows(jobsWith(entities).find((j) => j.id === "uninsured"), "declined", "");
  const after = jobsWith(entities, { decisions: [{ assetId: "h", finding: first.finding, decision: "declined", at: now - DAY }] });
  assert.deepEqual(after.filter((j) => j.id === "uninsured").map((j) => j.state).sort(), ["open", "settled"]);
  assert.equal(JOB_FILTERS.reduce((n, f) => n + filterJobs(after, { filter: f.key }).length, 0), after.length);
});

test("the table of campaigns matches the library", () => {
  const dir = new URL("../../../supabase/", import.meta.url);
  const file = ["proposed/", "migrations/"].flatMap((d) => readdirSync(new URL(d, dir)).filter((f) => f.endsWith("_outreach.sql")).map((f) => new URL(d + f, dir)))[0];
  const block = readFileSync(file, "utf8").match(/insert into public\.outreach_campaigns \(id, kind\) values([^;]*);/)[1];
  const rows = [...block.matchAll(/\('([^']+)', '([^']+)'\)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rows, library.campaigns.map((m) => [m.id, m.kind]));
});

test("the list runs open, sent, asked, settled, and worst first inside each", () => {
  const shop = (id, over = {}) => ({ ...car("$50K / $100K"), id, name: id, ...over });
  const entities = [entity("c1", shop("Zed"), shop("Bare", { policies: [] })), entity("c2", shop("Able"), shop("Bike"))];
  for (const e of entities) for (const a of e.assets) a.policies = a.policies.map((p) => ({ ...p, id: `${p.id}-${a.id}` }));
  const at = (jobs) => jobs.map((j) => [j.asset.name, j.group, j.state]);
  const open = jobsWith(entities);
  assert.deepEqual(at(open), [["Bare", "missing", "open"], ["Zed", "fix", "open"], ["Able", "fix", "open"], ["Bike", "fix", "open"]]);
  const zed = open[1], able = open[2], bare = open[0];
  const row = settleRows(bare, "dismissed", "sold")[0];
  const settled = settleRows(bare, "dismissed", "sold").map((r) => ({ finding: r.finding, assetId: r.asset_id, decision: r.decision, at: now - DAY }));
  assert.equal(row.reason, "sold");
  assert.deepEqual(at(jobsWith(entities, { messages: [wrote(zed), wrote(able, { at: now - 30 * DAY })], decisions: settled })),
    [["Able", "fix", "open"], ["Bike", "fix", "open"], ["Zed", "fix", "sent"], ["Bare", "missing", "settled"]]);
  const twice = jobsWith(entities, { messages: [wrote(zed, { at: now - 2 * DAY }), wrote(zed), wrote(zed, { at: now - 9 * DAY })] });
  assert.equal(twice.find((j) => j.asset.id === "Zed").sent.at, now - DAY, "the latest message is the one shown");
});
