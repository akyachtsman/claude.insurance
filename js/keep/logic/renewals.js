// logic/renewals.js — pure: a year of renewals by month, and the same dates as a
// calendar file. `today` is passed in, so both are testable.

import { annualPremium, isRenewed, policyKind } from "./policies.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");

// The policy's renewal date, plus `later` days. The date on file wins over the count
// of days, which goes stale on a page left open overnight. Noon, so a clock change
// can't move it.
export function renewalDate(policy, today, later = 0) {
  const [y, m, d] = policy.renewalDate ? policy.renewalDate.slice(0, 10).split("-").map(Number)
    : [today.getFullYear(), today.getMonth() + 1, today.getDate() + Number(policy.renewalInDays)];
  return new Date(y, m - 1, d + later, 12);
}
export const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

// A policy that is in force and has a renewal date still to come.
export const renews = (policy) => ["ok", "warn"].includes(policyKind(policy));

// Twelve months starting with this one: [{ key, name, short, year, rows, premium }].
// `unpriced` counts renewals with no premium on file, which `premium` leaves out.
export function renewalMonths(rows, today) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1, 12);
    return { key: monthKey(d), name: MONTHS[d.getMonth()], short: MONTHS[d.getMonth()].slice(0, 3), year: d.getFullYear(), rows: [], premium: 0, unpriced: 0 };
  });
  for (const row of rows) {
    if (!renews(row.policy)) continue;
    const m = months.find((x) => x.key === monthKey(renewalDate(row.policy, today)));
    if (!m) continue;
    const p = annualPremium(isRenewed(row.policy) ? row.policy.next : row.policy);
    m.rows.push(row);
    if (p == null) m.unpriced += 1; else m.premium += p;
  }
  return months;
}

// ── Calendar file (RFC 5545) ────────────────────────────────────────────────
const esc = (s) => String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const day = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const stamp = (d) => `${d.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;

// A line may hold 75 bytes; the rest continues after a line break and a space.
function fold(line) {
  const size = (c) => new TextEncoder().encode(c).length;
  let out = "", used = 0;
  for (const c of line) {
    if (used + size(c) > 75) { out += "\r\n "; used = 1; }
    out += c; used += size(c);
  }
  return out;
}

// One all-day event per renewal, with an alert `leadDays` before each. The UID
// is the policy and its date, so importing the file twice adds nothing.
export function renewalsCalendar(rows, today, leadDays = [30, 7]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Harborline//The Keep//EN", "CALSCALE:GREGORIAN"];
  for (const { policy, asset, entity } of rows.filter((r) => renews(r.policy))) {
    const on = renewalDate(policy, today);
    const next = renewalDate(policy, today, 1);
    const title = `${policy.line} renews: ${asset.name}`;
    lines.push("BEGIN:VEVENT", `UID:${policy.id}-${day(on)}@harborline`, `DTSTAMP:${stamp(today)}`,
      `DTSTART;VALUE=DATE:${day(on)}`, `DTEND;VALUE=DATE:${day(next)}`, `SUMMARY:${esc(title)}`,
      `DESCRIPTION:${esc([policy.carrier, policy.number ? `Policy ${policy.number}` : "", entity.name].filter(Boolean).join("\n"))}`,
      "TRANSP:TRANSPARENT");
    // Nothing is left to be done about one whose next term is on file.
    for (const d of isRenewed(policy) ? [] : leadDays) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)}`, `TRIGGER:-P${d}D`, "END:VALARM");
    lines.push("END:VEVENT");
  }
  return `${[...lines, "END:VCALENDAR"].map(fold).join("\r\n")}\r\n`;
}
