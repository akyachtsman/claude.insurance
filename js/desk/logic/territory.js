// desk/logic/territory.js — the states the brokerage works in. Each has its own
// panel on the desk, and a page shows one at a time. Pure but for the browser's
// storage, which is passed in (territory.test.mjs).
export const TERRITORY = [{ code: "CA", name: "California" }, { code: "FL", name: "Florida" }];
const KEY = "desk.state";

// The panel a state belongs to, or null outside the territory.
export function panelOf(state) {
  const code = String(state || "").trim().toUpperCase();
  return TERRITORY.some((t) => t.code === code) ? code : null;
}
export function panelName(code) { return (TERRITORY.find((t) => t.code === code) || { name: "" }).name; }

const browserStore = () => { try { return globalThis.localStorage || null; } catch { return null; } };

// The panel to open: the one the address names, else the last one used here.
export function deskState(hash = "", store = browserStore()) {
  const named = panelOf(new URLSearchParams(String(hash).split("?")[1] || "").get("state"));
  if (named) return named;
  let last = null;
  try { last = store && store.getItem(KEY); } catch { /* storage is off */ }
  return panelOf(last) || TERRITORY[0].code;
}
// The panel that shows somebody who writes in `states`: the one open if it does.
export const panelShowing = (states, open) => ((states || []).includes(open) ? open : (TERRITORY.find((t) => (states || []).includes(t.code)) || { code: open }).code);
export function setDeskState(code, store = browserStore()) {
  if (!panelOf(code)) return;
  try { if (store) store.setItem(KEY, panelOf(code)); } catch { /* storage is off: the address still says it */ }
}

// The same address, naming the panel it shows.
export function withState(hash, code) {
  const [path, query] = String(hash).split("?");
  const params = new URLSearchParams(query || "");
  params.set("state", code);
  return `${path}?${params}`;
}

// The company as it stands in one state. An insurer appoints a broker state by
// state; where a state has no answer of its own, the company's general one holds.
export function approvalIn(company, code) {
  const all = company.byState || {};
  if (!Object.hasOwn(all, code)) return company;
  const { network, since = "", partner = "" } = all[code];
  return { ...company, network, since, partner };
}

// The directory's companies that write in one state, each with its approval there.
export function writingIn(directory, code) {
  return { ...directory, companies: directory.companies.filter((c) => (c.states || []).includes(code)).map((c) => approvalIn(c, code)) };
}

// Every answer worth showing on the company's own page: one for each panel it is
// in, and the general one for its other states. Just the general one, unnamed,
// while no state has its own.
export function approvals(company) {
  const mine = TERRITORY.filter((t) => (company.states || []).includes(t.code));
  if (!mine.some((t) => Object.hasOwn(company.byState || {}, t.code))) return [{ name: "", company }];
  const rest = (company.states || []).some((s) => !panelOf(s));
  return [...mine.map((t) => ({ name: t.name, company: approvalIn(company, t.code) })), ...(rest ? [{ name: "Other states", company }] : [])];
}

// Directory rows by the states their company writes in, each with that state's
// approval. One that writes in both is in both panels; one in neither is in no
// panel, and `outside` finds it.
export function inPanel(rows, code) {
  return rows.filter((r) => (r.company.states || []).includes(code)).map((r) => ({ ...r, company: approvalIn(r.company, code) }));
}
export function outside(rows) { return rows.filter((r) => !(r.company.states || []).some(panelOf)); }
