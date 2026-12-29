// logic/filters.js — pure: which rows a set of chosen filters keeps, and what
// each filter can offer. The choices live in the page's address
// (`#/keep/insurance?status=lapsed`), so a filtered list can be linked to and
// "Back to policies" returns to it.

import { insured } from "./analysis.js";
import { policyKind } from "./policies.js";

// A policy can hold two of these: one that is expiring soon is still active,
// which is how the tiles above the list count it.
export const POLICY_STATUSES = [
  ["active", "Active", (k) => k === "ok" || k === "warn"],
  ["expiring", "Expiring soon", (k) => k === "warn"],
  ["lapsed", "Lapsed", (k) => k === "exp" || k === "ended"],
  ["pending", "Not started", (k) => k === "pending"],
  ["unclear", "Status not clear", (k) => k === null || k === "nostatus" || k === "unknown"],
];

const byLabel = (a, b) => a[1].localeCompare(b[1], "en-US");
const unique = (pairs) => [...new Map(pairs.filter(([v]) => v)).entries()].sort(byLabel);

const entityFilter = (rows) => ({
  key: "entity", label: "Entity", all: "All entities",
  options: unique(rows.map((r) => (r.entity ? [r.entity.id, r.entity.name] : [""]))),
  test: (r, v) => !!r.entity && r.entity.id === v,
});

// Only choices that would show something are offered.
export function policyFilters(rows) {
  const kinds = rows.map((r) => policyKind(r.policy));
  return [
    entityFilter(rows),
    { key: "carrier", label: "Carrier", all: "All carriers",
      options: unique(rows.map((r) => [r.policy.carrier, r.policy.carrier])),
      test: (r, v) => r.policy.carrier === v },
    { key: "status", label: "Status", all: "Any status",
      options: POLICY_STATUSES.filter(([, , is]) => kinds.some(is)).map(([v, l]) => [v, l]),
      test: (r, v) => { const s = POLICY_STATUSES.find(([k]) => k === v); return !!s && s[2](policyKind(r.policy)); } },
  ];
}

export function assetFilters(rows, typeLabel) {
  const covered = (r) => insured(r.asset); // as the Uninsured tile counts them
  return [
    entityFilter(rows),
    { key: "type", label: "Type", all: "All types",
      options: unique(rows.map((r) => [r.asset.type, typeLabel(r.asset)])),
      test: (r, v) => r.asset.type === v },
    { key: "cover", label: "Policies", all: "With or without",
      options: [["yes", "Policy in force"], ["no", "No policy in force"]].filter(([v]) => rows.some((r) => covered(r) === (v === "yes"))),
      test: (r, v) => covered(r) === (v === "yes") },
  ];
}

// The choices in an address, keeping only ones these filters can offer: a link
// to an entity since deleted shows the whole list rather than nothing.
export function readFilters(filters, params) {
  const chosen = {};
  for (const f of filters) {
    const v = params.get(f.key);
    if (v && f.options.some(([o]) => o === v)) chosen[f.key] = v;
  }
  return chosen;
}

export const matchesFilters = (filters, chosen, row) =>
  filters.every((f) => !chosen[f.key] || f.test(row, chosen[f.key]));

export function filterQuery(chosen) {
  const q = new URLSearchParams(Object.entries(chosen).filter(([, v]) => v)).toString();
  return q ? `?${q}` : "";
}
