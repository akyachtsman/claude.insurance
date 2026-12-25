// logic/entity-mark.js — pure: the one thing the relationships map says about
// an entity when it is asked to show coverage gaps or renewals.

import { entitySummary } from "./analysis.js";
import { policyKind } from "./policies.js";
import { renewalDate, renews } from "./renewals.js";

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// → { text, tone } where tone is "bad" | "warn" | "ok" | "none".
export function gapMark(entity, settings) {
  if (!entity.assets.length) return { text: "No assets", tone: "none" };
  const { gaps, inPlace } = entitySummary(entity, settings);
  if (gaps) return { text: `${gaps} coverage gap${gaps === 1 ? "" : "s"}`, tone: "bad" };
  return inPlace ? { text: "No gaps found", tone: "ok" } : { text: "Not checked", tone: "none" };
}

export function renewalMark(entity, today) {
  const policies = entity.assets.flatMap((a) => a.policies || []);
  if (!policies.length) return { text: "No policies", tone: "none" };
  const lapsed = policies.filter((p) => ["exp", "ended"].includes(policyKind(p))).length;
  if (lapsed) return { text: `${lapsed} lapsed`, tone: "bad" };
  const days = policies.filter(renews).map((p) => Number(p.renewalInDays)).sort((a, b) => a - b)[0];
  if (days == null) return { text: "No renewal date", tone: "none" };
  const d = renewalDate(days, today), date = `${SHORT[d.getMonth()]} ${d.getDate()}`;
  return days <= 30 ? { text: `Renews ${date}`, tone: "warn" } : { text: `Next renewal ${date}`, tone: "ok" };
}
