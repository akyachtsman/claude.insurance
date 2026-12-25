// desk/logic/markets.js — the underwriter directory and the market finder.
// Pure: no DOM, no network (markets.test.mjs). The directory's shape is
// content/markets.json: companies, and the underwriters who work at them.
//
// Being in network is a fact about a COMPANY (the brokerage holds an
// appointment with it); the relationship is with a PERSON. So the network
// status lives on the company and everything about appetite on the underwriter.

import { RISK_TYPES, US_STATES, traitsFor } from "../../keep/logic/underwriting.js";

const own = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);

// `rank` orders matches: someone the broker can bind with today comes first.
// `group` heads their part of the underwriter list.
export const NETWORK = {
  in: { label: "In network", group: "Approved", pill: "pill-success", rank: 0, means: "We hold an appointment and can submit directly." },
  partner: { label: "Through a partner", group: "Approved through a partner", pill: "pill-info", rank: 1, means: "A partner holds the contract. Submit through them." },
  none: { label: "Not approved", group: "Not approved yet", pill: "", rank: 2, means: "No appointment with this company yet, and no partner to go through." },
};
export function networkInfo(company) { return own(NETWORK, company && company.network) || NETWORK.none; }

export const COMPANY_KINDS = { insurer: "Insurer", mga: "Managing general agent", wholesaler: "Wholesaler" };
export function companyKind(company) { return own(COMPANY_KINDS, company && company.kind) || "Company"; }

export const MARKET_NAMES = { standard: "Standard", surplus: "Surplus lines" };
export function marketName(company) { return own(MARKET_NAMES, company && company.market) || ""; }

// What makes a risk easier or harder to place. The client answers the same
// questions about their asset (TRAIT_ASKS, keep/logic/underwriting.js); `out`
// and `good` complete a reason in the results.
export const TRAITS = {
  wildfire: { out: "Does not write wildfire areas", good: "Takes wildfire areas" },
  coastal: { out: "Does not write near the coast", good: "Takes coastal property" },
  vacant: { out: "Does not write empty buildings", good: "Takes empty buildings" },
  "prior-losses": { out: "Does not take past claims", good: "Works with past claims" },
  bundle: { out: "Does not combine lines", good: "Prefers home and car together" },
  sprinklered: { out: "", good: "Favours sprinklered buildings" },
  cooking: { out: "Does not write commercial cooking", good: "Takes commercial cooking" },
  "long-haul": { out: "Does not write long routes", good: "Takes long routes" },
  "hired-drivers": { out: "Does not take hired drivers", good: "Takes hired drivers" },
  telematics: { out: "", good: "Favours tracked vehicles" },
  charter: { out: "Does not write charter use", good: "Takes charter use" },
  "older-hull": { out: "Does not write older hulls", good: "Takes older hulls" },
  "no-appraisal": { out: "Needs an appraisal first", good: "" },
  safe: { out: "", good: "Favours items kept in a safe" },
};

export { RISK_TYPES, traitsFor, US_STATES };

// Pair each underwriter with their company. One whose company is missing is
// dropped: without it nobody can say whether they are in network.
export function directoryRows(directory) {
  const companies = new Map(((directory && directory.companies) || []).map((c) => [c.id, c]));
  return ((directory && directory.underwriters) || [])
    .filter((u) => companies.has(u.company))
    .map((underwriter) => ({ underwriter, company: companies.get(underwriter.company) }));
}

export function findUnderwriter(directory, id) {
  return directoryRows(directory).find((r) => r.underwriter.id === id) || null;
}

export function filterDirectory(rows, { query = "", network = "", type = "" } = {}) {
  const q = query.trim().toLowerCase();
  return rows.filter(({ underwriter: u, company: c }) => {
    if (network && (own(NETWORK, c.network) ? c.network : "none") !== network) return false;
    if (type && !(u.writes || []).includes(type)) return false;
    if (!q) return true;
    return [u.name, u.title, u.about, c.name, companyKind(c)].some((s) => String(s || "").toLowerCase().includes(q));
  });
}

// The list in its parts, approved first. A status nobody recognises counts as
// not approved, the same as its pill says.
export function byApproval(rows) {
  return Object.entries(NETWORK).map(([key, info]) => ({ key, title: info.group, rows: rows.filter((r) => networkInfo(r.company) === info) }));
}

// "$1,500" / "$2,500,000", the figure a broker reads out to an underwriter.
export function dollars(v) {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "";
  return `$${Math.round(Number(v)).toLocaleString("en-US")}`;
}

// The size of risk an underwriter takes; either end may not be known.
export function valueRange({ min, max }) {
  if (min == null && max == null) return "";
  return min == null ? `Up to ${dollars(max)}` : max == null ? `From ${dollars(min)}` : `${dollars(min)} to ${dollars(max)}`;
}

// One underwriter against one risk. `outs` are reasons they would pass; `goods`
// are reasons to call them. Unknowns (no state, no value) are reported in
// `unchecked`, never counted as a pass: a match that skipped a question says so.
export function assess({ underwriter: u, company: c }, risk = {}) {
  const outs = [], goods = [], unchecked = [];
  const traits = new Set(risk.traits || []);

  if (!(u.writes || []).includes(risk.type)) outs.push("Does not write this kind of asset");

  if (!risk.state) unchecked.push("state");
  else if (!(c.states || []).includes(risk.state)) outs.push(`Not available in ${stateName(risk.state)}`);

  const value = risk.value == null || risk.value === "" ? null : Number(risk.value);
  if (value == null || !Number.isFinite(value)) unchecked.push("insured value");
  else if (u.min != null && value < u.min) outs.push(`Starts at ${dollars(u.min)}`);
  else if (u.max != null && value > u.max) outs.push(`Stops at ${dollars(u.max)}`);
  else if (valueRange(u)) goods.push(`Insured value they take: ${valueRange(u)}`);

  // Only the questions this asset type asks: a trait left over from another
  // type must not rule anyone out.
  for (const key of traitsFor(risk.type)) {
    if (!traits.has(key)) continue;
    const t = TRAITS[key];
    if ((u.declines || []).includes(key)) outs.push(t.out);
    else if ((u.welcomes || []).includes(key)) goods.push(t.good);
  }
  return { underwriter: u, company: c, fits: outs.length === 0, outs, goods, unchecked };
}

function stateName(code) {
  const hit = US_STATES.find(([k]) => k === code);
  return hit ? hit[1] : code;
}

// Everyone, split into who to call and who is ruled out. Calls are ordered by
// network first, then by how many of the asset's own difficulties they welcome,
// then by who answers fastest.
export function findMarkets(directory, risk) {
  const all = directoryRows(directory).map((r) => assess(r, risk));
  const welcome = (m) => (m.underwriter.welcomes || []).filter((k) => (risk.traits || []).includes(k)).length;
  const days = (m) => (m.underwriter.days == null ? Infinity : m.underwriter.days);
  const matches = all.filter((m) => m.fits).sort((a, b) =>
    networkInfo(a.company).rank - networkInfo(b.company).rank
    || welcome(b) - welcome(a)
    || (days(a) === days(b) ? 0 : days(a) - days(b))
    || a.underwriter.name.localeCompare(b.underwriter.name));
  // The nearest misses first; someone who never writes this asset type is not a
  // miss worth reading, so they are left out.
  const ruledOut = all.filter((m) => !m.fits && (m.underwriter.writes || []).includes(risk.type))
    .sort((a, b) => a.outs.length - b.outs.length || a.underwriter.name.localeCompare(b.underwriter.name));
  return { matches, ruledOut };
}
