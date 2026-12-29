// keep/logic/underwriting.js — what an underwriter asks about each kind of
// asset, and the client's answers. Pure (underwriting.test.mjs).
//
// Answers live on the asset, in `attrs.uw`: { state, traits: [key…], <field>: value }.
// Three of them are also read by the coverage analysis and keep the names it
// already uses, directly on `attrs`: floodZone, employees, revenue.
// The Broker desk shows the answers and starts the market finder from them.

import { usd } from "./format.js";
import { MESSAGE_MAX, SUBJECT_MAX, isPending } from "./requests.js";

const own = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null);

// Yes/no questions, by the words the client sees. The broker's market finder
// matches on the same keys (js/desk/logic/markets.js).
export const TRAIT_ASKS = {
  wildfire: "In a wildfire area",
  coastal: "Near the coast",
  vacant: "Empty for over 60 days",
  "prior-losses": "Claims in the last 5 years",
  bundle: "Home and car placed together",
  sprinklered: "Has sprinklers",
  cooking: "Commercial cooking on site",
  "long-haul": "Drives over 200 miles from base",
  "hired-drivers": "Uses hired drivers",
  telematics: "Vehicles have driving trackers",
  charter: "Rented or chartered out",
  "older-hull": "Hull over 20 years old",
  "no-appraisal": "No recent appraisal",
  safe: "Kept in a safe",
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
export const stateName = (code) => (US_STATES.find(([k]) => k === code) || [])[1] || "";

// kind: year | number | choice. `on: "attrs"` marks the ones the coverage
// analysis reads.
const YEAR = { kind: "year" };
const FIELDS = {
  state: { label: "State", kind: "state" },
  built: { label: "Year built", ...YEAR },
  roof: { label: "Year the roof was last replaced", ...YEAR },
  area: { label: "Floor area (square feet)", kind: "number", max: 10_000_000 },
  walls: { label: "Main building material", kind: "choice", options: ["Wood frame", "Brick or stone", "Concrete or steel", "Manufactured"] },
  floodZone: { label: "In a high-risk flood zone", kind: "choice", options: ["Yes", "No"], on: "attrs" },
  year: { label: "Model year", ...YEAR },
  miles: { label: "Miles driven a year", kind: "number", max: 1_000_000 },
  length: { label: "Length (feet)", kind: "number", max: 2_000 },
  kept: { label: "Where it is kept", kind: "choice", options: ["In the water", "Dry storage", "Trailer at home"] },
  appraised: { label: "Year of the last appraisal", ...YEAR },
  vehicles: { label: "Vehicles in the fleet", kind: "number", max: 100_000 },
  drivers: { label: "Number of drivers", kind: "number", max: 100_000 },
  employees: { label: "Employees", kind: "number", max: 1_000_000, on: "attrs" },
  revenue: { label: "Yearly revenue (US dollars)", kind: "number", max: 1e12, on: "attrs" },
};
const FIELDS_BY_TYPE = {
  home: ["state", "built", "roof", "area", "walls", "floodZone"],
  auto: ["state", "year", "miles"],
  watercraft: ["state", "year", "length", "kept"],
  valuables: ["state", "appraised"],
  "commercial-space": ["state", "built", "roof", "area", "walls", "employees", "revenue"],
  "commercial-auto": ["state", "vehicles", "drivers"],
  business: ["state", "employees", "revenue"],
  other: ["state"],
};
export function fieldsFor(type) {
  return (own(FIELDS_BY_TYPE, type) || FIELDS_BY_TYPE.other).map((key) => ({ key, ...FIELDS[key] }));
}

// attrs → the form's text values.
export function answersOf(asset) {
  const attrs = (asset && asset.attrs) || {}, uw = attrs.uw || {};
  const values = {};
  for (const f of fieldsFor(asset.type)) {
    const v = f.on === "attrs" ? attrs[f.key] : uw[f.key];
    values[f.key] = f.key === "floodZone" ? (v === true ? "Yes" : v === false ? "No" : "") : v == null ? "" : String(v);
  }
  const allowed = traitsFor(asset.type);
  return { values, traits: (Array.isArray(uw.traits) ? uw.traits : []).filter((t) => allowed.includes(t)) };
}

// One typed value: { value } with "" for left blank, or { error }.
export function readField(field, raw, thisYear = new Date().getFullYear()) {
  const text = String(raw == null ? "" : raw).trim();
  if (text === "") return { value: "" };
  if (field.kind === "state") return US_STATES.some(([k]) => k === text) ? { value: text } : { error: "Choose a state from the list." };
  if (field.kind === "choice") return field.options.includes(text) ? { value: text } : { error: "Choose one from the list." };
  const n = Number(text.replace(/[$,\s]/g, ""));
  if (field.kind === "year") {
    return Number.isInteger(n) && n >= 1600 && n <= thisYear + 1 ? { value: n } : { error: "Enter a four-digit year, such as 1998." };
  }
  return Number.isFinite(n) && n >= 0 && n <= field.max ? { value: n } : { error: "Enter a number, such as 1,200." };
}

// The form as the client left it, over the asset as it is saved now: what they
// did not touch keeps its saved answer, which may be newer than the page.
export function mergeForm(asset, shown, form) {
  const now = answersOf(asset);
  const values = Object.fromEntries(Object.entries(form.values).map(([k, v]) => [k, v === shown.values[k] ? now.values[k] : v]));
  const traits = traitsFor(asset.type).filter((t) => (form.traits.includes(t) === shown.traits.includes(t) ? now : form).traits.includes(t));
  return { values, traits };
}

// The form's answers → the asset's new `attrs`. Everything not asked about is
// kept; an answer cleared by the client is removed rather than stored empty.
// { ok, attrs } or { ok: false, errors: { key: message } }.
export function attrsWith(asset, { values, traits }) {
  const attrs = { ...((asset && asset.attrs) || {}) };
  const uw = { ...(attrs.uw || {}) };
  const errors = {};
  for (const f of fieldsFor(asset.type)) {
    const { value, error } = readField(f, values[f.key]);
    if (error) { errors[f.key] = error; continue; }
    const into = f.on === "attrs" ? attrs : uw;
    if (value === "") delete into[f.key];
    else into[f.key] = f.key === "floodZone" ? value === "Yes" : value;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  uw.traits = traitsFor(asset.type).filter((t) => (traits || []).includes(t));
  attrs.uw = uw;
  return { ok: true, attrs };
}

const shown = (f, value) => {
  if (f.kind === "state") return stateName(value) || value;
  if (f.key === "revenue") return usd(Number(value));
  return f.kind === "number" ? Number(value).toLocaleString("en-US") : String(value);
};

// The answers as [question, answer] pairs, for the broker and for the request.
export function answerRows(asset) {
  const { values, traits } = answersOf(asset);
  const rows = fieldsFor(asset.type).filter((f) => values[f.key] !== "").map((f) => [f.label, shown(f, values[f.key])]);
  return traits.length ? [...rows, ["Also", traits.map((t) => TRAIT_ASKS[t]).join(", ")]] : rows;
}

// The request a client sends to have an asset shopped. The answers go in its
// text as well as on the asset: staff can always read the request, and the
// asset only once their brokerage has access to it.
const SHOP = "Shop for cover: ";
export function shopRequest(asset, note) {
  const answers = answerRows(asset).map(([q, a]) => `- ${q}: ${a}`).join("\n");
  const text = String(note || "").trim();
  return {
    subject: `${SHOP}${asset.name}`.slice(0, SUBJECT_MAX),
    message: ["Please find the right insurer for this asset.", answers, text].filter(Boolean).join("\n\n").slice(0, MESSAGE_MAX),
  };
}

// The open request already asking for this, so a second one is not invited.
export function openShopRequest(asset, requests) {
  return requests.find((r) => r.assetId === asset.id && isPending(r.status) && r.subject.startsWith(SHOP)) || null;
}
