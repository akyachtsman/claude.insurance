// desk/views/client-list.js — the brokerage's checklist of the coverage rows clients
// see (#/desk/client-list): one for every client, with a panel for each state.
import { waitsWhile } from "../../live.js";
import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getCoveragePanel, getCoverageParameters } from "../../content.js";
import { loadChecklists, saveChecklist } from "../../supabase.js";
import { BANDS, LISTED_TYPES, bandTitle, isShown, listOf, officialName, rowsIn, startsShown, tickKey } from "../../keep/logic/coverage-details.js";
import { changes, panelCount, withChoice } from "../logic/client-list.js";
import { TERRITORY, panelName } from "../logic/territory.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { deskPage, emptyState, loadFailed, searchField, viewState } from "./shell.js";

const TYPE_TITLE = { auto: "Cars", home: "Homes", business: "Businesses", "commercial-space": "Commercial property", "commercial-auto": "Business vehicles", watercraft: "Boats", valuables: "Valuables", other: "Land" };
// Kinds share row names ("Liability", "Deductible"), so these say which one.
const WHICH = { business: " (businesses)", "commercial-space": " (commercial property)", "commercial-auto": " (business vehicles)", watercraft: " (boats)", valuables: " (valuables)", other: " (land)" };

export async function renderClientList(alive) {
  const head = { active: "settings", title: "What clients see", back: { href: "#/desk/settings", label: "Settings" },
    sub: "Ticked rows appear on every client's page for that kind of asset. There is no list for a single client. “Commonly called” marks a name not yet checked against a published policy." };
  let defs, lists;
  const panels = {};
  try {
    [defs, lists] = await Promise.all([getCoverageParameters(), loadChecklists(),
      ...TERRITORY.map(async ({ code }) => { panels[code] = await Promise.all(LISTED_TYPES.map((type) => getCoveragePanel(type, code))); })]);
  } catch (err) { console.warn("client list failed to load —", err.message); lists = { ok: false }; }
  if (!alive()) return;
  if (!lists.ok) { deskPage(head, [loadFailed(() => renderClientList(alive))]); return; }
  const byKey = new Map(LISTED_TYPES.flatMap((t) => defs[listOf(t)]).map((d) => [d.key, d]));
  // What is on file and what is ticked now, kept while the broker moves between states.
  const states = Object.fromEntries(TERRITORY.map(({ code }) => [code, { ...lists.of(code), draft: lists.of(code).choices }]));
  deskPage({ ...head, states: (code) => statePanel({ code, panels: panels[code], byKey, st: states[code], alive }) }, []);
  waitsWhile(() => TERRITORY.some(({ code }) => { const { hides, shows } = changes(panels[code], states[code].choices, states[code].draft); return hides.length || shows.length; }));
}

function statePanel({ code, panels, byKey, st, alive }) {
  const search = viewState("client-list", { query: "", open: LISTED_TYPES.slice(0, 1) });
  const host = el("div", { class: "d-panel" });
  const pending = el("p", { class: "card-sub", attrs: { role: "status" } });
  const save = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: `Save the ${panelName(code)} list` });
  const reset = el("button", { class: "btn", attrs: { type: "button" }, text: "Back to the starting list" });
  const acts = el("div", { class: "d-formacts d-savebar" }, [save, reset, pending]);
  const say = (text) => window.House.message(save, text, { after: acts });
  const redraw = []; // each count and tick, drawn again after any change

  const change = (rows, on) => {
    for (const { band, key } of rows) st.draft = withChoice(st.draft, band, key, on);
    say("");
    redraw.forEach((fn) => fn());
  };

  function rowNode(panel, band, e) {
    const def = byKey.get(e.key), key = tickKey(panel.asset, e.key);
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox", id: `list-${key}` } });
    box.addEventListener("change", () => change([{ band, key }], box.checked));
    redraw.push(() => { box.checked = isShown(band, key, st.draft); });
    return el("li", { attrs: { "data-key": key } }, [box, el("label", { attrs: { for: `list-${key}` } }, [
      el("b", { text: def.name }), el("code", { text: key }), el("span", { class: "card-sub", text: officialName(def) }), el("span", { class: "card-sub", text: def.pays }),
    ])]);
  }
  function bandNode(panel, band, query) {
    const entries = rowsIn(panel, band).filter((e) => !query || `${byKey.get(e.key).name} ${byKey.get(e.key).official} ${tickKey(panel.asset, e.key)}`.toLowerCase().includes(query));
    if (!entries.length) return null;
    const rows = entries.map((e) => ({ band, key: tickKey(panel.asset, e.key) }));
    const all = (on, text) => el("button", { class: "btn", attrs: { type: "button", "aria-label": `${text}: ${TYPE_TITLE[panel.asset]}, ${bandTitle(band, panel.asset)}` }, on: { click: () => change(rows, on) }, text });
    return el("div", { attrs: { "data-band": band } }, [
      el("div", { class: "d-ticks__head" }, [
        el("div", {}, [el("h3", { text: bandTitle(band, panel.asset) }), el("p", { class: "card-sub", text: startsShown(band) ? "Starts ticked" : "Starts unticked" })]),
        all(true, "Tick all"), all(false, "Untick all"),
      ]),
      el("ul", { class: "d-ticks" }, entries.map((e) => rowNode(panel, band, e))),
    ]);
  }
  function draw() {
    redraw.length = 0;
    const query = search.query.trim().toLowerCase();
    const found = panels.map((panel) => ({ panel, bands: BANDS.map((b) => bandNode(panel, b, query)).filter(Boolean) })).filter((x) => x.bands.length);
    host.replaceChildren(...(found.length ? found.map(({ panel, bands }) => {
      const count = el("span", { class: "card-sub" });
      redraw.push(() => { const n = panelCount(panel, st.draft); count.textContent = `${n.shown} of ${n.total} shown to clients`; });
      // One kind of asset at a time: a state's whole list is over two hundred rows.
      const open = Boolean(query) || search.open.includes(panel.asset);
      const node = el("details", { class: "card d-section d-cover", attrs: { "data-asset": panel.asset, ...(open ? { open: "open" } : {}) } }, [
        el("summary", {}, [el("h2", { text: TYPE_TITLE[panel.asset] }), count, icon("chevron-down", { size: 20 })]), ...bands,
      ]);
      node.addEventListener("toggle", () => {
        if (!search.query.trim()) search.open = LISTED_TYPES.filter((t) => (t === panel.asset ? node.open : search.open.includes(t)));
      });
      return node;
    }) : [emptyState({ title: "No rows match.", text: "Try part of a name, an official name or a key." })]));
    redraw.push(() => {
      const { hides, shows } = changes(panels, st.choices, st.draft);
      const n = hides.length + shows.length;
      pending.textContent = n ? `${n} ${n === 1 ? "change" : "changes"} not saved` : "";
      save.disabled = !n;
      reset.disabled = !Object.keys(st.draft).length;
    });
    redraw.forEach((fn) => fn());
  }

  reset.addEventListener("click", () => { st.draft = {}; say(""); redraw.forEach((fn) => fn()); });
  save.addEventListener("click", async () => {
    const { hides, shows } = changes(panels, st.choices, st.draft);
    const name = (x) => `${byKey.get(x.key).name}${WHICH[x.asset] || ""}`;
    const names = (list) => list.map(name).join(", ");
    const body = [
      hides.length ? `Clients stop seeing: ${names(hides)}.` : "", shows.length ? `Clients start seeing: ${names(shows)}.` : "",
      ...hides.filter((h) => h.ask).map((h) => `Think twice about ${name(h)}. ${h.ask}`),
    ].filter(Boolean);
    const ok = await window.House.confirm({ title: `Change the ${panelName(code)} list for every client?`, body: body.join(" "), confirm: "Save the list", opener: save });
    if (!ok || !alive()) return;
    say("");
    const done = setButtonBusy(save, "Saving…");
    const draft = st.draft;
    const res = await done.last(saveChecklist(code, st.seen, draft));
    if (!alive()) return;
    done();
    if (!res.ok) {
      say(res.stale ? "Another broker has changed this list since you opened the page. Nothing was saved. Reload to see their version." : "That was not saved. Check your connection and try again.");
      return;
    }
    Object.assign(st, { choices: draft, seen: res.stamp });
    redraw.forEach((fn) => fn());
    window.House.toast(`The ${panelName(code)} list is saved.`);
  });

  draw();
  return [el("div", { class: "toolbar d-toolbar" }, [searchField("Search rows by name or key", search.query, (v) => { search.query = v; draw(); })]), host, acts];
}
