// keep/logic/quotes.js — the quotes a broker shows a client, side by side: rows of
// public.client_quotes ↔ one set for each cover being placed, where each set stands,
// and the rows of the comparison. Pure (quotes.test.mjs).
import { daysFromToday, isoDay } from "./days.js";
import { exactUsd, quotedPremium } from "./format.js";

const key = (t) => String(t || "").trim().toLowerCase();
const yearly = (q) => (q.period === "mo" ? Math.round(q.premium * 1200) / 100 : q.premium); // to the cent, so equal prices tie
// A monthly price beside a yearly one compares only once both are for a year.
export const yearlyNote = (q) => (q.period === "mo" ? `${exactUsd(yearly(q))} for a year` : "");

// Lowest premium first, and those past their date last. `state`: bound (a policy is on its way), issued, chosen, changed
// (the broker altered the terms of the one chosen), lapsed (the one chosen is past its date and
// another is not), withdrawn (the one chosen was taken back: it is the `pick`, not among the
// `quotes`, which may be none), open, or past (every date has gone by).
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
    const gone = s.quotes.find((q) => q.stage === "withdrawn");
    s.quotes = s.quotes.filter((q) => q !== gone);
    s.quotes.sort((a, b) => a.past - b.past || yearly(a) - yearly(b) || a.company.localeCompare(b.company));
    const bound = s.quotes.find((q) => q.stage === "bound" || q.stage === "issued");
    const chosen = s.quotes.find((q) => q.chosenAt);
    const state = bound ? bound.stage : gone ? "withdrawn" : s.quotes.every((q) => q.past) ? "past" : !chosen ? "open" : chosen.past ? "lapsed" : chosen.changed ? "changed" : "chosen";
    return { ...s, state, pick: bound || gone || chosen || null };
  });
}
// A bound quote whose policy is on file, though the broker has not said so on the placement, is
// `filed`: by the same insurer, from the day it was chosen on. An older one there is another cover.
export function markFiled(sets, policiesOf) {
  const isIts = (q) => (p) => key(p.carrier) === key(q.company) && p.effectiveDate >= isoDay(new Date(q.chosenAt));
  return sets.map((s) => ({ ...s, filed: Boolean(s.state === "bound" && s.pick.chosenAt && policiesOf(s.assetId).some(isIts(s.pick))) }));
}

// The sets the home page names: until the policy is issued, a chosen one too, since the
// client can still change their mind and is not covered yet.
export const underWay = (sets) => sets.filter((s) => !s.filed && !["issued", "past"].includes(s.state));
// Where a cover the asset lacks already stands, when it has been quoted: what its button says
// instead of offering to ask for it. Null when there is nothing the client can act on.
export function quoteFor(sets, assetId, title) {
  const about = sets.filter((s) => s.assetId === assetId && key(s.cover) === key(title) && !s.filed);
  // Quotes still to choose from come before one that was bound earlier.
  const set = about.find((s) => ["open", "changed", "chosen"].includes(s.state)) || about.find((s) => s.state === "bound");
  if (!set) return null;
  return { set, text: set.state === "bound" ? "Bound · see quote" : set.state === "chosen" ? "Quote chosen" : set.quotes.filter((q) => !q.past).length > 1 ? "Compare quotes" : "See quote" };
}
export const canChoose = (set, q) => q.stage === "offered" && !q.past && !["bound", "issued"].includes(set.state) && !(q.chosenAt && !q.changed);
// Only a price that is lower than every other one still open, and only where there are two.
export function lowestOf(quotes) {
  const [a, b] = quotes.filter((q) => !q.past); // sorted
  return b && yearly(a) < yearly(b) ? a : null;
}

// What a broker typed as limits or a deductible → [{ label, amount, text }], one for each line
// or part after ";". Only "Dwelling: $1,850,000" is taken apart, at its colon. Anything else is
// its own `text`: reading names out of free wording got amounts wrong.
export function parts(text) {
  return text.split(/\n|;/).map((t) => t.trim()).filter(Boolean).map((line) => {
    const [, label = "", amount = ""] = line.match(/^([^:\d$%]{1,60}):\s*([^:]+)$/) || [];
    return { label: label.trim(), amount, text: line };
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
  if (set.state === "withdrawn") return { title: `The quote you chose for ${set.assetName} is no longer available`, text: `${set.cover}, ${set.pick.company}. ${n ? "Choose another, or wait to hear from your broker." : "Your broker will be in touch."}` };
  if (set.state === "chosen") return { title: `You chose ${set.pick.company} for ${set.assetName}`, text: `${set.cover}, ${quotedPremium(set.pick)}. You are not covered by it until your broker confirms it is bound.` };
  if (set.state === "bound") return { title: `${set.pick.company} is bound for ${set.assetName}`, text: `${set.cover}. Your broker has arranged it, and the policy comes next.` };
  return {
    title: n === 1 ? `A quote for ${set.assetName}` : `${n} quotes to compare for ${set.assetName}`,
    text: `${set.cover}, ${n === 1 ? "" : "from "}${quotedPremium(live[0])}.`,
  };
}
