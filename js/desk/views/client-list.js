// desk/views/client-list.js — the brokerage's checklist of the coverage rows clients
// see (#/desk/client-list): one for every client, with a panel for each state.
import { el } from "../../dom.js";
import { getCoveragePanel, getCoverageParameters } from "../../content.js";
import { loadChecklists, saveChecklist } from "../../supabase.js";
import { BANDS, LISTED_TYPES, isShown, startsShown } from "../../keep/logic/coverage-details.js";
import { changes, panelCount, withChoice } from "../logic/client-list.js";
import { TERRITORY, panelName } from "../logic/territory.js";
import { deskPage, emptyState, loadFailed, searchField, section, viewState } from "./shell.js";

const TYPE_TITLE = { auto: "Cars", home: "Homes" };
const BAND_TITLE = { top: "Most popular", common: "Common options", specialized: "Specialized options" };

export async function renderClientList(alive) {
  const head = { active: "settings", title: "What clients see", back: { href: "#/desk/settings", label: "Settings" },
    sub: "Ticked rows appear on every client's car or home page. There is no list for a single client." };
  let defs, lists;
  const panels = {};
  try {
    [defs, lists] = await Promise.all([getCoverageParameters(), loadChecklists(),
      ...TERRITORY.map(async ({ code }) => { panels[code] = await Promise.all(LISTED_TYPES.map((type) => getCoveragePanel(type, code))); })]);
  } catch (err) { console.warn("client list failed to load —", err.message); lists = { ok: false }; }
  if (!alive()) return;
  if (!lists.ok) { deskPage(head, [loadFailed(() => renderClientList(alive))]); return; }
  const byKey = new Map(LISTED_TYPES.flatMap((t) => defs[t]).map((d) => [d.key, d]));
  // What is on file and what is ticked now, kept while the broker moves between states.
  const states = Object.fromEntries(TERRITORY.map(({ code }) => [code, { ...lists.of(code), draft: lists.of(code).choices }]));
  deskPage({ ...head, states: (code) => statePanel({ code, panels: panels[code], byKey, st: states[code], alive }) }, []);
}

function statePanel({ code, panels, byKey, st, alive }) {
  const search = viewState("client-list", { query: "" });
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

  function rowNode(band, e) {
    const def = byKey.get(e.key);
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox", id: `list-${e.key}` } });
    box.addEventListener("change", () => change([{ band, key: e.key }], box.checked));
    redraw.push(() => { box.checked = isShown(band, e.key, st.draft); });
    return el("li", { attrs: { "data-key": e.key } }, [box, el("label", { attrs: { for: `list-${e.key}` } }, [
      el("b", { text: def.name }), el("code", { text: e.key }), el("span", { class: "card-sub", text: def.pays }),
    ])]);
  }
  function bandNode(panel, band, query) {
    const entries = panel[band].filter((e) => !query || `${byKey.get(e.key).name} ${e.key}`.toLowerCase().includes(query));
    if (!entries.length) return null;
    const rows = entries.map((e) => ({ band, key: e.key }));
    const all = (on, text) => el("button", { class: "btn", attrs: { type: "button", "aria-label": `${text}: ${TYPE_TITLE[panel.asset]}, ${BAND_TITLE[band]}` }, on: { click: () => change(rows, on) }, text });
    return el("div", { attrs: { "data-band": band } }, [
      el("div", { class: "d-ticks__head" }, [
        el("div", {}, [el("h3", { text: BAND_TITLE[band] }), el("p", { class: "card-sub", text: startsShown(band) ? "Starts ticked" : "Starts unticked" })]),
        all(true, "Tick all"), all(false, "Untick all"),
      ]),
      el("ul", { class: "d-ticks" }, entries.map((e) => rowNode(band, e))),
    ]);
  }
  function draw() {
    redraw.length = 0;
    const query = search.query.trim().toLowerCase();
    const found = panels.map((panel) => ({ panel, bands: BANDS.map((b) => bandNode(panel, b, query)).filter(Boolean) })).filter((x) => x.bands.length);
    host.replaceChildren(...(found.length ? found.map(({ panel, bands }) => {
      const count = el("p", { class: "card-sub" });
      redraw.push(() => { const n = panelCount(panel, st.draft); count.textContent = `${n.shown} of ${n.total} shown to clients`; });
      return section(TYPE_TITLE[panel.asset], [count, ...bands]);
    }) : [emptyState({ title: "No rows match.", text: "Try part of a name or a key." })]));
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
    const names = (list) => list.map((x) => byKey.get(x.key).name).join(", ");
    const body = [
      hides.length ? `Clients stop seeing: ${names(hides)}.` : "", shows.length ? `Clients start seeing: ${names(shows)}.` : "",
      ...hides.filter((h) => h.ask).map((h) => `Think twice about ${byKey.get(h.key).name}. ${h.ask}`),
    ].filter(Boolean);
    const ok = await window.House.confirm({ title: `Change the ${panelName(code)} list for every client?`, body: body.join(" "), confirm: "Save the list", opener: save });
    if (!ok || !alive()) return;
    say("");
    const done = window.House.busy(save, "Saving…");
    const draft = st.draft;
    const res = await saveChecklist(code, st.seen, draft);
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
