// lead.js — pure: the questionnaire's result as one row of `public.leads`.
// The table takes exactly these columns from `anon` (column-level INSERT grant),
// so one unknown key refuses the whole insert. The limits are the table's checks.

export const CONTACT_LIMITS = { name: 120, email: 200, phone: 40 };

const clip = (v, max) => (v || "").trim().slice(0, max);

export function leadRow({ domain, answers, needs = [], contact = {} }) {
  return {
    domain,
    profile: { answers },
    needs: needs.map((n) => ({ id: n.id, priority: n.priority })),
    contact_name: clip(contact.name, CONTACT_LIMITS.name),
    // The table wants null, not "", for a contact method that was left out.
    contact_email: clip(contact.email, CONTACT_LIMITS.email) || null,
    contact_phone: clip(contact.phone, CONTACT_LIMITS.phone) || null,
    source: "web",
  };
}
