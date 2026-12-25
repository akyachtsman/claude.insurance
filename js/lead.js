// lead.js — pure: the questionnaire's result as one row of `public.leads`.
// The table knows one domain, so a visit covering home and business is filed
// under the business, with both named in its profile.
// The table takes exactly these columns from `anon` (column-level INSERT grant),
// so one unknown key refuses the whole insert. The limits are the table's checks.

import { domainsOf } from "./rules.js";

export const CONTACT_LIMITS = { name: 120, email: 200, phone: 40 };

// What is missing or wrong in what the visitor typed, or "".
export function contactProblem({ name, email, phone }) {
  if (!name) return "Please add your name so the broker knows who to reach.";
  if (!email && !phone) return "Add an email or phone number so the broker can reach you.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return "That email doesn't look right — please check it.";
  return "";
}

const clip = (v, max) => (v || "").trim().slice(0, max);

export function leadRow({ domain, answers, needs = [], contact = {} }) {
  return {
    domain: domain === "both" ? "commercial" : domain,
    profile: domain === "both" ? { answers, domains: domainsOf(domain) } : { answers },
    needs: needs.map((n) => ({ id: n.id, priority: n.priority })),
    contact_name: clip(contact.name, CONTACT_LIMITS.name),
    // The table wants null, not "", for a contact method that was left out.
    contact_email: clip(contact.email, CONTACT_LIMITS.email) || null,
    contact_phone: clip(contact.phone, CONTACT_LIMITS.phone) || null,
    source: "web",
  };
}
