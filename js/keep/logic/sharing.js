// keep/logic/sharing.js — read-only access a client gives to someone they name.
// Pure: whose records a login opens, which pages a viewer may open, and what the
// "People who can view" form accepts. The database decides what a viewer can read
// (supabase/migrations/20261227201441_shared_access.sql); this decides what they are shown.
import { isDemoAddress } from "./auth-link.js";

export const RELATIONS = [
  ["partner", "Spouse or partner"], ["family", "Family member"], ["accountant", "Accountant"],
  ["attorney", "Attorney"], ["adviser", "Financial adviser"], ["other", "Someone else"],
];
export const relationLabel = (key) => (RELATIONS.find(([k]) => k === key) || RELATIONS[RELATIONS.length - 1])[1];

// ⚠️ An allow-list: a page added later stays closed to viewers until it is named
// here, and its links drop out of theirs. "" is the home page.
const VIEWER_ROUTES = new Set([
  "", "insurance", "summary", "what-if", "list", "grid", "entities", "entity", "assets", "asset",
  "policy", "documents", "review", "updates", "account", "security", "shared",
]);
export const viewerMayOpen = (sub) => VIEWER_ROUTES.has(sub || "");
// The ones about the signed-in person, open even when the client's records are not.
export const isOwnPage = (sub) => ["account", "security", "shared"].includes(sub);

export const OWN = "own";
// Whose records to open: the choice made in this tab while it still holds, else the
// person's own, else the first client who named them. null is their own.
export function pickOwner(shared, chosen, hasOwn) {
  if (chosen === OWN) return null;
  const still = shared.find((s) => s.owner === chosen);
  return still || (hasOwn ? null : shared[0] || null);
}

export const PEOPLE_MAX = 10;
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// → { ok, row } or { ok: false, field, error }.
export function grantRow({ name, email, relation }, { me, open }) {
  const row = { name: name.trim(), email: email.trim().toLowerCase(), relation };
  const no = (field, error) => ({ ok: false, field, error });
  if (!row.name) return no("name", "Enter their name.");
  if (row.name.length > 120) return no("name", "Use a name of 120 characters or fewer.");
  if (!ADDRESS.test(row.email) || row.email.length > 254) return no("email", "Enter their full email address, such as dana@example.com.");
  if (row.email === me.toLowerCase()) return no("email", "That is your own address.");
  if (isDemoAddress(me) && !isDemoAddress(row.email)) return no("email", "This is the demo login, so it can only name an example.com address.");
  if (open.some((g) => g.email === row.email)) return no("email", "That address can already view your insurance.");
  if (open.length >= PEOPLE_MAX) return no("email", `Up to ${PEOPLE_MAX} people can view at a time. Remove someone first.`);
  return { ok: true, row };
}

// The database's own refusal, for what the form could not know.
export function grantProblem(code) {
  if (code === "23505") return "That address can already view your insurance.";
  if (code === "54000") return "You have reached the limit on people. Remove someone, or ask your broker.";
  if (code === "23514") return "That address can't be added. Check it and try again.";
  return "That wasn't saved. Check your connection and try again.";
}
