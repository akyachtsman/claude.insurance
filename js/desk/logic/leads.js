// desk/logic/leads.js — pure: a lead from the public questionnaire as the desk shows
// it. Everything in a row was sent by a stranger, so only the questionnaire's own
// words are drawn from its answers, and an id nothing knows is left out.
import { findTopic } from "../../content.js";

export const LEAD_STATUS = {
  new: { label: "New", pill: "pill-warning" },
  contacted: { label: "Contacted", pill: "" },
  client: { label: "Client", pill: "pill-success" },
  closed: { label: "Closed", pill: "" },
};
export const statusOf = (lead) => LEAD_STATUS[lead.status] || LEAD_STATUS.new;

// What a broker may do to a lead now. The database holds the same rule: a lead that
// became a client stays one, and only an invitation makes it one.
export function leadActions(status) {
  if (status === "client") return [];
  if (status === "closed") return [{ to: "new", label: "Reopen" }];
  return [...(status === "new" ? [{ to: "contacted", label: "Mark contacted" }] : []), { to: "closed", label: "Close" }];
}

export function leadFor(lead) {
  const both = Array.isArray(lead.profile?.domains) && lead.profile.domains.length > 1;
  return both ? "Household and business" : lead.domain === "commercial" ? "Business" : "Household";
}

const list = (v) => (Array.isArray(v) ? v : []);
// → [{ id, title, essential }], in the order the visitor saw them.
export function leadCovers(lead, coverage) {
  return list(lead.needs).flatMap((n) => {
    const found = n && typeof n.id === "string" ? findTopic(coverage, n.id) : null;
    return found ? [{ id: n.id, title: found.topic.title, essential: n.priority === "high" }] : [];
  });
}

// → [[question, answer]] in the questionnaire's order.
export function leadAnswers(lead, questionnaire) {
  const given = lead.profile?.answers || {};
  return Object.values(questionnaire.branches).flatMap((b) => b.steps).flatMap((step) => {
    const option = list(step.options).find((o) => o.value === given[step.id]?.value);
    return option ? [[step.question, option.label]] : [];
  });
}

export function filterLeads(leads, { query, status }) {
  const q = query.trim().toLowerCase();
  return leads.filter((l) => (!status || l.status === status)
    && [l.name, l.email, l.phone].some((v) => (v || "").toLowerCase().includes(q)));
}

// Links that reach the person, or null when what they typed is not an address or number.
export const mailLink = (email) => (/^[^\s@<>"?&,;:]+@[^\s@<>"?&,;:]+\.[^\s@<>"?&,;:]+$/.test(email || "") ? `mailto:${encodeURIComponent(email).replace("%40", "@")}` : null);
export function phoneLink(phone) {
  const digits = (phone || "").replace(/[^\d+]/g, "");
  return /^[().+\d\s-]+$/.test(phone || "") && /^\+?\d{7,15}$/.test(digits) ? `tel:${digits}` : null;
}
