// desk/logic/markets.js — the underwriter directory and the market finder.
// Pure: no DOM, no network (markets.test.mjs). The directory's shape is
// content/markets.json: companies, and the underwriters who work at them.
//
// Being in network is a fact about a COMPANY (the brokerage holds an
// appointment with it); the relationship is with a PERSON. So the network
// status lives on the company and everything about appetite on the underwriter.

const own = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);

// `rank` orders matches: someone the broker can bind with today comes first.
export const NETWORK = {
  in: { label: "In network", pill: "pill-success", rank: 0, means: "We hold an appointment and can submit directly." },
  partner: { label: "Through a partner", pill: "pill-info", rank: 1, means: "A partner holds the contract. Submit through them." },
  none: { label: "No route", pill: "", rank: 2, means: "No appointment and no partner yet." },
};
export function networkInfo(company) { return own(NETWORK, company && company.network) || NETWORK.none; }

export const COMPANY_KINDS = { insurer: "Insurer", mga: "Managing general agent", wholesaler: "Wholesaler" };
export function companyKind(company) { return own(COMPANY_KINDS, company && company.kind) || "Company"; }

export const MARKET_NAMES = { standard: "Standard", surplus: "Surplus lines" };
export function marketName(company) { return own(MARKET_NAMES, company && company.market) || ""; }

// What makes a risk easier or harder to place, asked per asset type. The text
// is the question's label; `out` and `good` complete a reason in the results.
export const TRAITS = {
  wildfire: { ask: "In a wildfire area", out: "Does not write wildfire areas", good: "Takes wildfire areas" },
  coastal: { ask: "Near the coast", out: "Does not write near the coast", good: "Takes coastal property" },
  vacant: { ask: "Empty for over 60 days", out: "Does not write empty buildings", good: "Takes empty buildings" },
  "prior-losses": { ask: "Claims in the last 5 years", out: "Does not take past claims", good: "Works with past claims" },
  bundle: { ask: "Home and car placed together", out: "Does not combine lines", good: "Prefers home and car together" },
  sprinklered: { ask: "Has sprinklers", out: "", good: "Favours sprinklered buildings" },
  cooking: { ask: "Commercial cooking on site", out: "Does not write commercial cooking", good: "Takes commercial cooking" },
  "long-haul": { ask: "Drives over 200 miles from base", out: "Does not write long routes", good: "Takes long routes" },
  "hired-drivers": { ask: "Uses hired drivers", out: "Does not take hired drivers", good: "Takes hired drivers" },
  telematics: { ask: "Vehicles have driving trackers", out: "", good: "Favours tracked vehicles" },
  charter: { ask: "Rented or chartered out", out: "Does not write charter use", good: "Takes charter use" },
  "older-hull": { ask: "Hull over 20 years old", out: "Does not write older hulls", good: "Takes older hulls" },
  "no-appraisal": { ask: "No recent appraisal", out: "Needs an appraisal first", good: "" },
  safe: { ask: "Kept in a safe", out: "", good: "Favours items kept in a safe" },
};

const TRAITS_BY_TYPE = {
  home: ["wildfire", "coastal", "vacant", "prior-losses", "bundle"],
  auto: ["bundle", "prior-losses"],
  watercraft: ["charter", "older-hull", "prior-losses"],
  valuables: ["no-appraisal", "safe", "prior-losses"],
  "commercial-space": ["cooking", "coastal", "wildfire", "vacant", "sprinklered", "prior-losses"],
  "commercial-auto": ["long-haul", "hired-drivers", "telematics", "prior-losses"],
  business: ["cooking", "sprinklered", "prior-losses"],
  other: ["wildfire", "coastal", "vacant", "prior-losses"],
};
export const RISK_TYPES = Object.keys(TRAITS_BY_TYPE);
export function traitsFor(type) { return own(TRAITS_BY_TYPE, type) || TRAITS_BY_TYPE.other; }

export const US_STATES = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"],
  ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"],
  ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"],
  ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"],
  ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"],
  ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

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

// "$1,500" / "$2,500,000", the figure a broker reads out to an underwriter.
export function dollars(v) {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "";
  return `$${Math.round(Number(v)).toLocaleString("en-US")}`;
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
  else goods.push(`Writes ${dollars(u.min)} to ${dollars(u.max)}`);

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
