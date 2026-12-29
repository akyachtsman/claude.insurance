// logic/terms.js — pure: a policy's terms. Each renewal is a policy row of its own that
// names the term before it (`renews`). The app shows a policy once, as the term that counts
// today, with the earlier terms and the next one behind it.
import { limitAmounts } from "./standards.js";
import { policySays } from "./coverage-details.js";
import { annualPremium, isCarriedOver, isPastTerm, policyKind, statusIsAffirmative, statusIsEnded, statusIsNotRenewed, statusIsStopped, termsOf } from "./policies.js";

// Which term counts today: the newest in force; with none, the newest that has begun; and
// before any has, the first. A term that ran its course ended the ones before it, whatever
// their own dates say, or leave out. After a renewal that was cancelled, one set to renew by
// itself is not asked about again: the broker has said that the renewal did not hold. A last
// term that was not renewed was never taken up while the one before it has days left.
function currentOf(chain) {
  const begun = [...chain].reverse().filter((p) => !(p.effectiveInDays > 0));
  const declined = (p, before) => statusIsNotRenewed(p.status) && p === chain.at(-1) && before && before.renewalInDays > 0 && runs(before);
  const standing = begun.find((p, i) => runs(p) || statusIsAffirmative(p.status) || (statusIsEnded(p.status) && !statusIsStopped(p.status) && !declined(p, begun[i + 1])));
  return (standing && runs(standing) ? standing : begun[0]) || chain[0];
}
const runs = (p) => ["ok", "warn", null].includes(policyKind(p));

// Rows of policies → the ones to show. Each term gets `previous` and `current`, and the one
// that counts today also `next`, `later` (any after that one) and `past`: every other term, newest first. A renewal that
// was called off is among those, and a term may have several, beside the one that stood.
export function foldTerms(policies) {
  const byId = new Map(policies.map((p) => [p.id, p])), after = new Map();
  for (const p of policies) if (byId.has(p.renews)) after.set(p.renews, [...(after.get(p.renews) || []), p]);
  const started = (p) => p.effectiveInDays ?? -Infinity;
  return policies.filter((p) => !byId.has(p.renews)).map((first) => {
    const all = [first];
    for (const p of all) all.push(...(after.get(p.id) || []));
    // The line of terms ends at one that stands and nothing follows. With none, it is the line
    // with the newest term that stands, then that ran its course, and then the newest of all.
    const lineOf = (p) => { const line = [p]; while (line[0] !== first) line.unshift(byId.get(line[0].renews)); return line; };
    const newest = (line, is) => Math.max(-Infinity, ...line.filter(is).map(started));
    const ranOut = (p) => statusIsEnded(p.status) && !statusIsStopped(p.status) && started(p) <= 0;
    const rank = (p) => [!statusIsEnded(p.status), newest(lineOf(p), (t) => !statusIsEnded(t.status)), newest(lineOf(p), ranOut), started(p), !statusIsStopped(p.status), p.id];
    const above = (a, b) => { const i = a.findIndex((x, n) => x !== b[n]); return i >= 0 && a[i] > b[i]; };
    const last = all.filter((p) => !after.has(p.id)).reduce((a, b) => (above(rank(b), rank(a)) ? b : a));
    const chain = lineOf(last);
    const current = currentOf(chain);
    for (const p of all) { p.previous = byId.get(p.renews) || null; p.current = current; }
    const ahead = chain.slice(chain.indexOf(current) + 1).filter((p) => !statusIsEnded(p.status));
    current.next = ahead[0] || null;
    current.later = ahead.slice(1);
    current.past = all.filter((p) => p !== current && !ahead.includes(p)).sort((a, b) => started(b) - started(a));
    return current;
  });
}

// The one that counts today and those still to come: the terms a broker still works on.
export const openTerms = (policy) => termsOf(policy).filter((p) => !isPastTerm(p));
export const termById = (policies, id) => policies.flatMap(termsOf).find((p) => p.id === id) || null;
export const isNextTerm = (policy) => Boolean(policy.current && policy.current !== policy && !isPastTerm(policy));
// A renewal called off before its start. Of one whose start has passed the records can't tell
// whether it ran first, so its status and dates are shown as they are.
export const wasCalledOff = (policy) => isPastTerm(policy) && statusIsEnded(policy.status) && policy.effectiveInDays > 0;
// Whether a term took the place of the one before it: it stands or ran its course, or was
// stopped after it had begun, which is known where another was filed to follow it. One that
// ended while the term before it still counts today did not.
const tookOver = (p, terms) => terms.some((t) => t.renews === p.id)
  || !(statusIsStopped(p.status) || (statusIsEnded(p.status) && p.current && p.current === p.previous));
function followerOf(policy) {
  const terms = policy.current ? termsOf(policy.current) : [], after = terms.filter((p) => p.renews === policy.id);
  return after.find((p) => !statusIsEnded(p.status)) || after.find((p) => tookOver(p, terms)) || null;
}
// The term that took over from a past one before its own end date, or null.
export function cutShortBy(policy) {
  const next = isPastTerm(policy) ? followerOf(policy) : null;
  return next && next.effectiveInDays != null && next.effectiveInDays < (policy.renewalInDays ?? Infinity) ? next : null;
}
// Why a term can't start on this day, or "": the terms of a policy follow one another.
export function outOfOrder(policy, effective) {
  const before = policy.previous && policy.previous.effectiveDate, after = followerOf(policy);
  if (before && effective <= before) return "This term must start after the one before it did.";
  return after && after.effectiveDate && effective >= after.effectiveDate ? "This term must start before the next one on file does." : "";
}
// The term a policy was in on a day, for a loss: the newest that had begun, unless it had
// ended by then or may never have run. `policy` itself when no other fits.
export function termOn(policy, day) {
  const terms = termsOf(policy);
  const ran = (p) => p === policy || tookOver(p, terms);
  const begun = terms.filter((p) => ran(p) && p.effectiveDate && p.effectiveDate <= day);
  const on = begun.length ? begun.reduce((a, b) => (b.effectiveDate > a.effectiveDate ? b : a)) : policy;
  return !on.renewalDate || day <= on.renewalDate ? on : policy;
}
// The newest term that stands, which is the one to hold against the term before it.
export const latestTerm = (policy) => (policy.next && statusIsAffirmative(policy.next.status) ? policy.next : policy);

// ── This term against the last ──────────────────────────────────────────────
// → { was, now, diff, pct } a year, or null when either is not on file.
export function premiumChange(was, now) {
  const a = annualPremium(was), b = annualPremium(now);
  if (a == null || b == null) return null;
  return { was: a, now: b, diff: b - a, pct: a > 0 ? Math.round(((b - a) / a) * 10000) / 100 : null };
}
// "+14.8%", "−3%", "No change"
export function percentText(change) {
  if (!change || change.pct == null) return "";
  const pct = Math.round(Math.abs(change.pct) * 10) / 10;
  return pct === 0 ? (change.diff ? "Under 0.1%" : "No change") : `${change.pct > 0 ? "+" : "−"}${pct}%`;
}

const plain = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9%$./]+/g, " ").trim();
// A value as its amounts and whatever else it says ("replacement cost"). Two values are
// alike, or one is above the other, only where the rest agrees. A lone percentage is an amount.
const SHARE = /^\s*(\d+(?:\.\d+)?)\s*%(?:\s*deductible)?\s*$/i;
const PAIR = /^\s*\d{2,3}(?:\s*\/\s*\d{2,3}){1,2}\s*$/; // "100/300"
const AMOUNT = /(?:\$\s*\d[\d,]*(?:\.\d+)?|\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?(?=\s*(?:million|mm|m|thousand|k)\b))\s*(?:(?:million|mm|m|thousand|k)\b)?/g;
const FRAMING = /\b(?:per|each|person|accident|occurrence|limit|coverage|deductible|and|of)\b/g;
function valueOf(text) {
  const share = String(text || "").match(SHARE);
  const pair = PAIR.test(text) ? text.match(/\d+/g).map((n) => n * 1000) : null;
  const amounts = share ? [Number(share[1])] : pair || limitAmounts(text);
  const said = share ? "%" : pair ? "" : String(text || "").toLowerCase().replace(AMOUNT, " ").replace(FRAMING, " ");
  // What one amount is for: a person, or a whole accident.
  const basis = amounts.length === 1 ? (String(text).toLowerCase().match(/\b(?:person|accident|occurrence)\b/g) || []).join() : "";
  return { amounts, basis, rest: said.replace(/[^a-z0-9%]+/g, " ").trim() };
}
const isNone = (text) => /^\s*(?:no deductible|none|\$?0)\s*$/i.test(text || "");
// 1 up, -1 down, 0 the same, null when the two can't be put in order.
function direction(a, b) {
  if (plain(a) === plain(b) || (isNone(a) && isNone(b))) return 0;
  const x = valueOf(a), y = valueOf(b);
  if (isNone(a) || isNone(b)) return Math.max(...x.amounts, ...y.amounts) > 0 ? (isNone(a) ? 1 : -1) : null;
  if (!x.amounts.length || x.amounts.length !== y.amounts.length || x.rest !== y.rest || (x.basis && y.basis && x.basis !== y.basis)) return null;
  const up = y.amounts.some((n, i) => n > x.amounts[i]), down = y.amounts.some((n, i) => n < x.amounts[i]);
  return up && down ? null : up ? 1 : down ? -1 : 0;
}
const ORDER = ["dropped", "less", "changed", "more", "added"];

// Where the two terms state one cover by different lines (building in one, contents in the
// other) and one of them has both, each line is compared with its own.
function apart(before, after) {
  const has = (list, key) => list.some((s) => s.key === key);
  const own = (s) => `typed:${s.main.label}`;
  const split = new Set(before.filter((a) => {
    const b = after.find((s) => s.key === a.key);
    return b && a.main && b.main && a.main.label !== b.main.label && (has(before, own(b)) || has(after, own(a)));
  }).map((a) => a.key));
  return [before, after].map((list) => list.map((s) => (split.has(s.key) ? { ...s, key: own(s), name: s.main.name } : s)));
}

// A cover written down for this term, where nobody had checked the last one's, may not be new.
const isFirst = (was, a, b) => !a && b.carries && b.recordedOnly && !was.termsCheckedAt;

// What differs in the cover: [{ name, was, now, kind }]. `less` is worse for the client: a
// lower limit or a higher deductible. A cover the other term is silent about is "Not listed",
// which is not "Not covered".
export function coverChanges(was, now, type, defs = [], shown = null) {
  const [before, then] = apart(policySays(was, type, defs), policySays(now, type, defs)), rows = [];
  const after = new Map(then.map((s) => [s.key, s]));
  const hidden = (...says) => Boolean(shown) && says.every((s) => !s || (s.recordedOnly && !shown.has(s.key)));
  const pairs = [...before.map((a) => [a, after.get(a.key)]), ...[...after.values()].filter((b) => !before.some((a) => a.key === b.key)).map((b) => [undefined, b])];
  // Where the total of a list is only the sum of its items, they are compared one by one.
  const itemsTell = (a, b) => [a, b].some((s) => s && s.summed) && !(a && b && a.carries && b.carries && !(a.summed && b.summed));
  for (const [a, b] of pairs) {
    if (itemsTell(a, b) || isFirst(was, a, b)) continue;
    if (hidden(a, b)) continue;
    const { name, fact, deductible } = b || a;
    const had = Boolean(a && a.carries), has = Boolean(b && b.carries);
    if (had && has) {
      const way = direction(a.value, b.value);
      if (way === 0) continue;
      const better = way === null || (fact && !deductible) ? 0 : deductible ? -way : way;
      rows.push({ name, was: a.value, now: b.value, kind: ["less", "changed", "more"][better + 1] });
    } else if (had !== has && !(fact && (had ? a : b).value === "Included")) {
      // A fact, such as a deductible, that one term leaves out is a difference, not a cover lost.
      const absent = (s) => (s ? (fact ? "None" : "Not covered") : "Not listed");
      const kind = fact ? "changed" : had ? "dropped" : "added";
      rows.push(had ? { name, was: a.value, now: absent(b), kind } : { name, was: absent(a), now: b.value, kind });
    }
  }
  return rows.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
}

// Covers the new term says it leaves out, on which the last one was silent: not a loss that
// is known, and not "the same" either. → names
export function newlyDenied(was, now, type, defs = [], shown = null) {
  const before = new Set(policySays(was, type, defs).map((s) => s.key));
  return policySays(now, type, defs).filter((s) => !s.carries && !s.fact && !before.has(s.key) && !(shown && s.recordedOnly && !shown.has(s.key))).map((s) => s.name);
}

// `shown` holds the keys of the rows the brokerage shows its clients, for a page of theirs:
// a hidden one is left out unless the policy's own text names it. Without it, every row.
// → names of the covers recorded for the first time (isFirst)
export function firstRecorded(was, now, type, defs = [], shown = null) {
  const before = new Set(policySays(was, type, defs).map((s) => s.key));
  return policySays(now, type, defs).filter((s) => !before.has(s.key) && isFirst(was, null, s) && (!shown || shown.has(s.key))).map((s) => s.name);
}

// What was recorded for a term nobody has confirmed is a copy of the last one's, taken when
// it was filed, so a difference there only says that the last one was updated since. Such a
// pair is compared by what the policies' own text says.
const asTyped = (policy) => ({ ...policy, ...policy.typed, terms: {} });
export function compareTerms(before, after, type, defs, shown = null) {
  const [was, now] = isCarriedOver(after) ? [asTyped(before), asTyped(after)] : [before, after];
  const said = (label, key) => (plain(was[key]) !== plain(now[key]) ? [{ name: label, was: was[key] || "Not on file", now: now[key] || "Not on file", kind: "changed" }] : []);
  return {
    premium: premiumChange(was, now),
    facts: [...said("Insurer", "carrier"), ...said("Policy form", "form"), ...said("Named insured", "namedInsured")],
    covers: coverChanges(was, now, type, defs, shown),
    denied: newlyDenied(was, now, type, defs, shown),
    first: firstRecorded(was, now, type, defs, shown),
  };
}

// ── The desk's list ─────────────────────────────────────────────────────────
// Every policy with a term to hold its newest one against, the sharpest rise first. A
// newest term that was cancelled is no renewal, and its premium is not being charged.
// `rows` are policyRows. → [{ policy, asset, entity, was, now, premium }]
export function renewalRows(rows) {
  const out = rows.map((r) => { const now = latestTerm(r.policy); return { ...r, now, was: now.previous }; })
    .filter((r) => r.was && !statusIsStopped(r.now.status)).map((r) => ({ ...r, premium: premiumChange(r.was, r.now) }));
  const rise = (r) => (r.premium && r.premium.pct != null ? r.premium.pct : -Infinity);
  return out.sort((a, b) => rise(b) - rise(a) || a.asset.name.localeCompare(b.asset.name));
}
export const rosePast = (row, percent) => Boolean(row.premium && row.premium.pct != null && row.premium.pct > percent);

// The percentage typed, or null when it is not one.
export function risePercent(text) {
  const m = String(text ?? "").trim().match(/^(\d{1,3}(?:\.\d)?)\s*%?$/);
  return m ? Number(m[1]) : null;
}
