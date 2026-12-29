// desk/logic/policy-form.js — pure: what "Add a policy" and "Edit policy" offer, check
// and send. The database checks it all again (supabase, "desk_records").
import { ASSET_GROUPS } from "../../keep/logic/asset-kinds.js";
import { attrsInState } from "../../keep/logic/coverage-details.js";
import { ENTITY_TYPE_GROUPS, kindForType } from "../../keep/logic/entity-types.js";
import { statusIsEnded, statusIsStopped, statusText } from "../../keep/logic/policies.js";
import { outOfOrder } from "../../keep/logic/terms.js";
import { NAME_MAX, parseMoney } from "../../keep/logic/record-edit.js";
import { US_STATES } from "../../keep/logic/underwriting.js";
import { dollarsOf, isDay, readFacts } from "./policy-read.js";
import { TERRITORY } from "./territory.js";

export const OTHER = "other";
export const MAX = { line: 80, form: 80, carrier: 120, number: 40, insured: 200, name: NAME_MAX };

// The words the coverage lists and gap checks know (policies.js, coverage-details.js).
const BUSINESS = ["Business owner's policy (BOP)", "Commercial property", "General liability", "Workers' compensation", "Umbrella",
  "Professional liability (E&O)", "Cyber liability", "Employment practices liability", "Flood", "Windstorm", "Earthquake"];
const LINES = {
  home: ["Homeowners (HO-3)", "Condo (HO-6)", "Renters (HO-4)", "Dwelling", "Windstorm", "Flood (NFIP)", "Earthquake", "Umbrella"],
  auto: ["Personal auto", "Umbrella"],
  "commercial-auto": ["Commercial auto", "Umbrella"],
  watercraft: ["Watercraft", "Umbrella"],
  valuables: ["Scheduled personal property"],
  "commercial-space": BUSINESS, business: BUSINESS,
};
export const LINE_CHOICES = [...new Set(Object.values(LINES).flat())];
const linesFor = (type) => (Object.hasOwn(LINES, type) ? LINES[type] : ["General liability", "Umbrella"]);
// → [value, label] pairs for the picker
export const lineOptions = (type) => [["", "Choose the kind of policy"], ...linesFor(type).map((l) => [l, l]), [OTHER, "Another kind"]];
// A line on file → what the picker and the box beside it show.
export const lineParts = (line, type) => (!line ? { line: "", other: "" } : linesFor(type).includes(line) ? { line, other: "" } : { line: OTHER, other: line });

// ── The choices for a new asset and its owner ───────────────────────────────
export const KIND_GROUPS = ASSET_GROUPS.map((g) => [g.title, g.items.map((c) => [c.label, c.label])]);
const kindOf = (label) => ASSET_GROUPS.flatMap((g) => g.items).find((c) => c.label === label);
export const kindType = (label) => (kindOf(label) || { type: "" }).type;
export const OWNER_GROUPS = ENTITY_TYPE_GROUPS.map((g) => [g.category, g.types.map((t) => [t, t])]);
const ours = TERRITORY.map((t) => t.code);
export const STATE_OPTIONS = [["", "Choose the state"], ...[...US_STATES].sort((a, b) => ours.includes(b[0]) - ours.includes(a[0]))];

const text = (v) => String(v ?? "").trim();
const named = (v, words) => (text(v) ? "" : words);
const keep = (errors) => Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
const result = (errors, row) => ({ ok: !Object.keys(keep(errors)).length, errors: keep(errors), row });

export function newOwner({ type, name }) {
  return result({ type: type ? "" : "Choose what kind of owner this is.", name: named(name, "Type the owner's name.") },
    { kind: kindForType(type), name: text(name), subtype: type || null });
}
export function newAsset({ kind, name, value, state }) {
  const worth = parseMoney(value);
  return result({
    kind: kindOf(kind) ? "" : "Choose what kind of asset this is.", name: named(name, "Give the asset a name."),
    value: worth.ok && !(worth.value >= 1e12) ? "" : "Type the value as an amount, or leave it blank.", state: state ? "" : "Choose the state. The coverage list depends on it.",
  }, { type: kindType(kind), name: text(name), meta: kind, value: worth.value, attrs: attrsInState({}, state) });
}

// ── The policy ──────────────────────────────────────────────────────────────
// A year still half typed is a real date too: 0026, or 0202.
const isTermDay = (day) => isDay(day) && day >= "1900";
// The form's fields → the database's, with what is wrong beside each field.
function policyRow(typed) {
  const amount = dollarsOf(typed.premium), premium = text(typed.premium);
  const line = typed.line === OTHER ? text(typed.other) : typed.line;
  const dated = isTermDay(typed.effective) && isTermDay(typed.renewal);
  return result({
    line: typed.line ? "" : "Choose the kind of policy.", other: typed.line === OTHER ? named(typed.other, "Type the kind of policy.") : "",
    carrier: named(typed.carrier, "Type the insurer's name."),
    effective: isTermDay(typed.effective) ? "" : "Choose the start date.",
    renewal: !isTermDay(typed.renewal) ? "Choose the renewal date." : dated && typed.renewal <= typed.effective ? "The renewal date must be after the start date." : "",
    premium: premium && !(amount < 1e8 && amount != null) ? "Type the premium as an amount, such as $2,400." : "",
  }, {
    line, form: text(typed.form) || null, carrier: text(typed.carrier), number: text(typed.number) || null, named_insured: text(typed.insured) || null,
    effective_date: typed.effective || null, renewal_date: typed.renewal || null, auto_renew: Boolean(typed.autoRenew),
    premium_amount: premium ? amount : null, premium_period: (premium && typed.period) || null,
  });
}
export const newPolicy = policyRow;
// The next term of a policy: the same fields, starting after the term on file.
export function nextTerm(typed, policy) {
  const { errors, row } = policyRow(typed);
  if (!errors.effective && policy.effectiveDate && typed.effective <= policy.effectiveDate) errors.effective = "The new term must start after the one on file did.";
  return result(errors, row);
}
// The same, where only the dates and premium were given: the rest stays as it is.
export const termOnFile = (policy, { effective, renewal, premium, period }) => ({
  line: policy.line, form: policy.form || null, carrier: policy.carrier, number: null, named_insured: policy.namedInsured || null,
  effective_date: effective ?? policy.effectiveDate, renewal_date: renewal ?? policy.renewalDate, auto_renew: Boolean(policy.autoRenew),
  premium_amount: premium ?? policy.premiumAmount, premium_period: (premium ?? policy.premiumAmount) == null ? null : period || policy.premiumPeriod || "yr",
});

// What such a term still lacks, in words, or "".
export function termGap(row, policy) {
  if (!row.line || !row.carrier) return "This policy has no insurer or kind on file, so its next term can't be filed from here. Use Renew on the asset's page.";
  return row.renewal_date && row.renewal_date > row.effective_date && row.renewal_date > (policy.renewalDate || "") ? "" : "Set the renewal date to the day the next term ends.";
}

const ON_FILE = {
  line: "line", form: "form", carrier: "carrier", number: "number", status: "status", named_insured: "namedInsured", effective_date: "effectiveDate",
  renewal_date: "renewalDate", auto_renew: "autoRenew", premium_amount: "premiumAmount", premium_period: "premiumPeriod",
};
// What the broker changed, each with the value it replaces. The desk shows only the end
// of a number, so a blank one is kept; a date missing from the record may stay missing.
export function policyChanges(typed, policy) {
  const { errors, row } = policyRow(typed);
  if (!typed.effective && !policy.effectiveDate) delete errors.effective;
  if (!typed.renewal && !policy.renewalDate) delete errors.renewal;
  if (!errors.effective && typed.effective !== (policy.effectiveDate || "")) {
    const why = outOfOrder(policy, typed.effective);
    if (why) errors.effective = why;
  }
  const now = { ...row, status: typed.status || null };
  if (now.number === null) delete now.number;
  if (now.premium_amount === null) delete now.premium_period;
  const changes = {};
  for (const [column, value] of Object.entries(now)) {
    const was = policy[ON_FILE[column]] ?? null;
    const same = column === "auto_renew" ? Boolean(was) === value : typeof was === "string" ? was.trim() === (value ?? "").trim() : was === value;
    if (!same) changes[column] = { was, now: value };
  }
  // An amount means nothing without its period: a change to either is made over both.
  const pay = ["premium_amount", "premium_period"];
  if (pay.some((column) => changes[column])) for (const column of pay) {
    const was = policy[ON_FILE[column]] ?? null;
    changes[column] ||= { was, now: was };
  }
  return { ok: !Object.keys(errors).length, errors, changes };
}

// The word on file comes first when it is not one of ours, so opening the form never changes it.
const STATUSES = [["active", "Active"], ["cancelled", "Cancelled"], ["non-renewed", "Not renewed"], ["expired", "Expired"]];
export function statusOptions(status) {
  return STATUSES.some(([v]) => v === (status || "")) ? STATUSES : [[status || "", statusText(status) || "Not on file"], ...STATUSES];
}

// ── Starting the form ───────────────────────────────────────────────────────
// The same day so many months on, or that month's last. "" when the day is not one.
export function monthsAfter(day, months) {
  if (!isTermDay(day)) return "";
  const [y, m, d] = day.split("-").map(Number), last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10);
}
// A year on, which is how long most policies run.
export const yearAfter = (day) => monthsAfter(day, 12);
// How many months a term runs, by its dates on file; a year when they don't say, or are
// not whole months apart.
export function termMonths({ effectiveDate: from, renewalDate: to }) {
  if (!isTermDay(from) || !isTermDay(to)) return 12;
  const n = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  return n > 0 && monthsAfter(from, n) === to ? n : 12;
}
// A renewal that was cancelled, or not taken up, may have run for a while or never begun,
// which the records don't say, so the form asks first. One that expired ran its course. The new term then follows it, or takes its place after the one before.
export const mayNotHaveRun = (policy) => Boolean(statusIsEnded(policy.status) && !/^\s*expired\s*$/i.test(policy.status) && policy.previous);
export const termBefore = (policy, ran) => (!mayNotHaveRun(policy) || ran === "yes" ? policy : ran === "no" ? policy.previous : null);
// The next term, before anything is typed: it starts the day this one ends, or, when this
// one was cancelled, on a day only the broker knows. The premium is left blank, since last
// year's would pass for the new one. It runs as long as this one, a six-month policy too.
export function prefillRenewal(params, policy) {
  const said = prefill(params), months = termMonths(policy), effective = said.effective || (statusIsStopped(policy.status) ? "" : policy.renewalDate) || "";
  return {
    line: policy.line, carrier: said.carrier || policy.carrier, effective, renewal: isDay(text(params.get("renewal"))) ? said.renewal : monthsAfter(effective, months), months, autoRenew: policy.autoRenew,
    premium: said.premium, period: said.premium ? said.period : policy.premiumPeriod || "yr", insured: policy.namedInsured, form: policy.form,
  };
}
// What a link to the form may fill in: a quote that was accepted, for one.
export function prefill(params) {
  const get = (k, max) => text(params.get(k)).slice(0, max);
  const day = (k) => (isDay(get(k)) ? get(k) : "");
  const premium = get("premium", 20);
  return {
    line: get("line", MAX.line), carrier: get("carrier", MAX.carrier), effective: day("effective"), renewal: day("renewal") || yearAfter(day("effective")),
    premium: dollarsOf(premium) == null ? "" : premium, period: get("period") === "mo" ? "mo" : "yr",
  };
}

export const shown = (now, key) => text(key === "line" && now.line === OTHER ? now.other : now[key]);
// A PDF that was read → each field it fills in, and those it would have changed: what the
// broker typed stays. `now` is the form as it stands, `ours` what the last PDF put in it and
// `offered` the renewal date the form worked out: neither is the broker's word, so a second
// PDF replaces the first one's, or takes out ("") what it does not say itself.
export function fillFrom(facts, now, { ours = {}, offered = "" } = {}) {
  const said = readFacts(facts);
  const from = { line: facts.line, carrier: facts.insurer, number: facts.number, insured: facts.insured, effective: said.effective, renewal: said.renewal, premium: said.premium };
  const fill = {}, differs = [];
  for (const [key, value] of Object.entries(from)) {
    const mine = shown(now, key);
    if (mine && mine === ours[key] && (key !== "premium" || now.period === ours.period)) { fill[key] = text(value).slice(0, MAX[key] || 40); continue; }
    const same = key === "premium" ? dollarsOf(mine) === dollarsOf(value) && now.period === said.period : mine.toLowerCase() === text(value).toLowerCase();
    if (!text(value) || same) continue;
    const free = !mine || (key === "renewal" && mine === offered && !differs.includes("effective"));
    if (free) fill[key] = text(value).slice(0, MAX[key] || 40); else differs.push(key);
  }
  if (fill.premium) fill.period = said.period;
  return { fill, differs, note: said.note };
}
