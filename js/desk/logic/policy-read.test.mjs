import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isoDay } from "../../keep/logic/days.js";
import { PDF_MAX, dollarsOf, doubts, factsToSave, fileProblem, readFacts, readRow, refusalText, startsEarly, differ, withoutPdf, wrongDocument } from "./policy-read.js";
import * as fn from "../../../supabase/functions/policy-read/handler.ts";

const policy = { number: "…6789", carrier: "Example Mutual Insurance Co.", effectiveDate: "2026-01-05", renewalDate: "2027-01-05", premiumAmount: 2100, premiumPeriod: "yr" };
const file = { effective: "2026-01-05", renewal: "2027-01-05", premium: "2100", period: "yr" };
const facts = { insurer: "EXAMPLE MUTUAL", insured: "Pat Example", item: "1 Test Way", last4: "6789", effective: "2099-01-05", renewal: "2100-01-05", premium: "$2,410.00", premiumFor: "term", page: 1 };

test("the page and the function agree on the limits, and every refusal has words", () => {
  assert.equal(PDF_MAX, fn.PDF_MAX);
  assert.match(refusalText("hourly"), new RegExp(`\\b${fn.HOURLY_CAP} PDFs`));
  const src = readFileSync(new URL("../../../supabase/functions/policy-read/handler.ts", import.meta.url), "utf8");
  const reasons = new Set([...src.matchAll(/(?:refuse|releaseAnd)\("(\w+)"\)|\? "(\w+)" : "unavailable"/g)].map((m) => m[1] || m[2]));
  assert.ok(reasons.size >= 9, [...reasons].join());
  for (const r of reasons) if (!["unavailable", "invalid", "not_yours"].includes(r)) assert.notEqual(refusalText(r), refusalText("unavailable"), r);
  assert.equal(refusalText("constructor"), refusalText("unavailable"));
});

test("a file is a PDF by its contents", () => {
  assert.equal(fileProblem({ name: "dec.pdf", size: 9 }, "%PDF-1.7"), "");
  assert.match(fileProblem({ name: "menu.pdf", size: 9 }, "PK"), /menu\.pdf is not a PDF/);
  assert.match(fileProblem({ name: "all.pdf", size: PDF_MAX + 1 }, "%PDF-1.7"), /larger than 8 MB/);
});

test("a row says where it was read, and what it replaces", () => {
  const row = { answer: "covered", value: "700000", page: 2, quote: "Coverage A $700,000" };
  assert.deepEqual(readRow(row, { answer: "", value: "" }), { answer: "yes", value: "$700,000", from: "Read from the PDF, page 2: “Coverage A $700,000”", was: null });
  assert.equal(readRow(row, { answer: "yes", value: "700k" }).was, null, "the same amount, typed another way");
  assert.deepEqual(readRow(row, { answer: "yes", value: "$650,000" }).was, { answer: "yes", value: "$650,000" });
  assert.deepEqual(readRow(row, { answer: "no", value: "" }).was, { answer: "no", value: "" });
  assert.deepEqual(readRow({ answer: "excluded", value: "", page: 0, quote: "" }, { answer: "no", value: "" }), { answer: "no", value: "", from: "Read from the PDF", was: null });
  assert.equal(readRow({ answer: "covered", value: "2020", page: 1, quote: "" }, { answer: "", value: "" }, { fact: true }).value, "2020", "a year is not an amount");
});

test("a premium is kept by the year or the month", () => {
  const of = (f) => { const { premium, period } = readFacts({ ...facts, ...f }); return [premium, period]; };
  assert.deepEqual(of({}), ["2410", "yr"]);
  assert.deepEqual(of({ premium: "$900", renewal: "2099-07-05" }), ["1800", "yr"]);
  assert.match(readFacts({ ...facts, premium: "$900", renewal: "2099-07-05" }).note, /\$900 for 6 months/);
  assert.deepEqual(of({ premium: "210.50", premiumFor: "month" }), ["210.5", "mo"]);
  assert.deepEqual(of({ effective: "" }), ["", ""], "a term with no dates is not guessed");
  assert.match(readFacts({ ...facts, effective: "" }).note, /not clearly for how long/);
  assert.deepEqual(of({ premium: "see billing" }), ["", ""]);
  assert.deepEqual(["$1,234.50", "1234", "1,23", "", null, "$1 / $2"].map(dollarsOf), [1234.5, 1234, null, null, null, null]);
});

test("only what changed is saved, and nothing on file is blanked", () => {
  const save = (t) => factsToSave({ ...file, ...t }, policy);
  assert.deepEqual(save({}), { ok: true, errors: {}, facts: { effective: null, renewal: null, premium: null, period: null } });
  assert.deepEqual(save({ premium: "$2,100" }).facts.premium, null);
  assert.deepEqual(save({ effective: "2027-01-05", renewal: "2028-01-05", premium: "$2,410" }).facts, { effective: "2027-01-05", renewal: "2028-01-05", premium: 2410, period: "yr" });
  assert.deepEqual(save({ period: "mo" }).facts, { effective: null, renewal: null, premium: null, period: "mo" });
  assert.deepEqual(Object.keys(save({ effective: "", renewal: "", premium: "" }).errors), ["effective", "renewal", "premium"]);
  assert.ok(save({ effective: "2027-06-01" }).errors.renewal);
  assert.ok(save({ premium: "about 2k" }).errors.premium);
  // Nothing on file and nothing typed is not a mistake, nor is a wrong pair of dates left as it was.
  const bare = { ...policy, effectiveDate: null, renewalDate: null, premiumAmount: null, premiumPeriod: null };
  assert.deepEqual(factsToSave({ effective: "", renewal: "", premium: "", period: "mo" }, bare), { ok: true, errors: {}, facts: { effective: null, renewal: null, premium: null, period: null } });
  assert.equal(factsToSave({ ...file, renewal: "2025-01-05" }, { ...policy, renewalDate: "2025-01-05" }).ok, true);
});

test("a term that has not begun does not quietly replace the one in force", () => {
  const early = (effective, on = {}) => startsEarly({ effective }, { ...policy, status: "active", effectiveInDays: -356, renewalInDays: 9, ...on }, "2026-12-27");
  assert.equal(early("2027-01-05"), "2027-01-05");
  assert.equal(early("2026-12-27"), "", "it starts today");
  assert.equal(early("2026-01-05"), "", "the term on file, unchanged");
  assert.equal(early("2027-01-05", { renewalInDays: 0 }), "", "the old term has ended");
  assert.equal(early("2027-02-05", { effectiveInDays: 9, renewalInDays: 374 }), "", "the term on file has not begun either");
  assert.equal(early("2027-01-05", { renewalInDays: null }), "", "no term is on file");
  assert.equal(early("2027-01-05", { status: "cancelled" }), "", "the old term was cancelled");
});

test("the wrong document is questioned, the right one is not", () => {
  const say = (r = {}, f = {}) => doubts({ kind: "policy", rows: [{}], ...r, facts: { ...facts, ...f } }, policy);
  assert.deepEqual(say(), []);
  assert.match(say({ kind: "quote" })[0], /A quote is not cover/);
  assert.match(say({}, { last4: "1111" })[0], /ends in 1111, and this policy's ends in 6789/);
  assert.match(say({}, { insurer: "Other Casualty" })[0], /Its insurer is Other Casualty/);
  assert.match(say({}, { renewal: "2020-01-05" })[0], /already ended/);
  const today = new Date(), day = (n) => isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  assert.match(say({}, { renewal: day(-1) })[0], /already ended/);
  assert.deepEqual([say({}, { renewal: day(0) }), say({}, { renewal: day(1) })], [[], []], "it runs until its last day");
  assert.match(say({ rows: [] })[0], /No row could be answered/);
  assert.deepEqual(doubts({ kind: "policy", rows: [{}], facts }, { number: null, carrier: "" }), []);
});

test("taking a PDF out keeps what the broker changed, with the field that gives it its meaning", () => {
  const after = { effective: "2099-01-05", renewal: "2100-01-05", premium: "200", period: "mo" };
  const left = (typed) => withoutPdf({ ...after, ...typed }, { before: file, after });
  assert.deepEqual(left({}), file);
  assert.deepEqual(left({ premium: "210" }), { ...file, premium: "210", period: "mo" });
  assert.deepEqual(left({ effective: "2099-02-01" }), { ...file, effective: "2099-02-01", renewal: "2100-01-05" });
});

test("a second file of the same policy adds to a questioned one, and one of another policy does not", () => {
  const file = (over = {}, kind = "policy") => ({ kind, rows: [{}], facts: { ...facts, last4: "1111", ...over } });
  const blank = { insurer: "", last4: "", effective: "", renewal: "" };
  assert.equal(differ(file(), file()), false);
  assert.equal(differ(file(), file(blank)), false, "endorsements that name nothing");
  assert.equal(differ(file(blank, "other"), file()), false);
  assert.equal(differ(file({ insurer: "Example Mutual Insurance Company" }), file()), false);
  assert.equal(differ(file(), file({ last4: "6789" })), true);
  assert.equal(differ(file(), file({ insurer: "Other Casualty" })), true);
  assert.equal(differ(file(), file({ renewal: "2101-01-05" })), true, "another term");
  assert.equal(differ(file({}, "quote"), file()), true);
  assert.deepEqual(wrongDocument(doubts({ kind: "policy", rows: [], facts }, policy)), [], "little in it is not the wrong document");
});
