// logic/schedule.js — pure: the summary of insurance as rows, for the printable
// page and the spreadsheet file, so the two always say the same thing.

import { annualPremium, policyKind } from "./policies.js";

const inForce = (policy) => ["ok", "warn"].includes(policyKind(policy));

// [{ entity, rows, premium }] for entities with a policy. `entityId` limits it
// to one of them, "" is all. Every policy is listed with its status, but only
// one in force counts towards `premium`.
export function scheduleGroups(rows, entityId = "") {
  const groups = new Map();
  for (const row of rows) {
    if (entityId && row.entity.id !== entityId) continue;
    if (!groups.has(row.entity.id)) groups.set(row.entity.id, { entity: row.entity, rows: [], premium: 0 });
    const g = groups.get(row.entity.id);
    g.rows.push(row);
    if (inForce(row.policy)) g.premium += annualPremium(row.policy) || 0;
  }
  return [...groups.values()];
}

// "Dwelling $500,000", one per coverage that has a limit on file.
export const limitLines = (policy) =>
  (policy.coverages || []).filter((c) => c.limit).map((c) => ({ label: c.label || "Coverage", limit: String(c.limit) }));

// A cell that a spreadsheet would read as a formula is opened as text instead.
const cell = (v) => {
  let s = v == null ? "" : String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// The mark at the start is what makes Excel read accents correctly.
export const csvFile = (rows) => `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

// `text` turns a policy into the words the page shows: { status, from, to }.
export function scheduleCsv(groups, { premiums, text }) {
  const head = ["Entity", "Insured item", "Coverage", "Carrier", "Policy number", "Status", "From", "To", "Limits", ...(premiums ? ["Annual premium ($)"] : [])];
  const body = groups.flatMap((g) => g.rows.map(({ policy, asset, entity }) => {
    const t = text(policy);
    return [entity.name, asset.name, policy.line, policy.carrier, policy.number, t.status, t.from, t.to,
      limitLines(policy).map((l) => `${l.label} ${l.limit}`).join("; "), ...(premiums ? [annualPremium(policy)] : [])];
  }));
  return csvFile([head, ...body]);
}
