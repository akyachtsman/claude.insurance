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
// (the broker altered the terms of the one chosen), open, or past (every date has gone by).
export function quoteSets(rows, now = new Date()) {
  const sets = new Map();
  for (const r of rows) {
    if (!sets.has(r.placement_id)) sets.set(r.placement_id, { id: r.placement_id, assetId: r.asset_id, assetName: r.asset_name, cover: r.cover, requestId: r.request_id, quotes: [] });
    sets.get(r.placement_id).quotes.push({
      id: r.id, company: r.company_name, surplus: r.market === "surplus", stage: r.stage, premium: Number(r.premium), period: r.premium_period,
      limits: r.limits || "", deductible: r.deductible || "", leavesOut: r.leaves_out || "", validUntil: r.valid_until || "",
      past: r.valid_until ? daysFromToday(r.valid_until, now) < 0 : false,
      seen: r.seen, chosenAt: r.chosen_at ? Date.parse(r.chosen_at) : null, changed: Boolean(r.chosen_changed),
    });
  }
  return [...sets.values()].map((s) => {
    s.quotes.sort((a, b) => a.past - b.past || yearly(a) - yearly(b) || a.company.localeCompare(b.company));
    const bound = s.quotes.find((q) => q.stage === "bound" || q.stage === "issued");
    const chosen = s.quotes.find((q) => q.chosenAt);
    const state = bound ? bound.stage : chosen ? (chosen.changed ? "changed" : "chosen") : s.quotes.every((q) => q.past) ? "past" : "open";
    return { ...s, state, pick: bound || chosen || null };
  });
}
// The sets that wait for the client.
export const toChoose = (sets) => sets.filter((s) => s.state === "open" || s.state === "changed");
export const canChoose = (set, q) => q.stage === "offered" && !q.past && !["bound", "issued"].includes(set.state) && !(q.chosenAt && !q.changed);
// Only a price that is lower than every other one still open, and only where there are two.
export function lowestOf(quotes) {
  const [a, b] = quotes.filter((q) => !q.past); // sorted
  return b && yearly(a) < yearly(b) ? a : null;
}

// What a broker typed as limits or a deductible → [[label, amount]]. Each line, or part
// after ";", is "Dwelling: $1,850,000" or "$1,850,000 dwelling"; anything else keeps
// its own words under `whole`, so nothing is guessed at or left out.
const AMOUNT = "(?:\\$\\d[\\d,]*(?:\\.\\d+)?\\s?(?:[KkMm]\\b)?|\\d+(?:\\.\\d+)?%)";
const NEXT = new RegExp(`\\n|;|,\\s+(?=${AMOUNT})`);
const LEADING = new RegExp(`^(${AMOUNT})\\s+(?!of\\b)([A-Za-z].*)$`);
export function parts(text, whole) {
  return text.split(NEXT).map((t) => t.trim()).filter(Boolean).map((t) => {
    const named = t.match(/^([^:$%]{1,60}):\s*(\S.*)$/);
    if (named) return [named[1].trim(), named[2]];
    const first = t.match(LEADING);
    return first ? [first[2], first[1].trim()] : [whole, t];
  });
}

// → [{ label, values: [string | null] }], a value for each quote; null where it says nothing.
export function compareRows(quotes) {
  const split = (get, whole, kind = "") => {
    const rows = new Map();
    quotes.forEach((q, i) => parts(get(q), whole).forEach(([label, value]) => {
      const text = !kind || label.toLowerCase().includes(kind) ? label : `${label} ${kind}`, key = text.toLowerCase();
      if (!rows.has(key)) rows.set(key, { label: text[0].toUpperCase() + text.slice(1), values: quotes.map(() => null) });
      const { values } = rows.get(key);
      values[i] = values[i] ? `${values[i]}, ${value}` : value;
    }));
    return rows.size ? [...rows.values()] : [{ label: whole, values: quotes.map(() => null) }];
  };
  return [
    ...split((q) => q.limits, "Limits"),
    ...split((q) => q.deductible, "Deductible", "deductible"),
    { label: "What it leaves out", values: quotes.map((q) => q.leavesOut || null) },
  ];
}

// The home page's line about one set.
export function setNotice(set) {
  const live = set.quotes.filter((q) => !q.past), n = live.length;
  if (set.state === "changed") return { title: `${set.pick.company} changed its quote for ${set.assetName}`, text: `${set.cover}. Look at the new terms and choose again.` };
  return {
    title: n === 1 ? `A quote for ${set.assetName}` : `${n} quotes to compare for ${set.assetName}`,
    text: `${set.cover}, ${n === 1 ? "" : "from "}${premiumOf(live[0])}.`,
  };
}
