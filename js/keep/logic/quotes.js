// keep/logic/quotes.js — the quotes a broker shows a client, side by side: rows of
// public.client_quotes ↔ one set for each cover being placed, where each set stands,
// and the rows of the comparison. Pure (quotes.test.mjs).
import { daysFromToday } from "./days.js";

const yearly = (q) => (q.period === "mo" ? q.premium * 12 : q.premium);
const dollars = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const premiumOf = (q) => `${dollars(q.premium)} / ${q.period}`;
// A monthly price beside a yearly one compares only once both are for a year.
export const yearlyNote = (q) => (q.period === "mo" ? `${dollars(yearly(q))} for a year` : "");

// Lowest premium first, and those past their date last. `state`: bound (a policy is on its way), issued, chosen, changed
// (the broker altered the terms of the one chosen), lapsed (the one chosen is past its date and
// another is not), open, or past (every date has gone by).
export function quoteSets(rows, now = new Date()) {
  const sets = new Map();
  for (const r of rows) {
    if (!r.asset_id) continue; // the client has removed what it was for
    if (!sets.has(r.placement_id)) sets.set(r.placement_id, { id: r.placement_id, assetId: r.asset_id, assetName: r.asset_name, cover: r.cover, requestId: r.request_id, quotes: [] });
    sets.get(r.placement_id).quotes.push({
      id: r.id, company: r.company_name, surplus: r.market === "surplus", stage: r.stage, premium: Number(r.premium), period: r.premium_period,
      limits: r.limits || "", deductible: r.deductible || "", leavesOut: r.leaves_out || "", validUntil: r.valid_until || "",
      // Its last day is for choosing by; once bound, the cover does not end with it.
      past: r.stage === "offered" && r.valid_until ? daysFromToday(r.valid_until, now) < 0 : false,
      seen: r.seen, chosenAt: r.chosen_at ? Date.parse(r.chosen_at) : null, changed: Boolean(r.chosen_changed),
    });
  }
  return [...sets.values()].map((s) => {
    s.quotes.sort((a, b) => a.past - b.past || yearly(a) - yearly(b) || a.company.localeCompare(b.company));
    const bound = s.quotes.find((q) => q.stage === "bound" || q.stage === "issued");
    const chosen = s.quotes.find((q) => q.chosenAt);
    const state = bound ? bound.stage : s.quotes.every((q) => q.past) ? "past" : !chosen ? "open" : chosen.past ? "lapsed" : chosen.changed ? "changed" : "chosen";
    return { ...s, state, pick: bound || chosen || null };
  });
}
// The sets that wait for the client.
export const toChoose = (sets) => sets.filter((s) => ["open", "changed", "lapsed"].includes(s.state));
export const canChoose = (set, q) => q.stage === "offered" && !q.past && !["bound", "issued"].includes(set.state) && !(q.chosenAt && !q.changed);
// Only a price that is lower than every other one still open, and only where there are two.
export function lowestOf(quotes) {
  const [a, b] = quotes.filter((q) => !q.past); // sorted
  return b && yearly(a) < yearly(b) ? a : null;
}

// What a broker typed as limits or a deductible → [{ label, amount, text }]. A line, or part
// after ";", holds "Dwelling: $1,850,000" or "$1,850,000 dwelling", and more of them after a
// comma or a slash. One that does not come apart into such pairs is only its own `text`.
const AMOUNT = "(?:\\$\\d[\\d,]*(?:\\.\\d+)?\\s?(?:[KkMm]\\b)?|\\d+(?:\\.\\d+)?%)";
const STARTS = `(?=${AMOUNT}|[^:$%,;/]{1,60}:)`;
const APART = [/$^/, new RegExp(`,\\s+${STARTS}`), new RegExp(`,\\s+${STARTS}|\\s+/\\s+${STARTS}`)];
const LEADING = new RegExp(`^(${AMOUNT})\\s+(?!of\\b)([A-Za-z].*)$`);
const TWO = new RegExp(`:|,\\s+${AMOUNT}`), MORE = new RegExp(`[:,]|${AMOUNT}`);
function pair(text) {
  const named = text.match(/^([^:$%]{1,60}):\s*(\S.*)$/);
  if (named) return TWO.test(named[2]) ? null : { label: named[1].trim(), amount: named[2], text };
  const first = text.match(LEADING);
  return first && !MORE.test(first[2]) ? { label: first[2], amount: first[1].trim(), text } : null;
}
export function parts(text) {
  return text.split(/\n|;/).map((t) => t.trim()).filter(Boolean).flatMap((line) => {
    for (const apart of APART) {
      const pairs = line.split(apart).map((t) => pair(t.trim()));
      if (pairs.every(Boolean)) return pairs;
    }
    return [{ label: "", amount: "", text: line }];
  });
}

// → [{ label, values: [string | null] }], a value for each quote; null where it says nothing.
// An amount has its own row only when every quote that says anything names it the same way.
// The rest stand together in the broker's words, so a quote that puts it another way is
// never shown as not stating it.
export function compareRows(quotes) {
  const group = (get, whole, rest, kind = "") => {
    const said = quotes.map((q) => parts(get(q))), stating = said.filter((p) => p.length);
    const key = (p) => p.label.toLowerCase();
    const shared = [...new Set((stating[0] || []).map(key))].filter((k) => k && stating.every((ps) => ps.some((p) => key(p) === k)));
    const rows = shared.map((k) => {
      const { label } = stating[0].find((p) => key(p) === k), text = kind && !k.includes(kind) ? `${label} ${kind}` : label;
      return { label: text[0].toUpperCase() + text.slice(1), values: said.map((ps) => ps.filter((p) => key(p) === k).map((p) => p.amount).join(", ") || null) };
    });
    const others = said.map((ps) => ps.filter((p) => !shared.includes(key(p))).map((p) => p.text).join("\n"));
    if (!rows.length || others.some(Boolean)) rows.push({ label: rows.length ? rest : whole, values: others.map((t, i) => t || (said[i].length ? "Nothing else listed" : null)) });
    return rows;
  };
  return [
    ...group((q) => q.limits, "Limits", "Other limits"),
    ...group((q) => q.deductible, "Deductible", "Other deductibles", "deductible"),
    { label: "What it leaves out", values: quotes.map((q) => q.leavesOut || null) },
  ];
}

// The home page's line about one set.
export function setNotice(set) {
  const live = set.quotes.filter((q) => !q.past), n = live.length;
  if (set.state === "changed") return { title: `${set.pick.company} changed its quote for ${set.assetName}`, text: `${set.cover}. Look at the new terms and choose again.` };
  if (set.state === "lapsed") return { title: `The quote you chose for ${set.assetName} has ended`, text: `${set.cover}. Choose another, or ask for a new one.` };
  return {
    title: n === 1 ? `A quote for ${set.assetName}` : `${n} quotes to compare for ${set.assetName}`,
    text: `${set.cover}, ${n === 1 ? "" : "from "}${premiumOf(live[0])}.`,
  };
}
