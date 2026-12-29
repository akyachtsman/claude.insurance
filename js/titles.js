// titles.js — pure: what the browser tab says for a route.
// A signed-in page is named for its kind ("Policy"), never for the record on it:
// the tab's name goes into the browser's history, which other people may read.
// js/titles.test.mjs holds this to the routes js/portal.js dispatches.

const KEEP = {
  "": "Home", login: "Log in", reset: "Reset your password", "set-password": "Choose your password",
  list: "Entities", grid: "Entities", entities: "Relationships", entity: "Entity", "add-entity": "Add an entity",
  assets: "Assets", asset: "Asset", "add-asset": "Add an asset", shop: "Shop this asset",
  insurance: "Policies", policy: "Policy", quotes: "Quotes", summary: "Summary of insurance", "what-if": "What if this happened?",
  inventory: "Home inventory", changed: "Something changed", requests: "My requests", request: "New request", conversation: "Request",
  documents: "Documents", review: "Coverage review", updates: "Insurance updates", messages: "Messages", help: "Help",
  shared: "Shared with you", account: "Account", security: "Security",
};
const DESK = {
  "": "Coverage", asset: "Asset", cover: "Record cover", pipeline: "Pipeline", request: "Request", leads: "Leads", lead: "Lead",
  packet: "Submission packet", placements: "Placements", placement: "Placement", policy: "Policy", renewals: "Renewals", storms: "Storm watch",
  underwriters: "Underwriters", underwriter: "Underwriter", finder: "Market finder", clients: "Clients", client: "Client",
  outreach: "Outreach", settings: "Settings", "client-list": "What clients see",
};
export const TITLES = { keep: KEEP, desk: DESK };

// An address the router does not know draws the home page, and is named for it.
const PUBLIC = ["residential", "commercial", "coverage", "summary"];

const named = (map, sub = "") => (Object.prototype.hasOwnProperty.call(map, sub) ? map[sub] : map[""]);

// `parts` is the split hash; `heading` the page's h1; `signIn` whether a sign-in card
// stands in for the page the address names. `home` is the title index.html ships.
export function pageTitle(parts, { heading = "", signIn = false, home }) {
  const [top, sub] = parts;
  if ((top === "keep" || top === "desk") && !signIn) return `${named(TITLES[top], sub)} — ${top === "desk" ? "Broker desk" : "The Keep"}`;
  // Its heading is the question on screen, which changes without a new address.
  if (top === "qualify") return "Find coverage — Harborline Insurance";
  return (signIn || PUBLIC.includes(top)) && heading ? `${heading} — Harborline Insurance` : home;
}
