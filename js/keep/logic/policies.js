// keep/logic/policies.js — pure helpers for policy expiry + renewal reminders.
// No Date use here so it's deterministic/testable; the view supplies the actual
// calendar date for display. "renewalInDays" is days from now (negative = past).
import { wholeUsd } from "./format.js";

// Default lead-times (days before renewal) to send reminders on. Mirrored by the
// profiles.reminder_schedule column default in supabase/migrations — keep in sync.
export const REMINDER_SCHEDULE = [60, 30, 14, 7, 1];

// The ONLY value of `policies.status` that means "in force", compared trimmed and in lower
// case. Any other value is reported as written, never rounded to a state.
const IN_FORCE_STATUS = new Set(["active"]);

// Statuses we are confident mean COVER HAS ENDED. Used for the alarm treatment (red badge,
// `lapsed` card) and nothing else, so a word missing here costs a neutral badge that still
// reads the broker's own word, and this list can never make a policy read as in force.
const ENDED_STATUS = new Set([
  "cancelled", "canceled", "lapsed", "expired", "void", "voided",
  "terminated", "non-renewed", "nonrenewed", "non renewed", "rescinded",
]);

const normStatus = (status) =>
  typeof status === "string" ? status.trim().toLowerCase() : "";

export function statusIsAffirmative(status) {
  return IN_FORCE_STATUS.has(normStatus(status));
}

// Ended by its date, where the other words mean that it was stopped.
const RAN_OUT = new Set(["expired", "lapsed", "non-renewed", "nonrenewed", "non renewed"]);
// "Not renewed" is also what a broker calls a renewal the client did not take up.
export const statusIsNotRenewed = (status) => /^non[- ]?renewed$/.test(normStatus(status));
export const statusIsStopped = (status) => statusIsEnded(status) && !RAN_OUT.has(normStatus(status));

export function statusIsEnded(status) {
  return ENDED_STATUS.has(normStatus(status));
}

// A non-affirmative status, as written apart from an initial capital. The broker writes it
// and the column has no CHECK constraint, so a friendlier word could say something the
// record does not.
export function statusText(status) {
  const t = String(status == null ? "" : status).trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

// The policy's state as a short label, for a detail page or a printed summary.
// (`expiryBadge` in shell.js says the same with its date.)
export function policyStatusLabel(policy) {
  const kind = policyKind(policy);
  if (kind === "nostatus") return "Status not on file";
  if (kind === "ended" || kind === "unknown") return statusText(policy.status);
  if (isPastTerm(policy)) return "Past term";
  switch (kind) {
    case "pending": return "Cover not started";
    case "exp": return Number(policy.renewalInDays) === 0 ? "Due today" : "Lapsed";
    case "warn": return "Expiring soon";
    case "ok": return "Active";
    default: return "Renewal date not on file";
  }
}

// `current`, `past` and `next` come from terms.js, and are not on a policy read alone.
// Every term of a policy: the one that counts today, the next, and the ones that no longer do.
export const termsOf = (policy) => [policy, ...(policy.next ? [policy.next] : []), ...(policy.later || []), ...(policy.past || [])];
export function firstTerm(policy) {
  let p = policy;
  while (p.previous) p = p.previous;
  return p;
}
// A term that no longer counts: another has followed it, or it was a renewal called off.
export function isPastTerm(policy) {
  const { current } = policy || {};
  return Boolean(current && (current.past || []).includes(policy));
}

// Was this term's cover copied from the one before, and not yet checked for this one?
export const isCarriedOver = (policy) => Boolean(policy.previous) && !policy.termsCheckedAt;

// Is the next term on file, active, and starting no later than this one ends?
export function isRenewed(policy) {
  const { next, renewalInDays } = policy || {};
  return Boolean(next) && statusIsAffirmative(next.status) && next.effectiveInDays != null && renewalInDays != null && next.effectiveInDays <= renewalInDays;
}

// How long until the active term that follows starts, or null.
export function daysToNext(policy) {
  const { next } = policy || {};
  return next && statusIsAffirmative(next.status) ? next.effectiveInDays : null;
}
// The term whose end is the next date to act on: the next one, once this one is renewed.
export const lastTerm = (policy) => (isRenewed(policy) ? policy.next : policy);
// "Its next term starts in 3 days.", for one that ended with a gap before the next, or "".
export function nextTermText(policy) {
  const days = daysToNext(policy);
  return days > 0 ? `Its next term starts in ${days} day${days === 1 ? "" : "s"}.` : "";
}

// Badge state for a policy.
//
// Takes the policy, not its days: `status` comes first, then cover start, then the renewal
// date, the same precedence as `help-ask`'s prompt, so that a cancelled policy with a
// renewal date still to come never reads as active.
//
//
// Kinds: "nostatus" · "ended" · "unknown" · "pending" · null (no renewal date) ·
// "exp" · "warn" · "ok". Only "ok" and "warn" mean in force.
// A policy about to end whose next term is on file (isRenewed) is "ok".
//
// `ended` is a status known to be terminal, and loud; `unknown` is any other that is not
// "in force", shown neutrally, because the policy may simply not be bound yet.
export function policyKind(policy) {
  const p = policy || {};
  // No fall-through to the dates: `status` is nullable, and a cancelled policy with none
  // would read as active.
  if (p.status == null || String(p.status).trim() === "") return "nostatus";
  if (statusIsEnded(p.status)) return "ended";
  if (!statusIsAffirmative(p.status)) return "unknown";
  // Cover has not begun. `effectiveInDays` is nullable too; absent means the
  // start is unrecorded, which is not evidence that cover is pending.
  if (p.effectiveInDays != null && p.effectiveInDays > 0) return "pending";

  // Unknown renewal date: `null <= 0` is TRUE, so without this a live policy reads as
  // lapsed. `renewalBand` returns early for the same reason.
  const d = p.renewalInDays;
  if (d == null) return null;  // unknown — not a state, absent data
  if (d <= 0) return "exp";    // due today / expired / lapsed
  if (d <= 30 && !isRenewed(p)) return "warn";  // expiring soon
  return "ok";                 // active
}

// In force by its dates, so a renewal is still to come. `analysis.inForce` also counts an
// automatic renewal nobody has recorded yet.
export const renews = (policy) => ["ok", "warn"].includes(policyKind(policy));

// Urgency band for an upcoming renewal, escalating as the date nears. Drives the
// colour priority on the landing renewals report. Returns null when the renewal
// is further out than the 60-day report window (or unknown).
// Bands: lapsed (past) · urgent (≤3d) · week (≤7d) · soon (≤30d) · upcoming (≤60d).
export function renewalBand(renewalInDays) {
  if (renewalInDays == null) return null;
  if (renewalInDays < 0) return "lapsed";
  if (renewalInDays <= 3) return "urgent";
  if (renewalInDays <= 7) return "week";
  if (renewalInDays <= 30) return "soon";
  if (renewalInDays <= 60) return "upcoming";
  return null;
}

// SINGLE source of truth for how a policy line presents everywhere, keyed on the
// canonical `line`. Each facet: key + label (the specific coverage type) + icon
// (detailed frame-less glyph for the Policies table's leading column) + card
// (small glyph on policy detail cards) + color (the `cic` tile-colour class).
// The adapter (js/supabase.js) and the views all read from here.
const FACET = {
  home: { key: "home", label: "Home insurance", icon: "as-home", card: "home", color: "home" },
  windstorm: { key: "windstorm", label: "Windstorm insurance", icon: "as-home", card: "umbrella", color: "home" },
  flood: { key: "flood", label: "Flood insurance", icon: "as-home", card: "flood", color: "boat" },
  dwelling: { key: "dwelling", label: "Dwelling insurance", icon: "as-home", card: "home", color: "home" },
  auto: { key: "auto", label: "Auto insurance", icon: "as-auto", card: "auto", color: "auto" },
  commercialAuto: { key: "commercial-auto", label: "Commercial auto insurance", icon: "as-truck", card: "commercial-auto", color: "auto" },
  watercraft: { key: "watercraft", label: "Watercraft insurance", icon: "as-boat", card: "boat", color: "boat" },
  valuables: { key: "valuables", label: "Valuables insurance", icon: "as-gem", card: "gem", color: "gem" },
  business: { key: "business", label: "Business insurance", icon: "as-commercial", card: "general-liability", color: "cp" },
  liability: { key: "liability", label: "Liability insurance", icon: "as-shield", card: "general-liability", color: "cp" },
  umbrella: { key: "umbrella", label: "Umbrella insurance", icon: "as-shield", card: "umbrella", color: "cp" },
  eo: { key: "eo", label: "Errors & omissions (E&O)", icon: "as-shield", card: "general-liability", color: "cp" },
  workers: { key: "workers", label: "Workers' comp", icon: "as-commercial", card: "general-liability", color: "cp" },
  renters: { key: "renters", label: "Renters insurance", icon: "as-home", card: "home", color: "home" },
  condo: { key: "condo", label: "Condo insurance", icon: "as-home", card: "home", color: "home" },
};

const POLICY_LINE = {
  "Homeowners (HO-3)": FACET.home,
  "Windstorm": FACET.windstorm,
  "Flood (NFIP)": FACET.flood,
  "Dwelling": FACET.dwelling,
  "Personal auto": FACET.auto,
  "Commercial auto": FACET.commercialAuto,
  "Watercraft": FACET.watercraft,
  "Scheduled personal property": FACET.valuables,
  "Business owner's policy (BOP)": FACET.business,
  "General liability": FACET.liability,
  "Umbrella": FACET.umbrella,
};
const POLICY_LINE_OTHER = { key: "other", label: "Other", icon: "as-box", card: "shield", color: "home" };

// Ordered [pattern, facet] fallbacks — first match wins, so more specific lines
// (commercial auto, E&O, umbrella) must precede their broader cousins.
const POLICY_LINE_FALLBACK = [
  [/flood/, FACET.flood],
  [/wind|hail/, FACET.windstorm],
  [/errors|omission|\be&o\b|professional liab/, FACET.eo],
  [/worker|comp\b/, FACET.workers],
  [/umbrella/, FACET.umbrella],
  // Auto lines are more specific than bare "liability" — a "commercial auto
  // liability" policy must match auto, not the general-liability catch-all
  // below. commercial-auto stays ahead of plain auto (it contains "auto").
  [/commercial auto|business auto/, FACET.commercialAuto],
  // Named for how it began, not for boats: it insures movable valuables.
  [/inland marine|personal articles/, FACET.valuables],
  [/\bauto\b|vehicle|motor/, FACET.auto],
  // A boat's own liability policy; "Marine general liability" is a business's.
  [/^(personal |private )?(watercraft|boat|yacht)( owners?)? liability/, FACET.watercraft],
  [/liability/, FACET.liability],
  [/renter/, FACET.renters],
  [/condo/, FACET.condo],
  [/watercraft|boat|marine|yacht/, FACET.watercraft],
  [/jewel|scheduled|valuab|fine art|collect/, FACET.valuables],
  [/business|\bbop\b|commercial|general/, FACET.business],
  [/home|dwelling|hazard|property/, FACET.home],
];

// The full presentation facet for a policy (or a bare line string). Used by the
// adapter to set the card icon + tile colour.
export function policyPresentation(policyOrLine) {
  const line = typeof policyOrLine === "string" ? policyOrLine : (policyOrLine && policyOrLine.line ? policyOrLine.line : "");
  // hasOwnProperty, not a bare lookup: `line` is free text, and
  // POLICY_LINE["constructor"] would otherwise return Object's constructor —
  // truthy, so the guard passes, and every facet read comes back undefined.
  if (Object.prototype.hasOwnProperty.call(POLICY_LINE, line)) return POLICY_LINE[line];
  const s = line.toLowerCase();
  for (const [pattern, facet] of POLICY_LINE_FALLBACK) if (pattern.test(s)) return facet;
  return POLICY_LINE_OTHER;
}

// The specific coverage type + the table's leading detailed icon.
export function policyType(policy) {
  const f = policyPresentation(policy);
  return { key: f.key, label: f.label, icon: f.icon };
}

// Annual premium as a number. Prefers the numeric source of truth
// (premiumAmount + premiumPeriod); falls back to parsing a `premium` text
// string ("$2,260 / yr"). Monthly is annualised (×12).
//
// The text path is NOT for "rows not yet migrated" — migration
// 20260713024147_policies_drop_premium_text dropped that column, so no live row
// can carry it. It survives for policy objects the adapter did not build: the
// offline fixture in js/keep/fixtures/sample.mjs (which still holds premium strings)
// and any hand-built row. Delete it only together with the fixture's strings.
export function annualPremium(policy) {
  if (policy == null) return null;
  if (policy.premiumAmount != null && Number.isFinite(policy.premiumAmount)) {
    return Math.round(policy.premiumAmount * (/mo|month/i.test(policy.premiumPeriod || "") ? 12 : 1));
  }
  const raw = policy.premium;
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw) : null;
  const m = String(raw).replace(/,/g, "").match(/-?[\d.]+/);
  if (!m) return null;
  const amt = parseFloat(m[0]);
  if (!Number.isFinite(amt)) return null;
  return Math.round(/\/\s*mo|month/i.test(raw) ? amt * 12 : amt);
}

// Display string for a premium ("$2,260 / yr"), formatted from the numeric
// source when present, else the legacy text, else "—".
export function formatPremium(policy) {
  if (policy && policy.premiumAmount != null && Number.isFinite(policy.premiumAmount)) {
    return `${wholeUsd(policy.premiumAmount)} / ${policy.premiumPeriod || "yr"}`;
  }
  return (policy && policy.premium) || "—";
}

// What the Policies summary tiles report. Takes policies, and every counter goes through
// policyKind, so the tiles cannot disagree about one.
//
// Five buckets, each meaning exactly one thing, and every kind lands in one:
//   active    ok | warn       — in force ("warn" = expiring soon, still in force)
//   attention exp | warn |    — a deadline passed or imminent, or cover has ended
//             ended
//   undated   null            — NO RENEWAL DATE ON FILE, and nothing else
//   unclear   nostatus |      — the records do not say whether this is in force
//             unknown
//   pending   pending         — cover has not started yet
//
// Plus one bucket that overlaps the five, as `attention` does:
//   lapsed    exp | ended     — the landing page's "Lapsed" tile: the deadline
//                               has passed or cover has ended (not `warn`)
export function renewalCounts(policies) {
  const out = { active: 0, attention: 0, undated: 0, unclear: 0, pending: 0, lapsed: 0 };
  for (const p of policies || []) {
    const k = policyKind(p);
    if (renews(p)) out.active += 1;
    if (k === "exp" || k === "warn" || k === "ended") out.attention += 1;
    if (k === null) out.undated += 1;
    if (k === "nostatus" || k === "unknown") out.unclear += 1;
    if (k === "pending") out.pending += 1;
    if (k === "exp" || k === "ended") out.lapsed += 1;
  }
  return out;
}

// The subtitle for an "Active / in force" tile, naming only the buckets that are not zero.
export function inForceNote(counts) {
  const c = counts || {};
  const bits = [];
  if (c.attention) bits.push(`${c.attention} need${c.attention === 1 ? "s" : ""} attention`);
  if (c.pending) bits.push(`${c.pending} not started`);
  if (c.unclear) bits.push(`${c.unclear} unclear`);
  if (c.undated) bits.push(`${c.undated} undated`);
  return bits.length ? `in force · ${bits.join(" · ")}` : "in force";
}

// Every policy across a client's entities, each with the asset and entity it hangs from,
// in entity → asset → policy order.
export function policyRows(entities) {
  const out = [];
  for (const entity of entities || [])
    for (const asset of entity.assets || [])
      for (const policy of asset.policies || [])
        out.push({ policy, asset, entity });
  return out;
}
