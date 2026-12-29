// logic/entity-mark.js — pure: the one thing the relationships map says about
// an entity when it is asked to show coverage gaps or renewals.

import { entitySummary } from "./analysis.js";
import { monthDay } from "./format.js";
import { lastTerm, policyKind, renews } from "./policies.js";
import { renewalDate } from "./renewals.js";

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
  const next = policies.filter(renews).map(lastTerm).filter((p) => p.renewalInDays != null).sort((a, b) => a.renewalInDays - b.renewalInDays)[0];
  if (!next) return { text: "No renewal date", tone: "none" };
  const d = renewalDate(next, today), date = monthDay(d);
  return next.renewalInDays <= 30 ? { text: `Renews ${date}`, tone: "warn" } : { text: `Next renewal ${date}`, tone: "ok" };
}
