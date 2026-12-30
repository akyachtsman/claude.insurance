import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  STAGES, WAITING, agoText, answerDay, asks, candidates, coverError, furthest, isExpired, leadingQuote, lineRow, placementStage, placementsFrom, policyHref, premiumText,
  stageChoices, stageOf, stageRank, suggestCover, tally, tallyText,
} from "./placements.js";
import { prefill } from "./policy-form.js";

const TODAY = "2026-12-29";
const row = (id, stage, more = {}) => ({
  id, placement_id: "p1", underwriter_id: `u-${id}`, underwriter_name: id, company_name: "Alder", market: "standard", stage, stage_at: "2026-12-20T00:00:00Z",
  sent_on: stage === "ready" ? null : "2026-12-10", answered_on: null, premium: null, premium_period: "yr", limits: "", deductible: "", leaves_out: "", valid_until: null, reason: "", note: "", updated_at: "x", ...more,
});
const one = (...lines) => placementsFrom([{ id: "p1", owner: "o", asset_id: "a", asset_name: "Lake house", cover: "Flood", note: "", created_at: "2026-12-01T00:00:00Z", closed_at: null, updated_at: "s" }], lines)[0];
const line = (...args) => one(row(...args)).lines[0];

test("the stages, their dates and lengths are the ones the database accepts", () => {
  const root = new URL("../../../supabase/", import.meta.url);
  const file = ["migrations/", "proposed/"].flatMap((d) => readdirSync(new URL(d, root)).filter((f) => f.endsWith("_placements.sql")).map((f) => new URL(d + f, root)))[0];
  const sql = readFileSync(file, "utf8");
  assert.deepEqual([...sql.match(/check \(stage in \(([^)]+)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]), Object.keys(STAGES));
  for (const [column, n] of [["limits", 300], ["deductible", 200], ["leaves_out", 500], ["reason", 500]]) assert.ok(sql.includes(`char_length(${column}) <= ${n}`), column);
  // Every column a save can carry is one the broker may change.
  const granted = sql.match(/update \((stage[^)]+)\)/)[1].split(/,\s*/);
  for (const stage of Object.keys(STAGES)) {
    const res = lineRow({ stage, sentOn: "2026-12-10", answeredOn: "2026-12-11", premium: "1", period: "yr", reason: "r" }, line("a", stage === "ready" ? "ready" : "sent"), TODAY);
    assert.ok(res.ok, stage);
    for (const k of Object.keys(res.row)) assert.ok(granted.includes(k), k);
  }
});

test("a placement stands where its furthest live line does", () => {
  assert.equal(placementStage(one()).label, "Nobody approached");
  assert.equal(placementStage(one(row("a", "sent"), row("b", "quoted", { premium: 1 }), row("c", "declined"))).label, "Quoted");
  assert.equal(placementStage(one(row("a", "declined"), row("b", "ready"))).label, "To send");
  assert.equal(placementStage(one(row("a", "declined"), row("b", "declined"))).label, "Declined by all");
  assert.equal(placementStage(one(row("a", "declined"), row("b", "not_taken"))).label, "Not taken");
  assert.deepEqual(one(row("a", "declined"), row("b", "sent"), row("c", "bound", { premium: 1 })).lines.map((l) => l.id), ["c", "b", "a"]);
  assert.equal(stageOf("constructor").label, "");
});

test("sorted by stage, what ended is never ahead of what was bound", () => {
  assert.deepEqual(["issued", "none", "declined", "sent", "not_taken", "bound", "ready"].sort((a, b) => stageRank(a) - stageRank(b)), ["none", "declined", "not_taken", "ready", "sent", "bound", "issued"]);
});

test("the furthest open placement speaks for the asset; a declined one never outranks a live one", () => {
  const sent = one(row("a", "sent")), lost = one(row("b", "declined")), done = { ...one(row("c", "issued", { premium: 1 })), closedAt: 1 };
  assert.equal(furthest([lost, sent, done]), sent);
  assert.equal(furthest([done]), null);
  const issued = one(row("d", "issued", { premium: 1 }));
  assert.equal(furthest([issued, sent]), sent, "cover still being placed is not hidden by a policy already issued");
  assert.equal(furthest([issued]), issued);
  const none = one(), ended = one(row("e", "not_taken")), next = one(row("f", "ready"));
  assert.deepEqual(new Set(Object.keys(STAGES).filter((k) => furthest([one(row("g", k, { premium: 1 })), none]) !== none)), new Set(Object.keys(STAGES).filter((k) => !["issued", "not_taken"].includes(k))), "every stage has its place");
  for (const order of [[none, next, ended, lost, issued], [issued, lost, ended, next, none]]) assert.equal(furthest(order), lost, "a refusal is not hidden by one nothing was sent for");
});

test("counts say who was approached and how they answered", () => {
  const { lines } = one(row("a", "sent"), row("b", "quoted", { premium: 900 }), row("c", "declined"), row("d", "ready"), row("e", "issued", { premium: 5 }));
  assert.deepEqual(tally(lines), { sent: 4, quoted: 2, bound: 1, declined: 1 });
  assert.equal(tallyText(lines), "4 approached, 2 quoted, 1 declined");
  assert.equal(tallyText(one(row("a", "ready")).lines), "1 to send");
  assert.equal(tallyText([]), "");
});

test("what the client chose is the broker's turn, until the terms change or it is bound", () => {
  const quote = { premium: "4200", limits: "L", deductible: "D", leaves_out: "Flood" };
  const choice = (id, line_id, more = {}) => ({ id, placement_id: "p1", line_id, chosen_at: "2026-12-28T00:00:00Z", premium_period: "yr", valid_until: null, cover: "Homeowners", ...quote, ...more });
  const placed = (lines, choices) => placementsFrom([{ id: "p1", cover: "Homeowners", created_at: "2026-12-01T00:00:00Z" }], lines, choices)[0];
  const offered = [row("a", "offered", quote), row("b", "offered", quote)];
  const p = placed(offered, [choice(1, "a"), choice(2, "b")]);
  assert.deepEqual([p.choice.lineId, p.choice.changed, placementStage(p).label], ["b", false, "Client chose"], "the newest choice counts");
  const moved = placed(offered, [choice(1, "a", { premium: "3900" })]);
  assert.deepEqual([premiumText(moved.choice), moved.choice.changed, placementStage(moved).label], ["$3,900 / yr", true, "With client"]);
  assert.equal(placementStage(placed([row("a", "bound", quote)], [choice(1, "a")])).label, "Bound");
  assert.equal(placementStage(placed([row("a", "declined", quote), row("b", "offered", quote)], [choice(1, "a")])).label, "With client", "the one they chose has gone");
  assert.equal(placed(offered, [choice(1, "a", { valid_until: "2027-01-31" })]).choice.changed, true, "its last day is a term too");
  assert.equal(placed(offered, [choice(1, "a", { cover: "Flood" })]).choice.changed, true, "and so is the cover");
  const ended = placed([row("a", "offered", { ...quote, valid_until: "2026-12-28" })], [choice(1, "a", { valid_until: "2026-12-28" })]);
  assert.deepEqual([placementStage(ended, "2026-12-28").label, placementStage(ended, "2026-12-29").label], ["Client chose", "With client"], "until its last day has gone");
  assert.equal(placed(offered, []).choice, null);
  assert.equal(placed(offered, [choice(1, "gone")]).choice, null);
});

test("the price shown is the bound one, else the lowest still good, compared by the year", () => {
  const { lines } = one(row("a", "quoted", { premium: "4200" }), row("b", "quoted", { premium: "300", premium_period: "mo" }), row("c", "declined", { premium: "10" }),
    row("d", "quoted", { premium: "900", valid_until: "2026-12-28" }));
  assert.equal(leadingQuote(lines, TODAY).id, "b");
  assert.equal(premiumText(leadingQuote(lines, TODAY)), "$300 / mo");
  assert.equal(leadingQuote(one(row("a", "sent")).lines, TODAY), null);
  assert.equal(leadingQuote([...lines, line("e", "bound", { premium: 9000, valid_until: "2026-12-01" })], TODAY).id, "e", "a bound price does not lapse with its quote");
  assert.equal(isExpired(line("a", "quoted", { premium: 1, valid_until: TODAY }), TODAY), false, "good through its last day");
});

test("back to Sent is a fresh ask, and Wants details keeps the quote", () => {
  const quoted = line("a", "declined", { premium: 900, answered_on: "2026-12-12", limits: "x", reason: "r" });
  const again = lineRow({ stage: "sent", sentOn: "2026-12-20" }, quoted, TODAY);
  assert.deepEqual(again.row, { stage: "sent", note: "", answered_on: null, premium: null, limits: "", deductible: "", leaves_out: "", valid_until: null, reason: "", sent_on: "2026-12-20" });
  const asked = lineRow({ stage: "details", sentOn: "2026-12-10", answeredOn: "2026-12-14" }, quoted, TODAY);
  assert.deepEqual(asked.row, { stage: "details", note: "", reason: "", sent_on: "2026-12-10", answered_on: "2026-12-14" });
});

test("a line that was sent cannot go back, and one never sent cannot be 'not taken'", () => {
  assert.ok(!stageChoices(line("a", "sent")).includes("ready"));
  assert.ok(stageChoices(line("a", "declined")).includes("sent"));
  assert.ok(!stageChoices(line("a", "ready")).includes("not_taken"));
  assert.equal(lineRow({ stage: "ready" }, line("a", "sent"), TODAY).field, "stage");
  assert.ok(WAITING.every((k) => asks(k).includes("sentOn")));
});

test("an answer keeps its day while it stands, and a new one starts from today", () => {
  const day = (stage, to, more = {}) => answerDay(line("a", stage, { answered_on: "2026-12-12", premium: 9, ...more }), to, TODAY);
  for (const [a, b] of [["quoted", "issued"], ["offered", "quoted"], ["declined", "declined"], ["details", "details"], ["not_taken", "quoted"]]) assert.equal(day(a, b), "2026-12-12", `${a} ${b}`);
  for (const [a, b] of [["quoted", "declined"], ["details", "quoted"], ["declined", "quoted"], ["not_taken", "declined"]]) assert.equal(day(a, b), TODAY, `${a} ${b}`);
  assert.equal(day("not_taken", "details", { premium: null }), "2026-12-12");
  assert.equal(day("not_taken", "quoted", { premium: null }), TODAY);
  assert.equal(day("sent", "quoted", { answered_on: null }), TODAY);
  assert.equal(day("quoted", "quoted", { answered_on: null }), "", "a day left blank is not made up later");
  assert.equal(day("not_taken", "details", { answered_on: null, premium: null }), TODAY);
  assert.ok(!stageChoices(line("a", "declined")).includes("not_taken"));
});

test("each mistake is named beside its field", () => {
  const sent = line("a", "sent");
  const bad = (form) => lineRow({ sentOn: "2026-12-10", ...form }, sent, TODAY).field;
  assert.equal(bad({ stage: "sent", sentOn: "" }), "sentOn");
  assert.equal(bad({ stage: "sent", sentOn: "2026-12-30" }), "sentOn");
  assert.equal(bad({ stage: "quoted", premium: "" }), "premium");
  assert.equal(bad({ stage: "quoted", premium: "about 4k" }), "premium");
  assert.equal(bad({ stage: "quoted", premium: "100000000" }), "premium");
  assert.equal(bad({ stage: "quoted", premium: "1", answeredOn: "2026-12-01" }), "answeredOn");
  assert.equal(bad({ stage: "declined", reason: " " }), "reason");
  assert.equal(lineRow({ stage: "not_taken", sentOn: "2026-12-20" }, line("a", "quoted", { premium: 1, answered_on: "2026-12-15" }), TODAY).field, "sentOn");
});

test("a save carries only what its stage asks", () => {
  const { row: r } = lineRow({ stage: "quoted", sentOn: "2026-12-10", answeredOn: "", premium: "$4,200.50", period: "yr", limits: " $1M ", deductible: "", leavesOut: "Flood", validUntil: "2027-01-15", reason: "ignored", note: "n" }, line("a", "sent"), TODAY);
  assert.deepEqual(r, { stage: "quoted", note: "n", reason: "", sent_on: "2026-12-10", answered_on: null, premium: 4200.5, premium_period: "yr", limits: "$1M", deductible: "", leaves_out: "Flood", valid_until: "2027-01-15" });
  assert.deepEqual(lineRow({ stage: "ready", note: "" }, line("a", "ready"), TODAY).row, { stage: "ready", note: "" });
});

test("the cover starts from what is missing, then from the policy on file", () => {
  assert.equal(suggestCover({ missing: ["Flood"], asset: { policies: [{ line: "Home" }] } }), "Flood");
  assert.equal(suggestCover({ missing: [], asset: { policies: [{ line: "Home" }] } }), "Home");
  assert.equal(suggestCover({ asset: { policies: [] } }), "");
  assert.equal(suggestCover({ missing: ["Flood", "Umbrella"], asset: {}, open: [{ cover: " flood" }] }), "Umbrella", "not one already being placed");
  assert.equal(suggestCover({ missing: ["Flood"], asset: { policies: [{ line: "Home" }] }, open: [{ cover: "Flood" }, { cover: "Home" }] }), "");
  assert.ok(coverError(" ") && coverError("x".repeat(121)) && !coverError("Flood"));
});

test("who can be added leaves out who is on it, and says who has approved you", () => {
  const r = (id, network) => ({ underwriter: { id, name: id }, company: { name: "Alder", network } });
  const got = candidates([r("u-a", "in"), r("u-b", "in")], [r("u-a", "in"), r("u-b", "in"), r("u-c", "none")], one(row("a", "sent")).lines);
  assert.deepEqual(got, { fits: [["u-b", "u-b, Alder (in network)"]], others: [["u-c", "u-c, Alder (not approved)"]] });
});

test("a bound line fills in the policy form, whatever the names hold", () => {
  const filled = (over) => { const p = one(row("a", "bound", { company_name: "Smith & Co = #1", ...over })), [path, query] = policyHref({ ...p, cover: over.cover || p.cover }, p.lines[0], "home", [{ name: "Smith & Co = #1", kind: "insurer" }]).split("?"); return [path, new URLSearchParams(query)]; };
  const [path, params] = filled({ premium: "4200.50", premium_period: "mo" });
  assert.deepEqual([path, params.get("asset"), params.get("quote")], ["#/desk/policy/new", "a", "a"]);
  assert.deepEqual(prefill(params), { line: "", carrier: "Smith & Co = #1", effective: "", renewal: "", premium: "4200.5", period: "mo" });
  assert.equal(filled({ cover: " umbrella" })[1].get("line"), "Umbrella");
  for (const cover of ["Flood", "Homeowners", "Personal liability", "other", "x".repeat(120)]) assert.equal(filled({ cover })[1].get("line"), null, "a name that is no kind of policy is left to the broker");
});

test("only a company listed as an insurer is filled in as the insurer", () => {
  const p = one(row("a", "bound", { company_name: "Alder" }));
  const carrier = (companies) => new URLSearchParams(policyHref(p, p.lines[0], "home", companies).split("?")[1]).get("carrier");
  assert.equal(carrier([{ name: "alder ", kind: "insurer" }]), "Alder");
  for (const companies of [[{ name: "Alder", kind: "wholesaler" }], [{ name: "Alder", kind: "mga" }], [{ name: "Birch", kind: "insurer" }], [], undefined]) assert.equal(carrier(companies), null);
});

test("days at a stage", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  assert.equal(agoText(Date.parse("2026-12-29T01:00:00Z"), now), "today");
  assert.equal(agoText(Date.parse("2026-12-28T01:00:00Z"), now), "1 day");
  assert.equal(agoText(Date.parse("2026-12-20T01:00:00Z"), now), "9 days");
});
