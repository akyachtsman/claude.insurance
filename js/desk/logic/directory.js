// desk/logic/directory.js — the brokerage's own underwriter list: database rows
// ↔ the shape markets.js reads, and what a broker typed → rows to save.
// Pure (directory.test.mjs).
import { COMPANY_KINDS, MARKET_NAMES, NETWORK, RISK_TYPES, TRAITS, US_STATES, traitsFor } from "./markets.js";
import { TERRITORY, panelOf } from "./territory.js";

// `seen` goes back with a change, so an entry changed since is not overwritten.
export function companyFrom(row) {
  return { id: row.id, name: row.name, kind: row.kind, market: row.market, network: row.network, since: row.since, partner: row.partner, states: row.states || [], strength: row.strength, byState: row.by_state || {}, seen: row.updated_at };
}
export function underwriterFrom(row) {
  const n = (v) => (v == null ? null : Number(v));
  return {
    id: row.id, company: row.company_id, name: row.name, title: row.title, email: row.email, phone: row.phone,
    about: row.about, submit: row.submit, needs: row.needs || [], writes: row.writes || [], welcomes: row.welcomes || [],
    declines: row.declines || [], min: n(row.min_value), max: n(row.max_value), days: row.days, seen: row.updated_at,
  };
}

// The questions about difficulties for the asset types chosen, once each.
export function traitsForTypes(types) { return [...new Set((types || []).flatMap((t) => traitsFor(t)))]; }
// How an underwriter can answer one; a side with no words is not a choice.
export function traitChoices(key) {
  const t = TRAITS[key];
  return [["", "Not known"], ...(t.good ? [["welcomes", t.good]] : []), ...(t.out ? [["declines", t.out]] : [])];
}

const line = (v) => String(v || "").trim().replace(/\s+/g, " ");
const text = (v) => String(v || "").trim();

// A broker's note cut into plain text and web addresses, so a page can link the
// addresses. Only https counts, and the full stop after one is not part of it.
export function linkParts(note) {
  const parts = [], s = String(note || "");
  let from = 0;
  for (const m of s.matchAll(/https:\/\/[a-z0-9][^\s<>"]*/gi)) {
    const href = m[0].replace(/[.,;:!?)\]'’”]+$/, "");
    if (m.index > from) parts.push({ text: s.slice(from, m.index) });
    parts.push({ text: href, href });
    from = m.index + href.length;
  }
  if (from < s.length) parts.push({ text: s.slice(from) });
  return parts;
}

export function readStates(typed) {
  const parts = String(typed || "").split(/[,;\n]+/).map((s) => line(s)).filter(Boolean);
  const states = [], unknown = [];
  for (const p of parts) {
    const hit = US_STATES.find(([code, name]) => code === p.toUpperCase() || name.toLowerCase() === p.toLowerCase());
    if (!hit) unknown.push(p);
    else if (!states.includes(hit[0])) states.push(hit[0]);
  }
  return { states, unknown };
}

export function money(typed) {
  const digits = String(typed || "").replace(/[$,\s]/g, "");
  if (!digits) return { value: null };
  return /^\d{1,12}(\.\d{1,2})?$/.test(digits) ? { value: Number(digits) } : { error: "Use numbers only, such as 850,000." };
}

const tooLong = (value, max) => (value.length > max ? `Keep this under ${max.toLocaleString("en-US")} characters.` : "");
function finish(row, errors) {
  const wrong = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
  return Object.keys(wrong).length ? { ok: false, errors: wrong } : { ok: true, row };
}

// Where approval is asked, for the states typed: once for each panel ("CA"), and
// once in general ("") for the rest. Only in general when the database holds one
// answer for all of them.
export function approvalScopes(typedStates, perState) {
  const { states } = readStates(typedStates);
  if (!perState) return [""];
  return [...TERRITORY.map((t) => t.code).filter((c) => states.includes(c)), ...(states.some((s) => !panelOf(s)) ? [""] : [])];
}
// The form's field for one: "network" in general, "network:CA" for a state.
export const scoped = (key, code) => (code ? `${key}:${code}` : key);

function approval(form, code) {
  const get = (k) => form[scoped(k, code)];
  const network = get("network"), partner = network === "partner" ? line(get("partner")) : "", since = network === "none" ? "" : line(get("since"));
  return { row: { network, since, partner }, errors: {
    [scoped("network", code)]: Object.hasOwn(NETWORK, network || "") ? "" : "Choose an answer.",
    [scoped("partner", code)]: network === "partner" && !partner ? "Name the partner you submit through." : tooLong(partner, 120),
    [scoped("since", code)]: tooLong(since, 20),
  } };
}

// True when saving the row would change nothing about the company.
export function sameCompany(row, company) {
  const flat = (all) => JSON.stringify(Object.keys(all || {}).sort().map((k) => [k, all[k].network, all[k].since || "", all[k].partner || ""]));
  return Boolean(company) && Object.entries(row).every(([k, v]) => (k === "by_state" ? flat(v) === flat(company.byState) : String(v) === String(company[k])));
}

// { ok, row } or { ok: false, errors: { field: message } }. `others` are the
// companies already on the list, without the one being edited.
export function companyRow(form, others = [], perState = false) {
  const { states, unknown } = readStates(form.states);
  const name = line(form.name);
  const asked = approvalScopes(form.states, perState).map((code) => ({ code, ...approval(form, code) }));
  const general = asked.find((a) => !a.code) || { row: { network: "none", since: "", partner: "" } };
  return finish({
    name, states, kind: form.kind, market: form.market, ...general.row, strength: line(form.strength),
    ...(perState ? { by_state: Object.fromEntries(asked.filter((a) => a.code).map((a) => [a.code, a.row])) } : {}),
  }, {
    ...Object.assign({}, ...asked.map((a) => a.errors)),
    name: !name ? "Enter the company's name." : tooLong(name, 120)
      || (others.some((c) => line(c.name).toLowerCase() === name.toLowerCase()) ? "This company is already on the list. Choose it above." : ""),
    kind: Object.hasOwn(COMPANY_KINDS, form.kind) ? "" : "Choose a type.", market: Object.hasOwn(MARKET_NAMES, form.market) ? "" : "Choose a market.",
    strength: tooLong(line(form.strength), 20),
    states: unknown.length ? `Not a US state: ${unknown.join(", ")}. Use codes such as CA, NV.` : states.length ? "" : "Enter at least one state. The finder needs it.",
  });
}

export function underwriterRow(form) {
  const name = line(form.name), title = line(form.title), email = text(form.email), phone = line(form.phone);
  const about = text(form.about), submit = text(form.submit);
  const needs = String(form.needs || "").split("\n").map(line).filter(Boolean);
  const writes = RISK_TYPES.filter((t) => (form.writes || []).includes(t));
  const asked = traitsForTypes(writes);
  const side = (which) => asked.filter((k) => (form.traits || {})[k] === which);
  const min = money(form.min), max = money(form.max), days = text(form.days);
  return finish({
    name, title, email, phone, about, submit, needs, writes, welcomes: side("welcomes"), declines: side("declines"),
    min_value: min.value ?? null, max_value: max.value ?? null, days: days === "" ? null : Number(days),
  }, {
    name: name ? tooLong(name, 120) : "Enter the underwriter's name.", title: tooLong(title, 120), phone: tooLong(phone, 40),
    email: email && !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(email) ? "Enter an email address, such as name@company.com." : tooLong(email, 254),
    writes: writes.length ? "" : "Choose at least one kind of asset.",
    min: min.error || "", max: max.error || (min.value != null && max.value != null && max.value < min.value ? "The highest value is below the lowest." : ""),
    days: days === "" || (/^\d{1,3}$/.test(days) && Number(days) <= 365) ? "" : "Enter a number of days, such as 3.",
    about: tooLong(about, 1000), submit: tooLong(submit, 500),
    needs: needs.length > 20 ? "Keep this to 20 lines." : tooLong(needs.join(","), 2000),
  });
}
