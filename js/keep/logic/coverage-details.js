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
import { usd } from "./format.js";
import { policyKind, policyPresentation } from "./policies.js";
import { CONTEXT_MAX, SUBJECT_MAX } from "./requests.js";
import { limitAmounts } from "./standards.js";
import { US_STATES, stateName } from "./underwriting.js";

// The states with their own panel. Elsewhere the list is the plain one.
export const PANEL_STATES = ["CA", "FL"];
export const LISTED_TYPES = ["auto", "home", "business", "commercial-space", "commercial-auto", "watercraft", "valuables", "other"];
// The parameters of a kind of asset, by the first word of their keys. A business and its
// premises share one list, and a broker ticks its rows apart for each.
const LIST = { "commercial-space": "business", "commercial-auto": "fleet", watercraft: "boat", other: "land" };
export const listOf = (type) => LIST[type] || type;
// "Other" is land, or anything else at all, which no list can speak for.
const LAND = /\b(?:land|lot|lots|acres?|acreage|parcel)\b/i;
export const isListed = (asset) => LISTED_TYPES.includes(asset.type) && (asset.type !== "other" || LAND.test(`${asset.meta || ""} ${asset.name || ""}`));
export const tickKey = (type, key) => (type === "commercial-space" ? key.replace(/^business\./, "property.") : key);
// "company" is what covers the business rather than the asset; most panels have none.
export const BANDS = ["top", "common", "company", "specialized"];
const BAND_TITLE = { top: "Most popular", common: "Common options", specialized: "Specialized options" };
export const bandTitle = (band, type) => BAND_TITLE[band] || `Covers your business, not this ${type === "commercial-auto" ? "vehicle" : "property"}`;
// `name` is our own plain title and `official` the name policies use. One marked
// `unconfirmed` was never checked against a published policy or a state source.
export const officialName = (def) => `${def.unconfirmed ? "Commonly called" : "Official name"}: ${def.official}`;
export const rowsIn = (panel, band) => panel[band] || [];

// ── Which rows clients see ──────────────────────────────────────────────────
// The specialized band starts hidden. `choices` holds only what the brokerage
// changed from that: { "auto.mexico": true }.
export const startsShown = (band) => band !== "specialized";
export const isShown = (band, key, choices = {}) => (typeof choices[key] === "boolean" ? choices[key] : startsShown(band));
export function shownPanel(panel, choices) {
  return { ...panel, ...Object.fromEntries(BANDS.map((b) => [b, rowsIn(panel, b).filter((e) => isShown(b, tickKey(panel.asset, e.key), choices))])) };
}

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
const OWN = {
  auto: ["auto"], home: ["home", "dwelling", "condo", "renters"], fleet: ["commercial-auto", "auto"],
  boat: ["watercraft", "other"], valuables: ["valuables", "other"], land: ["home", "dwelling", "liability", "other"],
};
const facet = (p) => policyPresentation(p).key;
const FAIR_PLAN = /\bfair plan\b/i;

// The separate policies a business buys, by the words of the policy's line; first match
// wins. "" is its package, property or general liability policy.
const BUSINESS_KINDS = [
  [/earthquake/i, "earthquake"], [/flood/i, "flood"], [/wind|\bhail\b/i, "windstorm"], [/worker|comp\b/i, "workers"],
  [/umbrella|excess liab/i, "umbrella"], [/cyber|data breach/i, "cyber"], [/employment prac|\bepli?\b/i, "employment"],
  [/director|\bd&o\b|management liab/i, "directors"], [/errors|omission|\be&o\b|professional|malpractice/i, "professional"],
  [/liquor/i, "liquor"], [/crime|fidelity|dishonesty/i, "crime"], [/pollution|environmental/i, "pollution"],
  [/builder'?s'? risk|course of construction|installation/i, "construction"], [/\bauto\b|vehicle|truck/i, "auto"],
  [/inland marine|\btools\b|^(?!.*equipment breakdown).*equipment/i, "equipment"],
];
export const businessKind = (line) => (BUSINESS_KINDS.find(([words]) => words.test(line || "")) || [])[1] || "";
// Policies that follow the company, so one filed with another of its assets counts. The
// owner's personal car or umbrella policy is not the company's.
const COMPANY_WIDE = ["workers", "umbrella", "cyber", "employment", "directors", "professional", "crime", "auto"];
const isCompanys = (line) => COMPANY_WIDE.includes(businessKind(line)) && !/\bpersonal\b/i.test(line)
  && (businessKind(line) !== "auto" || /commercial|business|truck|fleet|hired/i.test(line));
const followsOwner = (policy, type) => (listOf(type) === "business" ? isCompanys(policy.line || "") : facet(policy) === "umbrella");

const isCargo = (line) => /\bcargo\b/i.test(line) && !/\bauto\b/i.test(line);

function groupsOf(policy, type) {
  const line = policy.line || "", groups = [];
  if (listOf(type) === "business") return [businessKind(line) || "own"];
  if (listOf(type) === "fleet" && isCargo(line)) return ["cargo"];
  // It fills in a home policy, so its lines are the home's own covers too.
  if (/difference in conditions|wrap-?\s?around/i.test(line)) return ["wraparound", "own"];
  if (/earthquake/i.test(line)) return ["earthquake"];
  if (FAIR_PLAN.test(`${policy.carrier || ""} ${line}`)) groups.push("fair-plan");
  if (OWN[listOf(type)].includes(facet(policy)) || groups.length) groups.push("own");
  else groups.push(facet(policy));
  return groups;
}

// One that ended says less than its next term, which is still to start.
const withNext = (policies) => policies.flatMap((p) => (hasEnded(p) && p.next ? [p, p.next] : [p]));
const FORMS = { condo: "condo", "rental property": "landlord" };
export function homeForm(asset) {
  const listed = FORMS[String(asset.meta || "").split("·")[0].trim().toLowerCase()];
  if (listed) return listed;
  const keys = withNext(asset.policies || []).filter((p) => !hasEnded(p)).map(facet);
  if (keys.includes("home")) return "owner";
  return keys.includes("condo") ? "condo" : keys.includes("renters") ? "renter" : keys.includes("dwelling") ? "landlord" : "owner";
}

// Whether a business owns or leases its space, where its own words say so.
const wordsOf = (asset) => [asset.name, asset.meta, ...(asset.facts || [])].join(" · ");
function businessForm(asset) {
  const words = wordsOf(asset);
  if (/^commercial equipment/i.test(asset.meta || "")) return "equipment";
  if (/\b(leased|leases|lease|rented|renting|tenant)\b/i.test(words)) return "leased";
  return /\bowned\b|\bowner.occupied\b/i.test(words) || /^commercial property/i.test(asset.meta || "") ? "owned" : "";
}
export const formOf = (asset) => (asset.type === "home" ? homeForm(asset) : listOf(asset.type) === "business" ? businessForm(asset) : "");
// A row for owners is left off a tenant's list. Where a business has not said, it stays.
export const suits = (def, form) => !def.forms || !form || def.forms.includes(form);
const servesFood = (asset) => (((asset.attrs || {}).uw || {}).traits || []).includes("cooking")
  || /restaurant|caf[eé]\b|coffee|bakery|\bbar\b|tavern|brewery|winery|catering|kitchen|food|grocery|convenience|hotel|nightclub/i.test(wordsOf(asset));
const noStaff = (asset) => (asset.attrs || {}).employees === 0;

const hasLoan = (asset) => [asset.meta, ...(asset.facts || [])].some((t) => /\b(financed|leased|loan|lease)\b/i.test(t || ""))
  || (asset.policies || []).some((p) => (p.interests || []).some(([who]) => /lienholder|loss payee|lessor|mortgagee/i.test(who || "")));

// ── Reading a policy's own words ────────────────────────────────────────────
const AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:k|mm?|million|thousand)?\b(?:\s*(?:\/|per|a)\s*(?:day|month|person|accident|occurrence|breakdown|trip)\b)?|\d+(?:\.\d+)?\s?%|\b\d+ (?:days?|months?)\b/gi;
const TURNED_DOWN = /^\s*(?:excludes|excluding|exclusion of)\s|\s(?:is )?(?:excluded|exclusion|declined|rejected|waived|not covered|not included|not carried)$/;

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

const deductibleLabel = (label) => normal(String(label || "").replace(/(.)\s+deductible\s*$/i, "$1"));

// "Water backup $10K" → its label, its amount, and whether it takes the cover away.
function readEndorsement(text) {
  const found = [...text.matchAll(AMOUNT)];
  const last = found[found.length - 1];
  let value = found.length ? text.slice(found[0].index, last.index + last[0].length).trim() : "";
  if ((value.match(/\(/g) || []).length > (value.match(/\)/g) || []).length) value += ")";
  const words = text.replace(AMOUNT, " ").replace(/\b(?:up to|max|maximum)\b/gi, " ");
  return { label: normal(words), turnedDown: normal(` ${normal(words)}`.replace(TURNED_DOWN, "")), value };
}

// The labels that count as `def` on a policy of these groups, best first: a flood
// policy's "Dwelling" is flood cover, a home policy's is not.
function labelsFor(def, groups) {
  return [...(groups.includes("own") ? def.labels : []), ...(def.policy && groups.includes(def.policy) ? def.policyLabels || [] : [])].map(normal);
}

// ── The broker's record, for the rest of the app ────────────────────────────
// The coverage check, the minimums, "What if" and the policy page read a policy's rows.
// A recorded answer takes the place of what was typed, so no page contradicts another.
// The covers those pages look for by name get a row even where none was typed.
// `defs` are the parameters of the asset's own type: "Liability" means one thing on a
// home policy and another on a car's.
const CORE = ["fleet.liability", "fleet.collision", "fleet.comprehensive", "boat.hull", "boat.liability", "valuables.scheduled", "business.liability", "business.contents", "business.building", "business.income", "business.cyber", "home.dwelling", "home.personal_property", "home.liability", "home.flood", "home.earthquake", "home.water_backup", "auto.bi", "auto.pd", "auto.collision", "auto.comprehensive"];
const CORE_DEDUCTIBLES = { "business.deductible": "Property", "business.liability_deductible": "General liability", "business.professional_retention": "Retention", "business.umbrella_retention": "Retention", "business.wind_deductible": "Hurricane", "home.deductible": "All perils", "home.wind_deductible": "Hurricane", "auto.collision": "Collision", "auto.comprehensive": "Comprehensive", "fleet.collision": "Collision", "fleet.comprehensive": "Comprehensive", "boat.hull_deductible": "Hull", "boat.storm_deductible": "Named storm", "valuables.deductible": "All perils", "land.deductible": "All perils" };
const CONTENTS = ["contents", "personal property", "business personal property"];
const ON_BUILDING = ["flood", "earthquake", "windstorm"];
export function withRecorded(policy, defs) {
  const typed = { coverages: policy.coverages, endorsements: policy.endorsements, deductibles: policy.deductibles };
  const recorded = defs.filter((d) => (policy.terms || {})[d.key]);
  if (!recorded.length) return { ...policy, typed };
  const groups = groupsOf(policy, recorded[0].key.split(".")[0]), own = groups.includes("own");

  // Which typed rows each recorded cover speaks of. One row can state two covers (a
  // combined liability limit): once either changes, the other goes on in a row of its own.
  const rows = policy.coverages.map((c) => ({ c, label: normal(c && c.label), changed: false, stands: [], before: [] }));
  const named = (def) => def.name.replace(/ \(.*\)$/, "");
  const after = [], gone = new Map(), open = new Map();
  const items = own ? itemsOn(linesOf(policy), defs) : [];
  // The endorsements that state an amount of cover.
  const added = policy.endorsements.filter((e) => typeof e === "string").map(readEndorsement).filter((e) => e.value && !isNothing(e.value));
  for (const def of defs) {
    // "Windstorm on a separate policy" says nothing of the wind cover in the home's own.
    if (own && def.ownOnlyDenies) continue;
    const entry = policy.terms[def.key], main = !own && !def.detail && def.value !== "deductible" && groups.includes(def.policy);
    let known = [...labelsFor(def, groups), ...(own ? def.sharedLabels || [] : [])].map(normal);
    // Building and contents are apart on a separate policy: the value is its main one.
    if (main && entry && entry.has) {
      const contents = CONTENTS.includes(known.find((k) => rows.some((r) => r.c && r.label === k)));
      known = known.filter((k) => CONTENTS.includes(k) === contents);
    }
    // The broker's total stands beside the items; "not on the policy" takes them away.
    if (def.items && items.length && entry) {
      if (!entry.has) known.push(...items.map((l) => l.label));
      else if (!rows.some((r) => r.c && known.includes(r.label)) && (!entry.value || sameAmount(entry.value, totalOf(items)))) continue;
    }
    const about = rows.filter((r) => r.c && known.includes(r.label));
    if (!entry) {
      about.forEach((r) => r.stands.push(def));
      known.forEach((k) => open.set(k, [...(open.get(k) || []), def]));
      continue;
    }
    const { has } = entry, carried = about.filter((r) => !isNothing(r.c.limit || ""));
    // Without an amount, a typed one still holds: an endorsement's moves to the cover's
    // row where no row states one, and otherwise the endorsement stays.
    const blank = has && !entry.value;
    const endorsed = blank && def.value !== "deductible" && !carried.some((r) => /\d/.test(r.c.limit || ""))
      ? known.map((k) => (added.find((e) => e.label === k) || {}).value).find(Boolean) || "" : "";
    const value = entry.value || endorsed;
    const instead = !has || main || CORE.includes(def.key) ? "" : [named(def), value].filter(Boolean).join(" ");
    known.forEach((k) => gone.set(k, { has, instead, keeps: blank && !endorsed }));
    // The same amount as typed: those rows stay, with the broker's advice beside them.
    // A limit typed as two rows, for a person and for an accident, is compared whole.
    const best = known.find((k) => carried.some((r) => r.label === k));
    const same = def.value === "deductible" || !value || sameAmount(value, carried.filter((r) => r.label === best).map((r) => r.c.limit).join(" / "));
    if (has && carried.length && same) { about.forEach((r) => (isNothing(r.c.limit || "") ? (r.changed = true) : r.stands.push(def))); continue; }
    about.forEach((r) => { r.changed = true; });
    if (!about.length && !main && !CORE.includes(def.key)) continue;
    const limit = !has ? "Not covered" : def.value === "deductible" || !value ? "Included" : value;
    // There the row keeps its name too: the flood check looks for the building's limit.
    const label = def.items ? "Total scheduled" : !main ? named(def) : has && best ? about.find((r) => r.label === best).c.label : def.policy === "umbrella" ? "Umbrella liability" : ON_BUILDING.includes(def.policy) ? "Building" : named(def);
    // The broker's advice on the old limit still holds while the new one is below it.
    const advice = carried.filter((r) => r.label === best && r.c.recommended).map((r) => r.c.recommended).join(" / ");
    const short = has && limitAmounts(advice).some((want, i) => limitAmounts(limit)[i] < want);
    (about.length ? about[0].before : after).push({ label, limit, ...(short ? { recommended: advice } : {}) });
  }
  const deductibles = recorded.filter((d) => CORE_DEDUCTIBLES[d.key]).reduce((list, def) => {
    const { has, value } = policy.terms[def.key], known = def.deductibles.map(normal);
    const about = (d) => Array.isArray(d) && known.includes(deductibleLabel(d[0]));
    if (has && !value) return list;
    const was = list.find(about);
    return [...list.filter((d) => !about(d)), ...(has ? [[was ? was[0] : CORE_DEDUCTIBLES[def.key], value]] : [])];
  }, policy.deductibles);
  return {
    ...policy, typed, deductibles,
    coverages: [...rows.flatMap((r) => [...r.before, ...(r.changed ? r.stands.map((d) => ({ ...r.c, label: named(d) })) : [r.c])]), ...after],
    // An endorsement gives way too, to the recorded amount where no row above states it.
    // One that turns the cover down stays when the broker says the same. One about two
    // covers goes on for the one with no answer.
    endorsements: [...new Set(policy.endorsements.flatMap((e) => {
      const { label, turnedDown, value } = typeof e === "string" ? readEndorsement(e) : {};
      const now = gone.get(label) || gone.get(turnedDown);
      if (!now || (!now.has && !gone.has(label))) return [e];
      if (now.keeps && gone.has(label) && value && !isNothing(value)) return [e];
      const rest = gone.has(label) ? [open.get(label), value] : [open.get(turnedDown), "excluded"];
      return [now.instead, ...(rest[0] || []).map((d) => `${named(d)} ${rest[1]}`.trim())];
    }))].filter((e) => e !== ""),
  };
}
const sameAmount = (a, b) => limitAmounts(a).length > 0 && String(limitAmounts(a)) === String(limitAmounts(b));

const isAmount = (text) => /\d/.test(text || "") || /^\s*none\s*$/i.test(text || "");
const NO_DEDUCTIBLE = /^\s*(?:\$?0+(?:\.0+)?|none)\s*$/i;
export const asDeductible = (text) => (NO_DEDUCTIBLE.test(text) ? "No deductible" : /deductible/i.test(text) ? text : `${text} deductible`);

// An amount of nothing is no cover, however it is typed.
const isNothing = (text) => NOT_COVERED.test(text) || /^\s*0+(?:\.0+)?\s?%\s*$/.test(text);

// "Lay-up period: None" and "Coinsurance: 0%" say how a policy works, not that a cover is absent.
const saysNone = (def, line) => def.fact && def.value !== "deductible" && /^\s*(?:none|no|waived|\$?0+(?:\.0+)?\s?%?)\s*$/i.test(line.value);

// Every line typed on a policy, each a coverage, an endorsement or a deductible.
function linesOf(policy) {
  return [
    ...(policy.coverages || []).filter(Boolean).map((c) => {
      const limit = String(c.limit || "").trim();
      return { from: "coverage", name: String(c.label || ""), label: normal(c.label), value: limit, denied: isNothing(limit), text: [c.label, limit].filter(Boolean).join(": ") };
    }),
    ...(policy.endorsements || []).filter((e) => typeof e === "string").map((e) => {
      const read = readEndorsement(e);
      return { from: "endorsement", name: e.replace(AMOUNT, " ").replace(/\s+/g, " ").trim(), ...read, denied: read.value !== "" && isNothing(read.value), text: e };
    }),
    ...(policy.deductibles || []).filter(Array.isArray).map(([label, amount]) => ({
      from: "deductible", name: `${label}${/deductible/i.test(label) ? "" : " deductible"}`, label: deductibleLabel(label), value: String(amount || "").trim(),
      text: `${label}${/deductible/i.test(label) ? "" : " deductible"}: ${amount}`,
    })),
  ];
}

// The things a policy names one by one ("Diamond ring: $22,000"): the rows that no
// parameter of the list accounts for, where any has an amount. Only a list with an
// `items` parameter has them.
function itemsOn(lines, defs) {
  if (!defs.some((d) => d.items)) return [];
  const known = new Set(defs.flatMap((d) => d.labels).map(normal));
  const items = lines.filter((l) => l.from === "coverage" && !l.denied && !known.has(l.label));
  return items.some(hasPrice) ? items : [];
}
// "Total for rings: $30,000" is a sum of other rows, not one more item.
const hasPrice = (l) => limitAmounts(l.value).length === 1 && !/%/.test(l.value) && !/\b(?:total|aggregate|combined|overall)\b/.test(l.label);
// With any item's amount missing the total is not known: "".
const totalOf = (items) => (items.every(hasPrice) ? usd(items.reduce((sum, l) => sum + limitAmounts(l.value)[0], 0)) : "");

// What one policy says about one parameter, or null when it says nothing.
function readPolicy(def, { policy, lines, groups, items }) {
  const own = groups.includes("own"), named = Boolean(def.policy) && groups.includes(def.policy);
  if (!own && !named) return null;
  const order = labelsFor(def, groups);
  // A package policy's own deductible is not what an umbrella or a cyber policy charges.
  const deductibles = own && def.apart ? [] : (def.deductibles || []).map(normal);
  const carried = [], denied = [], charged = [];
  for (const line of lines) {
    if (line.from === "deductible") {
      if (deductibles.includes(line.label) && isAmount(line.value)) charged.push(line);
    } else if (order.includes(line.label)) (line.denied && !saysNone(def, line) ? denied : carried).push(line);
    else if (line.from === "endorsement" && order.includes(line.turnedDown)) denied.push(line);
  }
  // The choice is a word in another cover's label: "Uninsured motorist (non-stacked)".
  if (def.words && own && !carried.length) {
    const has = (line, words) => ` ${line.label} `.includes(` ${words} `);
    for (const line of lines.filter((l) => l.from !== "deductible" && !l.denied && (l.turnedDown || l.label) === l.label && def.words.in.some((w) => has(l, w)))) {
      const [, value] = def.words.say.find(([w]) => has(line, w)) || [];
      if (value) return { policy, carries: true, value, used: [line] };
    }
  }
  if (def.items && own && items.length && !denied.length) {
    const stated = carried.find((l) => /\d/.test(l.value));
    return { policy, carries: true, value: stated ? stated.value : totalOf(items) || "Included", used: [...carried, ...items], main: stated };
  }
  // A separate policy is the cover itself, whatever its lines are called.
  const present = named && !def.detail && def.value !== "deductible";
  const wrongPlace = def.ownOnlyDenies && !named;
  const has = !wrongPlace && (carried.length > 0 || (def.value === "deductible" && charged.length > 0 && !denied.length) || (present && !denied.length));
  if (!has) return denied.length ? { policy, carries: false, value: "", used: denied } : null;
  const used = [...carried, ...charged, ...denied];

  const best = Math.min(...carried.map((l) => order.indexOf(l.label)));
  const main = carried.filter((l) => l.label === order[best]);
  const values = main.filter((l) => l.value).map((l) => l.value);
  let value = values.join(" / ") || "Included";
  if (def.value === "deductible") value = charged.length ? asDeductible(charged[0].value) : values.some(isAmount) ? value : "Included";
  // `kept`: the lines whose words are in the value. A policy can have others about the same
  // cover, such as the contents limit of a flood policy, or an aggregate.
  return { policy, carries: true, value, used, kept: [...main, ...(def.value === "deductible" ? charged.slice(0, 1) : []), ...denied], main: main[0] };
}

function readable(policy, type, defs) {
  const lines = linesOf(policy);
  return { policy, lines, groups: groupsOf(policy, type), items: itemsOn(lines, defs) };
}
// What the policy's own text says, before a broker has recorded anything.
export function textSays(def, policy, type, defs) {
  return readPolicy(def, readable(policy, type, defs));
}
// Everything one policy says, once each: the list's own parameters, then whatever else is
// typed on it. `defs` is empty for a kind of asset with no list.
// It starts from the text as typed: `withRecorded` has put the recorded answers in there
// too, under our own titles, and each would be read twice.
// `recordedOnly`: the broker recorded it, and the text says nothing of it. `summed`: it is
// the total of items that have rows of their own. `main` is the line its value is from.
// → [{ key, name, carries, value, fact, deductible, recordedOnly, summed, main }]
export function policySays(recorded, type, defs) {
  const policy = { ...recorded, ...recorded.typed }, lines = linesOf(policy), used = new Set(), out = [];
  const r = defs.length ? readable(policy, type, defs) : null;
  if (r) {
    for (const def of defs) {
      const says = saysOf(def, r);
      if (!says) continue;
      const about = [...(says.kept || says.used), ...(def.items && !says.carries ? r.items : [])];
      // The items of a list go on as rows of their own, unless it is recorded as gone.
      const items = def.items && says.carries ? r.items : [];
      about.filter((l) => !items.includes(l)).forEach((l) => used.add(l.text));
      out.push({ key: def.key, name: def.name, carries: says.carries, value: says.value, fact: Boolean(def.fact), deductible: def.value === "deductible", recordedOnly: !about.length, main: says.main,
        summed: items.length > 0 && (!says.recorded || !limitAmounts(says.value).length || sameAmount(says.value, totalOf(items))) });
    }
  }
  const rest = new Map();
  for (const l of lines.filter((x) => !used.has(x.text))) {
    const deductible = l.from === "deductible", gone = l.turnedDown !== undefined && l.turnedDown !== l.label;
    const key = `${deductible ? "deductible" : "typed"}:${gone ? l.turnedDown : l.label}`, had = rest.get(key);
    const value = l.value || "Included";
    if (had) { had.value = `${had.value} / ${value}`; continue; }
    rest.set(key, { key, name: l.name, carries: !l.denied && !gone, value, fact: deductible, deductible });
  }
  return [...out, ...rest.values()];
}
// The policies this one is besides the home or car policy itself ("flood").
export function separateKinds(policy, type) {
  const groups = groupsOf(policy, type);
  return groups.includes("own") ? [] : groups;
}

function saysOf(def, r) {
  const { policy } = r, text = readPolicy(def, r);
  const entry = (policy.terms || {})[def.key];
  if (!entry) return text;
  const value = !entry.has ? "" : !entry.value ? (text && text.carries && text.value) || "Included" : def.value === "deductible" ? asDeductible(entry.value) : entry.value;
  return { policy, carries: entry.has, value, used: text ? text.used : [], kept: text ? text.kept : undefined, main: text ? text.main : undefined, recorded: true };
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
    key: def.key, name: def.name, official: officialName(def), pays: def.pays, note: entry.note || "", source: entry.source || null, status,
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
  const band = (panel, key) => BANDS.find((b) => rowsIn(panel, b).some((e) => e.key === key));
  const out = { state: "", asset: first.asset, top: [], common: [], company: [], specialized: [] };
  for (const e of BANDS.flatMap((b) => rowsIn(first, b))) {
    const bands = [band(first, e.key), ...others.map((p) => band(p, e.key))];
    if (bands.includes(undefined)) continue;
    const at = bands.every((b) => b === bands[0]) ? bands[0] : bands.includes("specialized") ? "specialized" : "common";
    out[at].push({ key: e.key, ...(e.topFor ? { topFor: e.topFor } : {}) });
  }
  return out;
}

// `defs` are the parameters of this kind of asset and `around` every policy of its
// owner, where an umbrella may be. Every row of `panel` is shown (shownPanel). → { bands: [{ id, rows }], counts, other }.
export function coverageDetails(asset, { defs, panel, around = [] }) {
  const policies = asset.policies || [];
  const all = withNext([...policies, ...around.filter((p) => !policies.includes(p) && followsOwner(p, asset.type))]);
  const read = all.map((policy) => readable(policy, asset.type, defs));
  const form = formOf(asset);
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const used = new Set();
  const applies = (def, row) => {
    if (row.recorded) return true;
    if (!suits(def, form)) return asset.type !== "home" && row.status !== "none";
    if (def.when === "found") return row.status !== "none";
    if (def.when === "staff") return row.status !== "none" || !noStaff(asset);
    if (def.when === "food") return row.status !== "none" || servesFood(asset);
    if (def.when === "loan") return row.status !== "none" || hasLoan(asset);
    if (def.when === "fair-plan") return row.status !== "none" || read.some((r) => r.groups.includes("fair-plan") && !hasEnded(r.policy));
    return true;
  };

  const bands = BANDS.map((id) => ({ id, rows: [] }));
  for (const id of BANDS) {
    for (const entry of rowsIn(panel, id)) {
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
  return { subject: subject.slice(0, SUBJECT_MAX), message, context: `${row.name} · ${asset.name}`.slice(0, CONTEXT_MAX), policyId: row.from.length === 1 ? row.from[0].policy.id : null };
}
