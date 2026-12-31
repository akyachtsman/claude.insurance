// desk/views/shell.js — the frame every Broker desk screen hangs in, and the
// small pieces they share. The desk is the brokerage's own portal (#/desk/…):
// its own address, menu and look, and none of the Keep's screens. It is built on
// the house components (styles/components.css), so its screens never take the
// `legacy-screen` class; css/desk.css holds only the frame and layout.
import { el, labelled, mount } from "../../dom.js";
import { go, previousRoute, replaceRoute } from "../../main.js";
import { icon } from "../../icons.js";
import { authEpoch, getUser, signOut } from "../../supabase.js";
import { linkParts } from "../logic/directory.js";
import { shortDay } from "../../keep/logic/format.js";
import { setButtonBusy, whileBusy } from "../../keep/views/shell.js";
import { RENEWAL_WINDOW } from "../logic/coverage.js";
import { TERRITORY, deskState, setDeskState, withState } from "../logic/territory.js";
import "../../../styles/components.js"; // sets window.House

const BRAND = "Harborline"; // the app, not the brokerage
const BROKER = ["broker"];
const STAFF = ["broker", "underwriter"];

// The desk's menu, in order: the single source for the side menu, the phone
// menu and who may open what. `key` is the sub-route ("" is #/desk itself). An
// underwriter works the queue and nothing else: the directory holds the
// brokerage's own notes about other underwriters.
export const DESK_NAV = [
  { key: "", label: "Coverage", icon: "shield", roles: BROKER },
  { key: "pipeline", label: "Pipeline", icon: "clipboard", roles: STAFF },
  { key: "renewals", label: "Renewals", icon: "swap", roles: BROKER },
  { key: "leads", label: "Leads", icon: "bell", roles: BROKER },
  { key: "underwriters", label: "Underwriters", icon: "user", roles: BROKER },
  { key: "finder", label: "Market finder", icon: "search", roles: BROKER },
  { key: "clients", label: "Clients", icon: "briefcase", roles: BROKER },
  { key: "outreach", label: "Outreach", icon: "mail", roles: BROKER },
  { key: "storms", label: "Storm watch", icon: "flood", roles: BROKER },
  { key: "settings", label: "Settings", icon: "lock", roles: STAFF },
];
// Detail pages, each under the menu entry it belongs to.
const DETAIL_OF = { underwriter: "underwriters", asset: "", cover: "", packet: "", policy: "", client: "clients", request: "pipeline", lead: "leads", placements: "pipeline", placement: "pipeline", "client-list": "settings" };
// Detail pages that fewer people may open than the menu entry above them.
const DETAIL_ROLES = { "client-list": BROKER, placements: BROKER, placement: BROKER };

export function menuKeyFor(sub) {
  const s = sub || "";
  return Object.prototype.hasOwnProperty.call(DETAIL_OF, s) ? DETAIL_OF[s] : s;
}
// Where this role starts, and whether it may open a route at all.
export function deskHome(role) { return role === "underwriter" ? "#/desk/pipeline" : "#/desk"; }
export function mayOpen(role, sub) {
  const item = DESK_NAV.find((n) => n.key === menuKeyFor(sub));
  const roles = Object.prototype.hasOwnProperty.call(DETAIL_ROLES, sub || "") ? DETAIL_ROLES[sub] : item && item.roles;
  return Boolean(roles && roles.includes(role));
}

const hrefOf = (key) => (key ? `#/desk/${key}` : "#/desk");

function navLinks(role, active, cls) {
  return DESK_NAV.filter((n) => n.roles.includes(role)).map((n) => el("a", {
    class: cls, attrs: { href: hrefOf(n.key), ...(n.key === active ? { "aria-current": "page" } : {}) },
  }, [icon(n.icon, { size: 20 }), el("span", { text: n.label })]));
}

async function leave(btn) {
  setButtonBusy(btn, "Signing out…");
  await signOut();
  go("#/keep/login/broker");
}

// `active` is the menu key; `title` the page's one h1; `back` the list a detail
// page falls back to when the person did not come from another desk page.
// `states`, on a page that differs by state, is (code) => that state's content:
// the page gets the California / Florida switch and one panel at a time.
export function deskPage({ active, title, sub, back, actions = [], states }, children) {
  const byState = states ? statePanels(states) : null;
  const user = getUser() || { name: "", role: "" };
  // The phone menu closes on a press, so its own button shows the wait.
  const signOutBtn = (cls, shows) => el("button", { class: cls, attrs: { type: "button" }, on: { click: (e) => leave(shows || e.currentTarget) } }, [el("span", { text: "Sign out" })]);

  const menuId = "desk-menu";
  const menuBtn = el("button", {
    class: "btn menu-btn", attrs: { type: "button", "aria-controls": menuId, "aria-expanded": "false" },
  }, [icon("menu", { size: 18 }), el("span", { text: "Menu" })]);
  const menuPop = el("div", { class: "menu-pop", attrs: { id: menuId, hidden: "hidden" } }, [
    ...navLinks(user.role, active, "menu-item d-menuitem"), signOutBtn("menu-item", menuBtn),
  ]);

  const node = el("div", { class: "d-frame" }, [
    el("aside", { class: "d-side" }, [
      el("a", { class: "d-brand", attrs: { href: deskHome(user.role) } }, [icon("shield", { size: 26 }), el("span", {}, [el("b", { text: BRAND }), el("span", { text: "Broker desk" })])]),
      el("nav", { class: "d-nav", attrs: { "aria-label": "Broker desk" } }, navLinks(user.role, active, "d-nav__link")),
      el("div", { class: "d-who" }, [
        el("b", { text: user.name }),
        el("span", { text: user.role === "underwriter" ? "Underwriter" : "Broker" }),
        signOutBtn("d-who__out"),
      ]),
    ]),
    el("header", { class: "d-top" }, [
      el("a", { class: "d-brand", attrs: { href: deskHome(user.role) } }, [icon("shield", { size: 24 }), el("span", {}, [el("b", { text: BRAND }), el("span", { text: "Broker desk" })])]),
      menuBtn, menuPop,
    ]),
    el("div", { class: "d-main" }, [
      el("div", { class: "page d-page" }, [
        back ? backControl(back) : null,
        el("div", { class: "d-head" }, [
          el("div", {}, [el("h1", { text: title }), sub ? el("p", { class: "d-sub", text: sub }) : null]),
          byState || actions.length ? el("div", { class: "d-head__acts" }, [byState && byState.tabs, ...actions]) : null,
        ]),
        ...[].concat(children), ...(byState ? byState.panels : []),
      ]),
    ]),
  ]);
  mount(node, { house: true });
  window.House.init(node);
  return node;
}

// One tab and one panel a state. Only the open panel has content, so nothing
// from the other state is on the page, in a search of it, or read out.
function statePanels(build) {
  const open = deskState(location.hash);
  const panels = TERRITORY.map(({ code }) => el("div", { class: "d-panel", attrs: { id: `desk-panel-${code}`, role: "tabpanel", "aria-labelledby": `desk-tab-${code}` } }));
  const show = (code) => {
    TERRITORY.forEach((t, i) => panels[i].replaceChildren(...(t.code === code ? [].concat(build(code)).filter(Boolean) : [])));
    setDeskState(code);
    replaceRoute(withState(location.hash, code));
  };
  const tabs = el("div", { class: "segmented", attrs: { role: "tablist", "aria-label": "Choose a state" } }, TERRITORY.map(({ code, name }) => el("button", {
    attrs: { type: "button", role: "tab", id: `desk-tab-${code}`, "aria-controls": `desk-panel-${code}`, "aria-selected": String(code === open), "data-state": code }, text: name,
  })));
  tabs.addEventListener("house:select", (e) => show(e.detail.tab.dataset.state));
  show(open);
  return { tabs, panels };
}

// A link's own click, once, unless it opens in another tab: the page stays on screen while
// the next one loads, and a second click would go on from there.
function onPlainClick(run) {
  let left = false;
  return { click: (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (left) return;
    left = true;
    run();
  } };
}
// The desk page this one was opened from, or null.
function cameFrom() {
  const prev = previousRoute();
  return prev && prev !== location.hash && prev.split("?")[0].split("/")[1] === "desk" ? prev : null;
}
// A link back to it, else to `href`. Truly back, not a new visit: following it forwards would
// make this page the next one's "previous", and two detail pages would point at each other for ever.
const returnLink = (cls, href, from, children) => el("a", { class: cls, attrs: { href: from || href }, on: onPlainClick(() => { if (from) history.back(); else go(href); }) }, children);
export const cancelLink = (href) => returnLink("btn", href, cameFrom(), [el("span", { text: "Cancel" })]);
// From one form to another that takes its place: neither Back nor Cancel returns to the first.
export const insteadLink = (href, text) => el("a", { attrs: { href }, text, on: onPlainClick(() => leaveTo(href)) });

// ← back to the desk page the person came from, else to the page's own list.
function backControl({ href, label }) {
  const from = cameFrom();
  const [, , sub = "", deeper] = (from || "").split("?")[0].split("/"); // "#/desk/finder?asset=1"
  // A list is named, the page's own list as the page names it; another detail page,
  // such as "#/desk/outreach/draft", is just "Back".
  const own = from && from.split("?")[0] === href ? { label } : null;
  const known = own || (from && !deeper ? DESK_NAV.find((n) => n.key === sub) : null);
  return returnLink("link-action d-back", href, from, [
    el("span", { attrs: { "aria-hidden": "true" }, text: "←" }),
    el("span", { text: from ? (known ? known.label : "Back") : label }),
  ]);
}

// ── What a list page remembers, so Back returns to the same search and filters.
// Dropped on every login change: one person's search is not the next one's.
let remembered = new Map();
let rememberedFor = null;
export function viewState(name, initial) {
  if (rememberedFor !== authEpoch()) { remembered = new Map(); rememberedFor = authEpoch(); }
  if (!remembered.has(name)) remembered.set(name, { ...initial });
  return remembered.get(name);
}

// ── Shared pieces ────────────────────────────────────────────────────────────
export function pill(text, cls = "") { return el("span", { class: `pill ${cls}`.trim(), text }); }

export function section(title, children, { sub, id } = {}) {
  return el("section", { class: "card d-section", attrs: id ? { id } : {} }, [
    el("h2", { text: title }), sub ? el("p", { class: "card-sub", text: sub }) : null, ...[].concat(children),
  ]);
}

export function facts(rows) {
  return el("dl", { class: "d-facts" }, rows.filter(([, v]) => v !== "" && v != null).map(([dt, dd]) =>
    el("div", {}, [el("dt", { text: dt }), el("dd", {}, [dd instanceof Node ? dd : el("span", { text: String(dd) })])])));
}

// A broker's note, with the web addresses in it as links.
export const linked = (note) => (note ? el("span", {}, linkParts(note).map((p) => (p.href
  ? el("a", { attrs: { href: p.href, target: "_blank", rel: "noopener noreferrer" }, text: p.text })
  : el("span", { text: p.text })))) : "");

// Puts text on the clipboard. Where the browser refuses, `field` is selected to copy by hand.
// `text` may be a promise, of null when there is nothing to copy after all: Safari only lets
// a press write to the clipboard at once, so it is handed the promise itself.
export async function copyText(text, field) {
  const words = Promise.resolve(text);
  try {
    if (typeof text !== "string" && window.ClipboardItem && navigator.clipboard.write) {
      await navigator.clipboard.write([new window.ClipboardItem({ "text/plain": words.then((t) => { if (t === null) throw new Error("nothing to copy"); return new Blob([t], { type: "text/plain" }); }) })]);
    } else {
      const ready = await words;
      if (ready === null) return false;
      await navigator.clipboard.writeText(ready);
    }
    return true;
  } catch {
    if (field && await words !== null) { field.focus(); field.select(); }
    return false;
  }
}

// An action that reads records again returns its promise, and its button is busy until then.
export function emptyState({ action, ...opts }) {
  const host = el("div", {});
  window.House.empty(host, { ...opts, action: action && { ...action, onClick: (e) => whileBusy(e.currentTarget, "Loading…", action.onClick) } });
  return host;
}

// A desk with no clients: none added yet (`then` says what comes once there is one), or
// none this database lets it read.
export function noClients(what, shared, then = "Their assets and policies then appear here.") {
  return shared ? emptyState({ title: "No clients yet.", text: `Add your first client. ${then}`, action: { label: "New client", onClick: () => go("#/desk/client/new") } }) : emptyState({
    title: `${what} are not shared with the desk yet.`,
    text: "They appear here once the brokerage is given access to its clients' records.",
  });
}

// For a page whose records could not be read: an empty list would be a lie.
export function loadFailed(retry) {
  return emptyState({ title: "This could not be loaded.", text: "Check your connection and try again. Nothing has been changed.", action: { label: "Try again", onClick: retry } });
}

export function searchField(placeholder, value, onInput) {
  const input = el("input", { class: "input", attrs: { type: "search", placeholder: `${placeholder}…`, "aria-label": placeholder, autocomplete: "off" } });
  input.value = value;
  input.addEventListener("input", () => onInput(input.value));
  return el("label", { class: "search" }, [icon("search", { size: 18 }), input]);
}

let fieldSeq = 0;
export function selectField(label, options, value, onChange) {
  const id = `d-f${++fieldSeq}`;
  const sel = el("select", { class: "input", attrs: { id } }, options.map(([v, t]) => el("option", { attrs: { value: v }, text: t })));
  sel.value = value;
  sel.addEventListener("change", () => onChange(sel.value));
  return labelled(label, sel);
}

export function choiceField(label, options, value, onChange = () => {}) {
  const node = selectField(label, options, value, onChange);
  return { node, input: node.querySelector("select") };
}
export function textField(label, value, { rows, hint, type = "text", mode, max } = {}) {
  const id = `d-e${++fieldSeq}`;
  const attrs = { id, autocomplete: "off", ...(max ? { maxlength: String(max) } : {}), ...(mode ? { inputmode: mode } : {}), ...(hint ? { "aria-describedby": `${id}-hint` } : {}) };
  const input = rows ? el("textarea", { class: "input", attrs: { ...attrs, rows: String(rows) } }) : el("input", { class: "input", attrs: { ...attrs, type } });
  input.value = value ?? "";
  return { input, node: labelled(label, input, hint ? el("p", { class: "card-sub", attrs: { id: `${id}-hint` }, text: hint }) : null) };
}

// ── Forms ────────────────────────────────────────────────────────────────────
export const typedIn = (fields) => Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, x.input.value]));
// Shows each mistake beside its field and goes to the first; true when there is none.
export function clean(pairs) {
  const all = pairs.flatMap(([fields, res]) => Object.entries(fields).map(([k, x]) => [x.input, res.errors[k] || ""]));
  for (const [input, words] of all) window.House.message(input, words, { after: input });
  const first = all.find(([, words]) => words);
  if (first) first[0].focus();
  return !first;
}

export function savingParts(label, home) {
  const save = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: label });
  const acts = el("div", { class: "d-formacts" }, [save, cancelLink(home)]);
  return { save, acts, say: (words) => window.House.message(save, words, { after: acts }) };
}
// Leave a finished form for `href`: Back skips the form, whatever page it was opened from.
export const leaveTo = (href) => { if ((previousRoute() || "").split("?")[0] === href) history.back(); else { replaceRoute(href, { leaving: true }); go(href); } };
// Why this login cannot add or change a client's records, said before anything is typed;
// null when it can. `access`: mayAddClients().
export function lockedNote(access, save) {
  if (access.may) return null;
  save.disabled = true;
  return el("p", { class: "banner d-banner", text: !access.ready ? "Saving here is not turned on yet."
    : access.ok ? "This is the shared demo login, so it cannot add or change clients' records. Sign in with your own broker login to save."
      : "We could not check whether you may save here. Reload the page to try again." });
}

// columns: { label, sort?: (row) => value, cell: (row) => Node | string }
export function dataTable(columns, rows, label) {
  const cell = (c, row) => {
    const v = c.cell(row);
    const td = el("td", {}, v instanceof Node ? [v] : []);
    if (!(v instanceof Node)) td.textContent = v == null ? "" : String(v);
    if (c.sort) { const s = c.sort(row); td.dataset.sortValue = s == null ? "" : String(s); }
    return td;
  };
  const table = el("table", { class: "table", attrs: { "aria-label": label } }, [
    el("thead", {}, [el("tr", {}, columns.map((c) => el("th", { attrs: { scope: "col" } }, [
      c.sort ? el("button", { class: "th-sort", attrs: { type: "button" }, text: c.label }) : el("span", { text: c.label }),
    ])))]),
    el("tbody", {}, rows.map((row) => el("tr", {}, columns.map((c) => cell(c, row))))),
  ]);
  window.House.sortable(table);
  return el("div", { class: "table-wrap", attrs: { tabindex: "0", role: "region", "aria-label": label } }, [table]);
}

export function rowLink(href, text) { return el("a", { class: "row-open", attrs: { href }, text }); }

export function dayText(days) {
  if (days == null) return "";
  const d = new Date(); d.setDate(d.getDate() + days);
  return shortDay(d);
}
// The day of an instant, given in milliseconds.
export const dateOf = shortDay;
export function renewText(days) {
  if (days == null) return "";
  return days >= 0 && days <= RENEWAL_WINDOW ? `${dayText(days)} (${days} day${days === 1 ? "" : "s"})` : dayText(days);
}
