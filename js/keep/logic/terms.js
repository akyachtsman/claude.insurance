// logic/terms.js — pure: a policy's terms. Each renewal is a policy row of its own that
// names the term before it (`renews`). The app shows a policy once, as the term that counts
// today, with the earlier terms and the next one behind it.
import { limitAmounts } from "./standards.js";
import { policySays } from "./coverage-details.js";
import { annualPremium, policyKind, statusIsAffirmative, statusIsEnded } from "./policies.js";

// The terms of one policy, oldest first, from the one that follows no other.
function chainFrom(first, after) {
  const chain = [];
  for (let p = first; p && !chain.includes(p); p = after.get(p.id)) chain.push(p);
  return chain;
}

// Which term counts today: the newest in force; with none, the newest that has begun; and
// before any has, the first. A term called off before it began never takes over.
function currentOf(chain) {
  const newest = [...chain].reverse();
  const begun = (p) => !(p.effectiveInDays > 0);
  return newest.find((p) => begun(p) && ["ok", "warn", null].includes(policyKind(p))) || newest.find(begun) || chain[0];
}

// Rows of policies → the ones to show. Each term gets `previous` and `current`, and the one
// that counts today also `past` (newest first) and `next`.
export function foldTerms(policies) {
  const ids = new Set(policies.map((p) => p.id));
  const after = new Map(policies.filter((p) => p.renews).map((p) => [p.renews, p]));
  return policies.filter((p) => !ids.has(p.renews)).map((first) => {
    const chain = chainFrom(first, after), current = currentOf(chain), at = chain.indexOf(current);
    chain.forEach((p, i) => { p.previous = chain[i - 1] || null; p.current = current; });
    current.past = chain.slice(0, at).reverse();
    current.next = chain[at + 1] || null;
    return current;
  });
}

// Every term of a policy that is still of use: the one that counts today and the next.
export const openTerms = (policy) => (policy.next ? [policy, policy.next] : [policy]);
export const isPastTerm = (policy) => Boolean(policy.current && policy.current !== policy && (policy.current.past || []).includes(policy));
export const isNextTerm = (policy) => Boolean(policy.current && policy.current !== policy && !isPastTerm(policy));
// The next term, unless it was called off.
export const comingTerm = (policy) => (policy.next && !statusIsEnded(policy.next.status) ? policy.next : null);
// The newest term that stands, which is the one to hold against the term before it.
export const latestTerm = (policy) => (policy.next && statusIsAffirmative(policy.next.status) ? policy.next : policy);

// ── This term against the last ──────────────────────────────────────────────
// → { was, now, diff, pct } a year, or null when either is not on file.
export function premiumChange(was, now) {
  const a = annualPremium(was), b = annualPremium(now);
  if (a == null || b == null) return null;
  return { was: a, now: b, diff: b - a, pct: a > 0 ? Math.round(((b - a) / a) * 1000) / 10 : null };
}
// "+14.8%", "−3%", "No change"
export function percentText(change) {
  if (!change || change.pct == null) return "";
  return change.pct === 0 ? (change.diff ? "Under 0.1%" : "No change") : `${change.pct > 0 ? "+" : "−"}${Math.abs(change.pct)}%`;
}

const plain = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9%$./]+/g, " ").trim();
function sameValue(a, b) {
  const x = limitAmounts(a), y = limitAmounts(b);
  return plain(a) === plain(b) || (x.length > 0 && String(x) === String(y));
}
// 1 up, -1 down, 0 when the two can't be put in order.
function direction(a, b) {
  const x = limitAmounts(a), y = limitAmounts(b);
  if (!x.length || x.length !== y.length) return 0;
  return y.every((n, i) => n >= x[i]) ? 1 : y.every((n, i) => n <= x[i]) ? -1 : 0;
}
const ORDER = ["dropped", "less", "changed", "more", "added"];

// What differs in the cover: [{ name, was, now, kind }]. `less` is worse for the client: a
// lower limit or a higher deductible. A cover the other term is silent about is "Not listed",
// which is not "Not covered".
export function coverChanges(was, now, type, defs = []) {
  const before = policySays(was, type, defs), rows = [];
  const after = new Map(policySays(now, type, defs).map((s) => [s.key, s]));
  const pairs = [...before.map((a) => [a, after.get(a.key)]), ...[...after.values()].filter((b) => !before.some((a) => a.key === b.key)).map((b) => [undefined, b])];
  for (const [a, b] of pairs) {
    const { name, fact, deductible } = b || a;
    const had = Boolean(a && a.carries), has = Boolean(b && b.carries);
    if (had && has) {
      // "Included" states no amount, so it can't be told from one.
      if (sameValue(a.value, b.value) || [a.value, b.value].includes("Included")) continue;
      const way = fact && !deductible ? 0 : direction(a.value, b.value) * (deductible ? -1 : 1);
      rows.push({ name, was: a.value, now: b.value, kind: ["less", "changed", "more"][way + 1] });
    } else if (had !== has && !(fact || deductible)) {
      const absent = (s) => (s ? "Not covered" : "Not listed");
      rows.push(had ? { name, was: a.value, now: absent(b), kind: "dropped" } : { name, was: absent(a), now: b.value, kind: "added" });
    }
  }
  return rows.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
}

export function compareTerms(was, now, type, defs) {
  const said = (label, key) => (plain(was[key]) !== plain(now[key]) ? [{ name: label, was: was[key] || "Not on file", now: now[key] || "Not on file", kind: "changed" }] : []);
  return {
    premium: premiumChange(was, now),
    facts: [...said("Insurer", "carrier"), ...said("Policy form", "form"), ...said("Named insured", "namedInsured")],
    covers: coverChanges(was, now, type, defs),
  };
}

// ── The desk's list ─────────────────────────────────────────────────────────
// Every policy with a term to hold its newest one against, the sharpest rise first.
// `rows` are policyRows. → [{ policy, asset, entity, was, now, premium }]
export function renewalRows(rows) {
  const out = rows.map((r) => { const now = latestTerm(r.policy); return { ...r, now, was: now.previous }; })
    .filter((r) => r.was).map((r) => ({ ...r, premium: premiumChange(r.was, r.now) }));
  const rise = (r) => (r.premium && r.premium.pct != null ? r.premium.pct : -Infinity);
  return out.sort((a, b) => rise(b) - rise(a) || a.asset.name.localeCompare(b.asset.name));
}
export const rosePast = (row, percent) => Boolean(row.premium && row.premium.pct != null && row.premium.pct > percent);

// The percentage typed, or null when it is not one.
export function risePercent(text) {
  const m = String(text ?? "").trim().match(/^(\d{1,3}(?:\.\d)?)\s*%?$/);
  return m ? Number(m[1]) : null;
}
