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

// Directory rows by the states their company writes in. One that writes in both
// is in both panels; one in neither is in no panel, and `outside` finds it.
export function inPanel(rows, code) { return rows.filter((r) => (r.company.states || []).includes(code)); }
export function outside(rows) { return rows.filter((r) => !(r.company.states || []).some(panelOf)); }
