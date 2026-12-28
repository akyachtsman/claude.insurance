// desk/logic/cover-entry.js — pure: the form a broker records one policy's cover
// in, and what is saved from it (policy.terms, one entry for each parameter).
import { BANDS, asDeductible, businessKind, formOf, isShown, listOf, rowsIn, separateKinds, suits, textSays, tickKey } from "../../keep/logic/coverage-details.js";

export const ANSWERS = { "": "Not recorded", yes: "On the policy", no: "Not on the policy" };

// ── What a broker types ─────────────────────────────────────────────────────
const UNITS = { k: 1e3, m: 1e6 };
const PLAIN = /^\$?\s?(\d[\d,]*(?:\.\d+)?)\s?([km])?$/i;
const dollars = (n) => `$${n.toLocaleString("en-US")}`;
function amount(text) {
  const [, digits, unit] = text.match(PLAIN) || [];
  return digits ? Number(digits.replace(/,/g, "")) * (unit ? UNITS[unit.toLowerCase()] : 1) : null;
}

// "300k" → "$300,000". "100/300" is how a pair of limits is written in thousands.
// Anything else stays as typed: "30 days", "2%", "Replacement cost".
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
export function typedValue(raw, def = {}) {
  const text = String(raw || "").replace(/\s+/g, " ").trim();
  // A fact is not money, so "7" is a symbol, "80" a percentage and "1/1/20" a date.
  if ((def.fact && def.value !== "deductible") || DATE.test(text)) return text;
  const parts = text.split("/").map((p) => p.trim());
  const amounts = parts.length <= 3 ? parts.map(amount) : [null];
  if (amounts.includes(null)) return text;
  const thousands = parts.length > 1 && parts.every((p) => /^\d{1,3}$/.test(p));
  return amounts.map((n) => dollars(thousands ? n * 1000 : n)).join(" / ");
}

export const VALUE_MAX = 120;
function mistake(def, value) {
  if (value.length > VALUE_MAX) return `Keep this under ${VALUE_MAX} characters.`;
  if (/\d{7}/.test(value)) return "Leave out account, loan and policy numbers.";
  if (def.value === "deductible") return def.fact && !value ? "Type the deductible, such as $1,000 or 2%." : "";
  return /^\$?0+(\.0+)?%?$/.test(value) ? `Choose “${ANSWERS.no}” instead of an amount of zero.` : "";
}

// ── The form's rows ─────────────────────────────────────────────────────────
// What the policy's own text suggests, for the broker to check before saving.
function suggestion(def, policy, type, defs) {
  const says = textSays(def, policy, type, defs);
  if (!says || (!says.carries && def.fact)) return null;
  const bare = says.value === asDeductible("0") ? "$0" : says.value === "Included" ? "" : says.value.replace(/ deductible$/i, "");
  // "Collision: $40,000" is what it pays, not the deductible.
  const other = def.value === "deductible" && !/deductible/i.test(says.value);
  const value = says.carries && !other ? typedValue(bare, def) : "";
  return { answer: says.carries ? "yes" : "no", value: mistake(def, value) ? "" : value, text: says.used.map((l) => l.text).join(" · ") };
}

// A business may hold its property and its liability on two policies, each asked about its own.
function partOf({ line = "" }) {
  if (businessKind(line) || /package|\bbop\b|business ?owner/i.test(line)) return "";
  return /liab/i.test(line) ? "liability" : /property|building|business income|interruption/i.test(line) ? "property" : "";
}

// The rows for one policy, in bands. A separate flood policy asks about flood only.
// → [{ band, rows: [{ def, note, shown, answer, value, recorded, from }] }]
export function entryBands(asset, policy, { defs, panel, choices = {} }) {
  const kinds = separateKinds(policy, asset.type);
  const byKey = new Map(defs.map((d) => [d.key, d]));
  // Said by every state's rows: a windstorm policy asks nothing of a panel without one.
  const named = defs.some((d) => d.policy && kinds.includes(d.policy));
  const form = formOf(asset), part = listOf(asset.type) === "business" ? partOf(policy) : "";
  const terms = policy.terms || {};
  const asked = (def) => terms[def.key] || (named ? kinds.includes(def.policy)
    : (suits(def, form) && !def.apart && (!part || !def.part || def.part === part)) || Boolean(suggestion(def, policy, asset.type, defs)));
  return BANDS.map((band) => ({
    band,
    rows: rowsIn(panel, band).map((e) => ({ e, def: byKey.get(e.key) })).filter(({ def }) => asked(def)).map(({ e, def }) => {
      const saved = terms[def.key];
      const hint = saved ? null : suggestion(def, policy, asset.type, defs);
      return {
        def, note: e.note || "", shown: isShown(band, tickKey(asset.type, def.key), choices), recorded: Boolean(saved),
        answer: saved ? (saved.has ? "yes" : "no") : hint ? hint.answer : "",
        value: saved ? saved.value : hint ? hint.value : "",
        from: hint ? hint.text : "",
      };
    }),
  })).filter((b) => b.rows.length);
}

// "The rest are not on the policy" leaves alone what may not be a gap: a fact such as
// the deductible, and a row that applies only to some assets.
export const mayMarkRest = (def) => !def.fact && !def.when;

// ── What is saved ───────────────────────────────────────────────────────────
// `answers` is { key: { answer, value } } for the rows on screen. What was recorded
// for any other key is kept.
export function termsFrom(defs, answers, before = {}) {
  const terms = { ...before }, errors = {};
  for (const def of defs) {
    const a = answers[def.key];
    if (!a) continue;
    delete terms[def.key];
    if (!a.answer) continue;
    const has = a.answer === "yes", value = has ? typedValue(a.value, def) : "";
    const wrong = has ? mistake(def, value) : "";
    if (wrong) errors[def.key] = wrong;
    terms[def.key] = { has, value };
  }
  return { ok: !Object.keys(errors).length, terms, errors };
}
