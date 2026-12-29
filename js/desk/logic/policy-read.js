// desk/logic/policy-read.js — pure: what the Record cover form does with a policy PDF
// that Claude has read (supabase/functions/policy-read), and the policy's dates and
// premium, which a broker can correct with or without a PDF.
import { isoDay } from "../../keep/logic/days.js";
import { renews } from "../../keep/logic/policies.js";
import { outOfOrder } from "../../keep/logic/terms.js";
import { typedValue } from "./cover-entry.js";

// The function enforces the same limit.
export const PDF_MAX = 8 * 1024 * 1024;

// `head` is the start of the file, as text: a PDF is one by its contents, not its name.
export function fileProblem({ name, size }, head) {
  if (!head.startsWith("%PDF-")) return `${name} is not a PDF. Save it as a PDF first.`;
  if (size > PDF_MAX) return `${name} is larger than 8 MB. Save only the declarations pages.`;
  return "";
}

const REFUSED = {
  too_big: "This file is too large to read. Save only the declarations pages, up to 8 MB.",
  too_long: "This file is too long to read. Save only the declarations pages, about 25 at most.",
  not_pdf: "This file is not a PDF. Save it as a PDF first.",
  unreadable: "This PDF could not be opened. It may be damaged or locked with a password.",
  hourly: "You have read 10 PDFs in the last hour, which is the limit. Try again later, or type the answers in.",
  daily: "Today's limit for reading PDFs is used up. Try again tomorrow, or type the answers in.",
  incomplete: "Claude did not finish reading this file. Try again with fewer pages, or type the answers in.",
};
export const refusalText = (reason) => (Object.hasOwn(REFUSED, reason) ? REFUSED[reason] : "Reading a PDF is not available right now. You can still type the answers in.");

// ── The rows ────────────────────────────────────────────────────────────────
const fromText = ({ page, quote }) => `Read from the PDF${page ? `, page ${page}` : ""}${quote ? `: “${quote}”` : ""}`;

// One row of the form and what the PDF says about it. `was` is the answer it replaces,
// when that was a different one.
// → { answer, value, from, was: { answer, value } | null }
export function readRow(row, now, def) {
  const answer = row.answer === "excluded" ? "no" : "yes";
  const value = answer === "yes" ? typedValue(row.value, def) : "";
  const same = now.answer === answer && (answer === "no" || typedValue(now.value, def) === value);
  return { answer, value, from: fromText(row), was: now.answer && !same ? { answer: now.answer, value: now.value } : null };
}

// ── Dates and premium ───────────────────────────────────────────────────────
export const PERIODS = { yr: "a year", mo: "a month" };
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
function months(from, to) {
  if (!isDay(from) || !isDay(to)) return 0;
  const [y1, m1, d1] = from.split("-").map(Number), [y2, m2, d2] = to.split("-").map(Number);
  return Math.abs(d1 - d2) <= 3 ? (y2 - y1) * 12 + (m2 - m1) : 0;
}
// "$2,410.00" → 2410; null when it is not one plain amount.
export function dollarsOf(text) {
  const m = String(text ?? "").trim().match(/^\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/);
  return m ? Number(m[1].replace(/,/g, "") + (m[2] || "")) : null;
}

// What the PDF says about the dates and premium, in the form's own terms. A premium is
// kept by the year or the month, so one for a six-month term is written out by the year.
// → { effective, renewal, premium, period, note }, "" for what it does not say
export function readFacts(facts) {
  const out = { effective: facts.effective, renewal: facts.renewal, premium: "", period: "", note: "" };
  const amount = dollarsOf(facts.premium), term = months(facts.effective, facts.renewal);
  if (amount == null) return out;
  if (facts.premiumFor === "month") return { ...out, premium: String(amount), period: "mo" };
  if (facts.premiumFor === "year" || (facts.premiumFor === "term" && term === 12)) return { ...out, premium: String(amount), period: "yr" };
  if (facts.premiumFor === "term" && term > 0 && term < 12) {
    const yearly = Math.round((amount * 1200) / term) / 100;
    return { ...out, premium: String(yearly), period: "yr", note: `The PDF shows ${facts.premium} for ${term} ${term === 1 ? "month" : "months"}.` };
  }
  return { ...out, note: `The PDF shows a premium of ${facts.premium}, but not clearly for how long. Type it in.` };
}

// What is on file, as the form's fields hold it.
export const factsOnFile = (policy) => ({
  effective: policy.effectiveDate || "", renewal: policy.renewalDate || "",
  premium: policy.premiumAmount == null ? "" : String(policy.premiumAmount), period: policy.premiumPeriod || "yr",
});

// The fields → what to save. A field left as it was is null, which the database leaves
// alone; one that is on file cannot be blanked.
export function factsToSave(typed, policy) {
  const file = factsOnFile(policy), errors = {};
  const premium = dollarsOf(typed.premium);
  if (typed.effective !== file.effective && !isDay(typed.effective)) errors.effective = "Choose the start date.";
  // The dates of a later term are not a mistake: they are filed as the next one.
  else if (typed.effective !== file.effective && !isLaterTerm(typed, policy) && outOfOrder(policy, typed.effective)) errors.effective = outOfOrder(policy, typed.effective);
  if (typed.renewal !== file.renewal && !isDay(typed.renewal)) errors.renewal = "Choose the renewal date.";
  const moved = typed.effective !== file.effective || typed.renewal !== file.renewal;
  if (moved && !errors.effective && !errors.renewal && typed.effective && typed.renewal && typed.renewal <= typed.effective) errors.renewal = "The renewal date must be after the start date.";
  if (typed.premium !== file.premium && (premium == null || premium >= 1e8)) errors.premium = "Type the premium as an amount, such as $2,400.";
  const newPremium = !errors.premium && premium != null && premium !== policy.premiumAmount;
  return {
    ok: !Object.keys(errors).length, errors,
    facts: {
      effective: typed.effective !== file.effective ? typed.effective : null,
      renewal: typed.renewal !== file.renewal ? typed.renewal : null,
      premium: newPremium ? premium : null,
      period: premium != null && (newPremium || typed.period !== file.period) ? typed.period : null,
    },
  };
}

// Saving next year's term over this year's early takes this year's away: every page then
// says the cover has not started. → the new start date when that would happen, or ""
export function startsEarly(typed, policy, today = isoDay(new Date())) {
  return renews(policy) && isDay(typed.effective) && typed.effective > today ? typed.effective : "";
}

// Are these the dates of a later term than the one on file, and not a correction of it? A
// renewal starts about when the old term ends; with no end on file, most of a year on.
const DAY = 86_400_000;
export function isLaterTerm({ effective }, policy) {
  const { effectiveDate: from, renewalDate: to } = policy;
  if (!isDay(effective) || (from && effective <= from)) return false;
  const after = (day) => (Date.parse(effective) - Date.parse(day)) / DAY;
  return isDay(to || "") ? after(to) >= -31 : isDay(from || "") && after(from) >= 300;
}

// ── Is it the right document? ───────────────────────────────────────────────
const COMMON = new Set("the insurance company co corp corporation inc ins group of and mutual casualty property exchange".split(" "));
const plain = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !COMMON.has(w)).join(" ");
const tail = (s) => String(s || "").replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();

const otherNumber = (facts, policy) => { const a = tail(facts.last4), b = tail(policy.number); return a.length === 4 && b.length === 4 && a !== b; };
const otherInsurer = (facts, policy) => { const a = plain(facts.insurer), b = plain(policy.carrier); return Boolean(a && b) && !a.includes(b) && !b.includes(a); };
// A renewal with another insurer or number, neither of which Record cover can file.
export const needsRenewForm = (facts, policy) => otherNumber(facts, policy) || otherInsurer(facts, policy);

// → sentences for the broker, the most serious first
export function doubts(reading, policy, asked = true) {
  const { kind, facts, rows } = reading, out = [];
  if (kind === "quote") out.push("This looks like a quote or an application, not a policy in force. A quote is not cover.");
  if (kind === "certificate") out.push("This looks like a certificate or an ID card, which leaves out most of what a policy says.");
  if (kind === "other") out.push("This does not look like a policy.");
  if (otherNumber(facts, policy)) out.push(`Its policy number ends in ${tail(facts.last4)}, and this policy's ends in ${tail(policy.number)}. It may be a different policy, or a renewal with a new number.`);
  if (otherInsurer(facts, policy)) out.push(`Its insurer is ${facts.insurer}, and this policy's is ${policy.carrier}.`);
  if (facts.renewal && facts.renewal < isoDay(new Date())) out.push("Its term has already ended.");
  if (asked && !rows.length) out.push("No row could be answered from it.");
  return out;
}
export const madeOutTo = ({ insured, item }) => [insured, item].filter(Boolean).join(", ");
