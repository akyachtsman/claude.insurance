// logic/coverage-details.js — pure: every parameter an asset of this kind can be
// insured for, and what the policies on file say about each.
//
// content/coverage-parameters.json says what a parameter is, and a panel in
// content/coverage-panels/ says which ones a state has, in what order, with its own
// notes. A state's panel is complete on its own.
//
// Policies are free text, so a label counts only when the WHOLE of it is one of the
// parameter's known labels. Anything else is listed as typed under "other items",
// and a parameter nothing matched is "not on file", which is not "not covered".
// What the broker recorded for a parameter (policy.terms) outranks the policy's text.

import { NOT_COVERED, hasEnded, inForce } from "./analysis.js";
import { policyKind, policyPresentation } from "./policies.js";
import { limitAmounts } from "./standards.js";
import { US_STATES } from "./underwriting.js";

// The states with their own panel. Elsewhere the list is the plain one.
export const PANEL_STATES = ["CA", "FL"];
export const LISTED_TYPES = ["auto", "home"];
export const BANDS = ["top", "common", "specialized"];

// ── Which rows clients see ──────────────────────────────────────────────────
// The specialized band starts hidden. `choices` holds only what the brokerage
// changed from that: { "auto.mexico": true }.
export const startsShown = (band) => band !== "specialized";
export const isShown = (band, key, choices = {}) => (typeof choices[key] === "boolean" ? choices[key] : startsShown(band));
export function shownPanel(panel, choices) {
  return { ...panel, ...Object.fromEntries(BANDS.map((b) => [b, panel[b].filter((e) => isShown(b, e.key, choices))])) };
}

export const stateName = (code) => (US_STATES.find(([k]) => k === code) || [])[1] || "";

// ── Where the asset is ──────────────────────────────────────────────────────
// The client's own answer, else an address written on the asset ("Naples, FL").
const ENDS_IN_STATE = /,\s*([A-Za-z][A-Za-z ]*?)\.?(?:\s+\d{5}(?:-\d{4})?)?\s*$/;
export function assetState(asset) {
  const said = asset.attrs && asset.attrs.uw && asset.attrs.uw.state;
  if (stateName(said)) return said;
  for (const text of [asset.meta, ...(asset.facts || []), asset.name]) {
    for (const part of String(text || "").split(/[·|;]/)) {
      const [, word] = part.match(ENDS_IN_STATE) || [];
      const hit = word && US_STATES.find(([code, name]) => code === word || name.toLowerCase() === word.toLowerCase());
      if (hit) return hit[0];
    }
  }
  return "";
}

// `attrs` with the state answered; the other answers are kept.
export function attrsInState(attrs, code) {
  return { ...(attrs || {}), uw: { ...((attrs || {}).uw || {}), state: code } };
}

// ── What kind of asset it is ────────────────────────────────────────────────
const OWN = { auto: ["auto"], home: ["home", "dwelling", "condo", "renters"] };
const facet = (p) => policyPresentation(p).key;
const FAIR_PLAN = /\bfair plan\b/i;

function groupsOf(policy, type) {
  const line = policy.line || "", groups = [];
  // It fills in a home policy, so its lines are the home's own covers too.
  if (/difference in conditions|wrap-?\s?around/i.test(line)) return ["wraparound", "own"];
  if (/earthquake/i.test(line)) return ["earthquake"];
  if (FAIR_PLAN.test(`${policy.carrier || ""} ${line}`)) groups.push("fair-plan");
  if (OWN[type].includes(facet(policy)) || groups.length) groups.push("own");
  else groups.push(facet(policy));
  return groups;
}

const FORMS = { condo: "condo", "rental property": "landlord" };
export function homeForm(asset) {
  const listed = FORMS[String(asset.meta || "").split("·")[0].trim().toLowerCase()];
  if (listed) return listed;
  const keys = (asset.policies || []).filter((p) => !hasEnded(p)).map(facet);
  if (keys.includes("home")) return "owner";
  return keys.includes("condo") ? "condo" : keys.includes("renters") ? "renter" : keys.includes("dwelling") ? "landlord" : "owner";
}

const hasLoan = (asset) => [asset.meta, ...(asset.facts || [])].some((t) => /\b(financed|leased|loan|lease)\b/i.test(t || ""))
  || (asset.policies || []).some((p) => (p.interests || []).some(([who]) => /lienholder|loss payee|lessor|mortgagee/i.test(who || "")));

// ── Reading a policy's own words ────────────────────────────────────────────
const AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:k|mm?|million|thousand)?\b(?:\s*(?:\/|per|a)\s*(?:day|month|person|accident|occurrence|breakdown|trip)\b)?|\d+(?:\.\d+)?\s?%|\b\d+ (?:days?|months?)\b/gi;
const TURNED_DOWN = /\s(excluded|exclusion|declined|rejected|waived|not covered|not included|not carried)$/;

// One label, compared whole: case, punctuation, the coverage letter and the words
// that only frame a label ("coverage", "per person") make no difference.
export function normal(text) {
  let s = ` ${String(text || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")} `
    .replace(/ coverage [a-f] /g, " ").trim();
  for (let was = ""; was !== s;) {
    was = s;
    s = s.replace(/ (?:(?:per|each) (?:person|accident|occurrence|claim)|coverage|cover|endorsement|insurance|limit)$/, "");
  }
  return s;
}

// "Water backup $10K" → its label, its amount, and whether it takes the cover away.
function readEndorsement(text) {
  const found = [...text.matchAll(AMOUNT)];
  const last = found[found.length - 1];
  let value = found.length ? text.slice(found[0].index, last.index + last[0].length).trim() : "";
  if ((value.match(/\(/g) || []).length > (value.match(/\)/g) || []).length) value += ")";
  const words = text.replace(AMOUNT, " ").replace(/\b(?:up to|max|maximum)\b/gi, " ");
  return { label: normal(words), turnedDown: normal(` ${normal(words)}`.replace(TURNED_DOWN, "")), value };
}

// ── The broker's record, for the rest of the app ────────────────────────────
// The covers the coverage check, the minimums, "What if" and the policy page read
// from a policy's rows. A recorded one takes the place of what was typed, so no page
// contradicts another. The other parameters appear in the coverage list alone.
const CORE = ["home.dwelling", "home.personal_property", "home.liability", "home.flood", "home.water_backup", "auto.bi", "auto.pd", "auto.collision", "auto.comprehensive"];
export function withRecorded(policy, defs) {
  const terms = policy.terms || {};
  let { coverages, endorsements } = policy;
  for (const def of defs.filter((d) => CORE.includes(d.key) && terms[d.key])) {
    const { has, value } = terms[def.key];
    const known = [...def.labels, ...(def.policyLabels || [])].map(normal);
    const about = (c) => Boolean(c) && known.includes(normal(c.label));
    const typed = coverages.find(about);
    // The same amount as typed: that row stays, with the broker's advice beside it.
    if (has && typed && !isNothing(typed.limit || "") && (!value || def.value === "deductible" || sameAmount(value, typed.limit))) continue;
    const row = { label: (typed && typed.label) || def.name.replace(/ \(.*\)$/, ""), limit: !has ? "Not covered" : def.value === "deductible" ? "Included" : value || "Included" };
    const at = coverages.findIndex(about);
    coverages = coverages.filter((c) => !about(c));
    coverages.splice(at < 0 ? coverages.length : at, 0, row);
    endorsements = endorsements.filter((e) => typeof e !== "string" || !known.includes(readEndorsement(e).label));
  }
  return { ...policy, coverages, endorsements, typed: { coverages: policy.coverages, endorsements: policy.endorsements } };
}
const sameAmount = (a, b) => limitAmounts(a).length > 0 && String(limitAmounts(a)) === String(limitAmounts(b));

const isAmount = (text) => /\d/.test(text || "") || /^\s*none\s*$/i.test(text || "");
const NO_DEDUCTIBLE = /^\s*(?:\$?0+(?:\.0+)?|none)\s*$/i;
export const asDeductible = (text) => (NO_DEDUCTIBLE.test(text) ? "No deductible" : /deductible/i.test(text) ? text : `${text} deductible`);

// An amount of nothing is no cover, however it is typed.
const isNothing = (text) => NOT_COVERED.test(text) || /^\s*0+(?:\.0+)?\s?%\s*$/.test(text);

// Every line typed on a policy, each a coverage, an endorsement or a deductible.
function linesOf(policy) {
  return [
    ...(policy.coverages || []).filter(Boolean).map((c) => {
      const limit = String(c.limit || "").trim();
      return { from: "coverage", label: normal(c.label), value: limit, denied: isNothing(limit), text: [c.label, limit].filter(Boolean).join(": ") };
    }),
    ...(policy.endorsements || []).filter((e) => typeof e === "string").map((e) => {
      const read = readEndorsement(e);
      return { from: "endorsement", ...read, denied: read.value !== "" && isNothing(read.value), text: e };
    }),
    ...(policy.deductibles || []).filter(Array.isArray).map(([label, amount]) => ({
      from: "deductible", label: normal(String(label || "").replace(/(.)\s+deductible\s*$/i, "$1")), value: String(amount || "").trim(),
      text: `${label}${/deductible/i.test(label) ? "" : " deductible"}: ${amount}`,
    })),
  ];
}

// What one policy says about one parameter, or null when it says nothing.
function readPolicy(def, policy, lines, groups) {
  const own = groups.includes("own"), named = Boolean(def.policy) && groups.includes(def.policy);
  if (!own && !named) return null;
  const order = [...(own ? def.labels : []), ...(named ? def.policyLabels || [] : [])].map(normal);
  const deductibles = (def.deductibles || []).map(normal);
  const carried = [], denied = [], charged = [];
  for (const line of lines) {
    if (line.from === "deductible") {
      if (deductibles.includes(line.label) && isAmount(line.value)) charged.push(line);
    } else if (order.includes(line.label)) (line.denied ? denied : carried).push(line);
    else if (line.from === "endorsement" && order.includes(line.turnedDown)) denied.push(line);
  }
  // A separate policy is the cover itself, whatever its lines are called.
  const present = named && def.value !== "deductible";
  const wrongPlace = def.ownOnlyDenies && !named;
  const has = !wrongPlace && (carried.length > 0 || (def.value === "deductible" && charged.length > 0 && !denied.length) || (present && !denied.length));
  if (!has) return denied.length ? { policy, carries: false, value: "", used: denied } : null;
  const used = [...carried, ...charged, ...denied];

  const best = Math.min(...carried.map((l) => order.indexOf(l.label)));
  const values = carried.filter((l) => l.label === order[best] && l.value).map((l) => l.value);
  let value = values.join(" / ") || "Included";
  if (def.value === "deductible") value = charged.length ? asDeductible(charged[0].value) : values.some(isAmount) ? value : "Included";
  return { policy, carries: true, value, used };
}

const readable = (policy, type) => ({ policy, lines: linesOf(policy), groups: groupsOf(policy, type) });
// What the policy's own text says, before a broker has recorded anything.
export function textSays(def, policy, type) {
  const r = readable(policy, type);
  return readPolicy(def, policy, r.lines, r.groups);
}
// The policies this one is besides the home or car policy itself ("flood").
export function separateKinds(policy, type) {
  const groups = groupsOf(policy, type);
  return groups.includes("own") ? [] : groups;
}

function saysOf(def, { policy, lines, groups }) {
  const text = readPolicy(def, policy, lines, groups);
  const entry = (policy.terms || {})[def.key];
  if (!entry) return text;
  const value = !entry.has ? "" : !entry.value ? "Included" : def.value === "deductible" ? asDeductible(entry.value) : entry.value;
  return { policy, carries: entry.has, value, used: text ? text.used : [], recorded: true };
}

// Best first. Only a policy in force can say that a cover is absent, and that says
// more than a policy that has ended. One that may be running, or is about to, comes
// first: a home policy that leaves flood out says nothing about a flood policy.
const ORDER = ["carried", "pending", "unclear", "denied", "ended"];
function statusOf({ policy, carries }) {
  if (inForce(policy)) return carries ? "carried" : "denied";
  if (!carries) return null;
  return hasEnded(policy) ? "ended" : policyKind(policy) === "pending" ? "pending" : "unclear";
}

function readRow(def, entry, read) {
  const said = read.map((r) => ({ ...r, says: saysOf(def, r) })).filter((r) => r.says)
    .map((r) => ({ ...r.says, status: statusOf(r.says) })).filter((r) => r.status);
  const status = ORDER.find((s) => said.some((r) => r.status === s)) || "none";
  const best = said.filter((r) => r.status === status);
  // Where the cover is not in place, every policy that speaks of it is shown.
  const from = status === "carried" ? best : [...best, ...said.filter((r) => r.status !== status)];
  return {
    key: def.key, name: def.name, pays: def.pays, note: entry.note || "", source: entry.source || null, status,
    value: [...new Set(best.map((r) => r.value).filter(Boolean))].join(" and "),
    recorded: best.some((r) => r.recorded),
    from: from.map((r) => ({ policy: r.policy, text: r.used.map((l) => l.text), recorded: Boolean(r.recorded) })),
    used: said.flatMap((r) => r.used),
  };
}

// ── The list ────────────────────────────────────────────────────────────────
// Outside the panel states: what every panel has, with no state's notes. A row is
// on top only where every panel puts it there.
export function plainPanel(panels) {
  const [first, ...others] = panels;
  const band = (panel, key) => BANDS.find((b) => panel[b].some((e) => e.key === key));
  const out = { state: "", asset: first.asset, top: [], common: [], specialized: [] };
  for (const e of BANDS.flatMap((b) => first[b])) {
    const bands = [band(first, e.key), ...others.map((p) => band(p, e.key))];
    if (bands.includes(undefined)) continue;
    const at = bands.every((b) => b === "top") ? "top" : bands.includes("specialized") ? "specialized" : "common";
    out[at].push({ key: e.key, ...(e.topFor ? { topFor: e.topFor } : {}) });
  }
  return out;
}

// `defs` are the parameters of this kind of asset and `around` every policy of its
// owner, where an umbrella may be. Every row of `panel` is shown (shownPanel). → { bands: [{ id, rows }], counts, other }.
export function coverageDetails(asset, { defs, panel, around = [] }) {
  const policies = asset.policies || [];
  const all = [...policies, ...around.filter((p) => !policies.includes(p) && facet(p) === "umbrella")];
  const read = all.map((policy) => readable(policy, asset.type));
  const form = asset.type === "home" ? homeForm(asset) : "";
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const used = new Set();
  const applies = (def, row) => {
    if (row.recorded) return true;
    if (def.forms && !def.forms.includes(form)) return false;
    if (def.when === "found") return row.status !== "none";
    if (def.when === "loan") return row.status !== "none" || hasLoan(asset);
    if (def.when === "fair-plan") return row.status !== "none" || read.some((r) => r.groups.includes("fair-plan") && !hasEnded(r.policy));
    return true;
  };

  const bands = BANDS.map((id) => ({ id, rows: [] }));
  for (const id of BANDS) {
    for (const entry of panel[id]) {
      const def = byKey.get(entry.key);
      const row = readRow(def, entry, read);
      if (!applies(def, row)) continue;
      row.used.forEach((l) => used.add(l));
      delete row.used;
      bands.find((b) => b.id === ((entry.topFor || []).includes(form) ? "top" : id)).rows.push(row);
    }
  }
  const counts = { total: 0, carried: 0, denied: 0, pending: 0, unclear: 0, ended: 0, none: 0 };
  for (const row of bands.flatMap((b) => b.rows)) { counts.total += 1; counts[row.status] += 1; }

  // Nothing typed on a policy disappears because this list has no row for it.
  const other = read.filter((r) => policies.includes(r.policy) && !hasEnded(r.policy))
    .map((r) => ({ policy: r.policy, text: r.lines.filter((l) => !used.has(l)).map((l) => l.text) })).filter((o) => o.text.length);
  return { bands, counts, other };
}

// The words of a request about one row. `row` is one of coverageDetails' rows.
export function askAbout(row, asset) {
  const line = `${row.name}, for ${asset.name}`;
  const [subject, message] = row.status === "none" || row.status === "unclear"
    ? [`Do I have ${row.name}?`, `Could you check whether I have this cover: ${line}?\n\n${row.pays}\n\nMy records don't show it for certain.`]
    : [`Ask about ${row.name}`, `I'd like to know about this cover: ${line}.\n\n${row.pays}\n\nDoes it make sense for me, and what would it cost?`];
  return { subject: subject.slice(0, 200), message, context: `${row.name} · ${asset.name}`.slice(0, 300), policyId: row.from.length === 1 ? row.from[0].policy.id : null };
}
