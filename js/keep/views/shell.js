// keep/views/shell.js — shared chrome + UI helpers for the Keep portal.
// The app frame (page/appBar), the header menus (notifications, account,
// search/command palette), origin-aware back navigation, the demo ribbon,
// reminder controls, document download helpers, and the small shared
// formatters (money, dates, asset/policy icons, coverage pills, avatars).
// Extracted from views/keep.js so the page-view functions stay separate from
// the chrome they hang in. Pure presentation — no page-specific logic.
import { el } from "../../dom.js";
import { go, previousRoute } from "../../main.js";
import { icon } from "../../icons.js";
import { assetMeta } from "../logic/asset-meta.js";
import { policyKind, policyType, policyRows, statusText, REMINDER_SCHEDULE } from "../logic/policies.js";
import { KEEP_ACTIONS, matchActions, searchRecords } from "../logic/search.js";
import { buildPdf, docLines, docName } from "../logic/docfile.js";
import { requestStages, stageInfo, statusDisplay } from "../logic/requests.js";
import { entityColorSuffix as colorSuffix, entityAvatarIcon, isIndividual } from "../logic/entity-display.js";
import { viewerMayOpen } from "../logic/sharing.js";
import { authEpoch, getUser, getEntities, getEntity, getPrefs, getShared, getUnread, savePrefs, signOut, viewing } from "../../supabase.js";
// The house page script (claude.directives templates/styles/components.js,
// verbatim — never edit it here). It is a classic IIFE that sets window.House;
// importing it for its side effect puts it on the module graph, so it loads
// before anything below calls House.typeahead and is cache-busted with the
// rest of MODULES in index.html.
import "../../../styles/components.js";

// Broker of record (demo). Single source for the name shown across the portal;
// policy-level agent comes from the policy record itself.
const BROKER_NAME = "Rosa Alvarez";

// The Relationships map is fully auto-laid-out — the user never drags boxes, so
// there are no per-browser saved positions to persist. Every render places nodes
// purely from the orchestrated layout (see keep/relmap.js orchestrate).

// Persist the drag-reordered order of the entity Cards grid (per browser), as an
// array of entity ids. Empty/absent → fall back to the default (name) order.
const CARD_ORDER_KEY = "keep:entity-card-order";
function loadCardOrder() {
  try { const v = JSON.parse(localStorage.getItem(CARD_ORDER_KEY)); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function saveCardOrder(ids) {
  try { localStorage.setItem(CARD_ORDER_KEY, JSON.stringify(ids)); }
  catch (e) { /* storage unavailable — ignore */ }
}

function reminderNote() {
  return el("p", { class: "k-note" }, [
    icon("bell", { size: 14 }),
    el("span", { text: getPrefs().email ? " We email you before a policy renews. Choose when in " : " Your renewal reminders are off. Turn them on in " }),
    ilink("#/keep/account", "Account settings"), el("span", { text: "." }),
  ]);
}

// The Account page's renewal reminders. A choice shows only once it is saved, because
// notify-renewal sends by what is on the profile.
function buildReminderSettings() {
  const epoch = authEpoch();
  let prefs = getPrefs();
  const chips = REMINDER_SCHEDULE.map((d) => {
    const chip = el("button", { class: "k-chiptog", attrs: { type: "button" } }, [el("span", { text: `${d} day${d === 1 ? "" : "s"}` })]);
    chip.addEventListener("click", () => change(chip, {
      ...prefs,
      schedule: prefs.schedule.includes(d) ? prefs.schedule.filter((x) => x !== d) : [...prefs.schedule, d],
    }));
    return chip;
  });
  const label = el("span", { class: "k-switch__label" });
  const sw = el("button", { class: "k-switch", attrs: { type: "button", role: "switch", "aria-label": "Email reminders" } }, [el("span", { class: "k-switch__track" }), label]);
  sw.addEventListener("click", () => change(sw, { ...prefs, email: !prefs.email }));
  const note = el("p", { class: "k-setnote", attrs: { role: "status" } });

  const show = (problem) => {
    sw.classList.toggle("on", prefs.email);
    sw.setAttribute("aria-checked", String(prefs.email));
    label.textContent = prefs.email ? "On" : "Off";
    sw.disabled = false;
    chips.forEach((chip, i) => {
      const on = prefs.schedule.includes(REMINDER_SCHEDULE[i]);
      chip.classList.toggle("on", on);
      chip.setAttribute("aria-pressed", String(on));
      chip.disabled = !prefs.email;
    });
    note.textContent = problem || (prefs.email && !prefs.schedule.length
      ? "Choose at least one day, or no reminders are sent."
      : "Changes save to your profile automatically.");
  };
  async function change(control, next) {
    [sw, ...chips].forEach((c) => { c.disabled = true; });
    const { ok } = await savePrefs(next, epoch);
    if (ok) prefs = next;
    show(ok ? "" : "This wasn't saved. Please try again.");
    control.focus();
  }
  show();

  return detailGroup("bell", "Renewal reminders", [
    el("div", { class: "k-setrow" }, [
      el("div", {}, [el("div", { class: "k-setrow__t", text: "Email reminders" }), el("div", { class: "k-setrow__s", text: "Get an email before each policy renews." })]),
      sw,
    ]),
    el("div", { class: "k-setlabel", text: "Remind me before each renewal at:" }),
    el("div", { class: "k-chiprow" }, chips),
    el("div", { class: "k-setrow" }, [
      el("div", {}, [el("div", { class: "k-setrow__t", text: "Send to" }), el("div", { class: "k-setrow__s", text: getUser().email })]),
    ]),
    note,
  ]);
}

// ── small helpers ────────────────────────────────────────────────────────────
// Put a submit or action button into its busy state ("Adding…", "Saving…") and
// return a function that puts it back. The label is the button's first <span>,
// and the idle text is read from it, so a caller cannot restore a different
// label from the one it started with.
function setButtonBusy(btn, busyLabel) {
  const label = btn.querySelector("span");
  const idle = label.textContent;
  btn.setAttribute("disabled", "disabled");
  label.textContent = busyLabel;
  return () => { btn.removeAttribute("disabled"); label.textContent = idle; };
}

// An inline text link in a table cell or a credit line.
function ilink(href, text) {
  return el("a", { class: "k-ilink", attrs: { href }, text });
}

// A titled group on the Account, Add entity and policy pages: a small icon and
// a heading over its content.
function detailGroup(iconName, title, children) {
  return el("div", { class: "k-grp" }, [
    el("h2", { class: "k-grp__h" }, [icon(iconName, { size: 15 }), el("span", { text: title })]),
    ...[].concat(children),
  ]);
}

// A labelled form field: the label text above its input.
function field(label, input) {
  return el("label", { class: "k-fld" }, [el("span", { text: label }), input]);
}

// The error line under a form, announced when its text is set.
function formError() {
  return el("p", { class: "k-error", attrs: { role: "alert" } });
}

// A titled section on an asset page: heading, one-line subtitle, then content.
function detailSection(title, sub, children) {
  return el("section", { class: "k-sec" }, [
    el("h2", { text: title }),
    el("p", { class: "k-sub2", text: sub }),
    ...[].concat(children),
  ]);
}

// The panel a detail page opens with: what is wrong and what to do about it.
// `kind` is out (no cover in force), gap (cover is short) or ok; `rows` are its items.
function noticePanel(kind, title, text, rows = []) {
  return el("section", { class: `k-notice k-notice--${kind}` }, [
    el("div", { class: "k-notice__h" }, [
      icon(kind === "ok" ? "check" : "alert", { size: 22 }),
      el("div", {}, [el("h2", { text: title }), el("p", { text })]),
    ]),
    ...rows,
  ]);
}

// One of the home page's report panels: an icon and heading, a count (a
// link or a plain label), and its rows.
function reportCard(iconName, title, count, rows) {
  return el("section", { class: "k-report" }, [
    el("div", { class: "k-report__h" }, [
      el("h2", {}, [icon(iconName, { size: 18 }), el("span", { text: title })]),
      count,
    ]),
    el("div", { class: "k-report__list" }, rows),
  ]);
}

// A list of [label, value] pairs.
function defList(rows) {
  return el("dl", { class: "k-pg" }, rows.map(([dt, dd]) =>
    el("div", {}, [el("dt", { text: dt }), el("dd", { text: dd })])));
}

function money(v) {
  // `== null`, not `!v`: money(0) returned "" and a legitimate zero rendered
  // blank. Two call sites already worked around it with `|| "$0"`.
  if (v == null || !Number.isFinite(Number(v))) return "";
  const n = Number(v), sign = n < 0 ? "-" : "", a = Math.abs(n);
  // >= 999500 rounds INTO the millions: at the old >= 1000000 boundary, 999500
  // took the K branch and rendered "$1000K" instead of "$1.0M".
  if (a >= 999500) return sign + "$" + (a / 1000000).toFixed(a % 1000000 ? 1 : 0) + "M";
  if (a >= 1000) return sign + "$" + Math.round(a / 1000) + "K";
  return sign + "$" + a;
}

// Generate + download a placeholder PDF for a demo document (no real file is
// stored; see js/keep/docfile.js). Named after the document.
function downloadDocument(name, context) {
  const bytes = buildPdf(docLines(name, context));
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i) & 0xff;
  saveFile(`${name}.pdf`, "application/pdf", arr);
}

// Hand the person a file made in the page.
function saveFile(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el("a", { attrs: { href: url, download: name } });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadButton(doc, context) {
  const name = docName(doc); // accepts a string or a { name, kind } record
  const b = el("button", { class: "btn btn-icon", attrs: { type: "button", title: `Download ${name}`, "aria-label": `Download ${name}` } }, [icon("download", { size: 15 })]);
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); downloadDocument(name, context); });
  return b;
}

// A document row: the document (optionally linking to its policy) plus a
// download button. `context` lines are embedded in the generated PDF.
function docItem(doc, href, context, dataDoc) {
  const name = docName(doc); // accepts a string or a { name, kind } record
  const label = href
    ? el("a", { class: "k-doclink", attrs: { href } }, [icon("doc", { size: 15 }), el("span", { text: name })])
    : el("span", { class: "k-doclink" }, [icon("doc", { size: 15 }), el("span", { text: name })]);
  const row = el("div", { class: "k-docrow" }, [label, downloadButton(doc, context)]);
  if (dataDoc) row.setAttribute("data-doc", dataDoc);
  return row;
}

// A single Download control per policy that opens a menu of its documents to
// pick from — keeps rows compact when a policy carries several documents.
// Uses the shared .k-pop popover (closes on outside-click / Escape / scroll);
// the menu is fixed-positioned so the table's overflow container can't clip it.
function docDownloadMenu(policy, asset, entity) {
  const docs = policy.documents || [];
  const context = [policy.line, asset.name, entity.name];
  const caret = el("span", { class: "k-dd__caret" }, [icon("chevron-down", { size: 14 })]);
  const trigger = el("button", {
    class: "btn",
    attrs: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false", title: "Download a document" },
  }, [icon("download", { size: 15 }), el("span", { text: `${docs.length} document${docs.length === 1 ? "" : "s"}` }), caret]);

  const menu = el("div", { class: "k-dd__menu", attrs: { role: "menu" } }, docs.map((d) => {
    const name = docName(d);
    const item = el("button", { class: "k-dd__item", attrs: { type: "button", role: "menuitem" } }, [
      icon("doc", { size: 15 }), el("span", { class: "k-dd__itxt", text: name }), icon("download", { size: 14 }),
    ]);
    item.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); downloadDocument(name, context); closeKeepMenus(); });
    return item;
  }));

  const pop = el("div", { class: "k-pop k-dd" }, [trigger, menu]);
  const place = () => {
    const r = trigger.getBoundingClientRect();
    menu.style.left = `${Math.round(Math.min(r.left, window.innerWidth - menu.offsetWidth - 12))}px`;
    const below = r.bottom + 6, mh = menu.offsetHeight;
    menu.style.top = `${Math.round(below + mh > window.innerHeight - 8 ? r.top - 6 - mh : below)}px`;
  };
  trigger.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const isOpen = pop.classList.contains("is-open");
    closeKeepMenus();
    if (!isOpen) { pop.classList.add("is-open"); trigger.setAttribute("aria-expanded", "true"); place(); }
  });
  return pop;
}

function ribbon() {
  return el("div", { class: "k-ribbon" }, [
    icon("lock", { size: 15 }),
    el("span", { text: "Demo account — live data, secured by row-level security" }),
  ]);
}

// Bound an open panel from its MEASURED top so it cannot run past the bottom
// of the viewport. `.k-menu`'s CSS carries `max-height: calc(100vh - 124px)`,
// which subtracts a ribbon plus a single-line bar — and the real top moves
// with the ribbon's height, the text size and the zoom. Measured at 740x300
// with the chrome at 2x, the panel ran 39px past the viewport and stranded its
// last link even after scrolling (Codex, #275). CSS cannot read an element's
// own offset, so the figure is computed here.
//
// ⚠️ NO MINIMUM HEIGHT, AND THAT IS THE WHOLE POINT. This read
// `Math.max(120, …)` when it shipped in #276, which DEFEATED the bound it was
// written to be: where the room below the panel is under 120px the floor wins
// and assigns more height than exists. Measured at 740x300 — real room 81px,
// applied 120px, the panel 27px past the viewport and "Documents" unreachable
// even after scrolling the panel, i.e. exactly the defect #275 closed, reopened
// by its own fix (Codex, #276). A cramped scrollable panel is honest; one whose
// last link cannot be reached is not. `Math.max(0, …)` only guards against a
// trigger that is itself below the fold, which a sticky app bar never is.
//
// ⚠️ The clear is BELT, and labelled a survivor up front: deleting it passes
// every scenario. `.k-menu` is `position: absolute`, so its top does not depend
// on its own height and measuring through a stale height gives the same answer.
// Kept because that is a property of the CSS rather than of this function — a
// panel ever positioned in flow would make the measurement self-referential,
// and the failure then would be a bound that creeps on every resize.
//
// The bottom is the VISIBLE screen's, `window.visualViewport`, not
// `innerHeight` (design.md → iPhone and iPad, owner ruling 2026-10-25): on a
// phone the on-screen keyboard shrinks the visual viewport and leaves the
// layout viewport alone, so a bound taken from `innerHeight` runs the panel's
// end under the keyboard. Menus are re-bounded when the visual viewport
// changes. (The app-bar search's list is placed by House.typeahead's own fit,
// which reads the visual viewport the same way.)
function boundMenu(panel) {
  if (!panel) return;
  panel.style.maxHeight = "";
  const top = panel.getBoundingClientRect().top;
  const vv = window.visualViewport;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  // 12px of breathing room so the last item is not flush to the edge.
  const room = Math.max(0, Math.round(bottom - top - 12));
  panel.style.maxHeight = `${room}px`;
}

// ── App-bar menus (click-to-open popovers) ───────────────────────────────────
function closeKeepMenus() {
  document.querySelectorAll(".k-pop.is-open").forEach((p) => {
    p.classList.remove("is-open");
    const t = p.querySelector("[aria-expanded]");
    if (t) t.setAttribute("aria-expanded", "false");
    // ⚠️ BELT, and labelled a survivor up front: deleting this passes every
    // scenario. `popover()` sets `maxHeight` on EVERY open, so a stale value is
    // always overwritten before it can be seen, and between close and the next
    // open the panel is `display: none`. Kept on two narrow grounds — it leaves
    // no inline style behind for a reader or a future layout pass to puzzle
    // over, and a caller that ever opens a panel WITHOUT going through
    // `popover()` then gets `.k-menu`'s CSS fallback rather than a pixel height
    // measured at some other viewport size.
    const m = p.querySelector(".k-menu");
    if (m) m.style.maxHeight = "";
  });
}
// Close the landing command box's dropdown. (The app-bar search is the house
// type-ahead list, which closes itself on Esc and on a press outside.)
function closeKeepSearch() {
  document.querySelectorAll(".k-cmd.is-open").forEach((s) => s.classList.remove("is-open"));
}
if (typeof document !== "undefined" && !document.__keepMenusInit) {
  document.__keepMenusInit = true;
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".k-pop")) closeKeepMenus();
    if (!e.target.closest(".k-cmd")) closeKeepSearch();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeKeepMenus(); closeKeepSearch(); } });
  // Fixed-positioned popovers (e.g. the Documents download menu inside a scroll
  // container) don't follow their trigger on scroll — close them instead.
  // ⚠️ BUT NOT A SCROLL INSIDE THE PANEL ITSELF. This listener is on `window`
  // with capture, and scroll does not bubble but IS caught capturing, so a
  // panel that scrolls its own overflow was closing itself the moment it was
  // used — which would have made `.k-menu`'s new `overflow-y: auto` useless
  // and left the clipped links just as unreachable. A scroll originating in an
  // open menu is not a page scroll.
  window.addEventListener("scroll", (e) => {
    if (e.target instanceof Element && e.target.closest(".k-menu")) return;
    closeKeepMenus();
  }, true);
  // ⚠️ A BOUND MEASURED AT OPEN TIME GOES STALE. The pixel value above is
  // computed once, on open, and then OVERRIDES `.k-menu`'s responsive CSS
  // fallback — so a menu opened in a tall viewport and then rotated, or opened
  // before the window was shortened, keeps a height the viewport no longer has.
  // Measured: opened at 740x900 the bound is 788px; shrink to 740x300 and the
  // panel stays open at 788px, 38px past the viewport, with "Documents"
  // unreachable after scrolling (Codex, #276). Re-measuring rather than closing
  // is deliberate — mobile browsers fire `resize` when the URL bar shows or
  // hides, and closing a menu the client is mid-way through using would be a
  // worse answer than keeping it correctly bounded.
  // A panel whose own popover has been hidden by a breakpoint (the compact nav
  // above 1129px) cannot be interacted with, so it is closed instead: leaving
  // it `.is-open` would have it reappear already open on the way back down.
  const rebound = () => {
    document.querySelectorAll(".k-pop.is-open").forEach((p) => {
      if (!p.offsetParent && getComputedStyle(p).position !== "fixed") closeKeepMenus();
      else boundMenu(p.querySelector(".k-menu"));
    });
  };
  // On the next frame, not in the event: WebKit can deliver `resize` before
  // the new width's media queries have laid out, so the breakpoint test above
  // still saw the hidden popover as visible and left it open (S30 failed 4 of
  // 8 on tablet + iphone on unchanged main, 2026-10-25).
  const later = () => requestAnimationFrame(rebound);
  window.addEventListener("resize", later);
  // The on-screen keyboard resizes the VISUAL viewport only, so `resize` on
  // window does not fire for it in iPhone Safari.
  if (window.visualViewport) window.visualViewport.addEventListener("resize", later);
}

// ── Search / command dropdowns ───────────────────────────────────────────────
// One row in a results dropdown (records or actions). Anchors carry the href so
// navigation works natively; the parent clears + closes on click.
// `option` makes it a row of the house type-ahead list (`.list-option`, not a
// Tab stop: focus stays in the field and ↓ ↑ move through the rows).
function resultRow(r, tag, { option = false } = {}) {
  return el("a", { class: option ? "k-sresult list-option" : "k-sresult", attrs: option ? { href: r.href, tabindex: "-1" } : { href: r.href } }, [
    el("span", { class: "k-sresult__ic" }, [icon(r.icon, { size: 16 })]),
    el("div", { class: "k-sresult__main" }, [
      el("div", { class: "k-sresult__t", text: r.label }),
      el("div", { class: "k-sresult__s", text: r.sub || r.hint || "" }),
    ]),
    el("span", { class: "k-sresult__tag", text: tag }),
  ]);
}

// The actions the search offers: for someone viewing another's records, only pages
// they may open.
const actionsFor = (q, limit) => matchActions(q, Infinity).filter((a) => mayFollow(a.href)).slice(0, limit);

const RECORD_TAGS = { entity: "Entity", asset: "Asset", policy: "Policy", document: "Document" };

// Top-nav search box: searches the user's records and surfaces matching actions.
// It is the HOUSE type-ahead list (design.md §16, House.typeahead): this page
// fills the list as the text changes, and the house script owns the rest — the
// combobox/listbox/option roles, opening it under the field, ↓ ↑ through the
// rows, Enter or a tap to pick, Esc or a press outside to close, and placing it
// inside the VISIBLE screen (above the iPhone keyboard when below has no room).
// It replaced this file's own placeSearchPanel(), which S32 had caught hanging
// the list off the left of a phone screen.
// ⚠️ The house list CLOSES when it has no choices, so the old "No matches for …"
// line is gone: a list with nothing to pick is not shown (design.md §16).
function searchBox() {
  const input = el("input", { class: "k-search__in", attrs: { type: "search", placeholder: "Search entities, policies, documents…", "aria-label": "Search the Keep", autocomplete: "off" } });
  const panel = el("div", { class: "k-search__panel list-pop" });
  const wrap = el("div", { class: "k-search" }, [el("span", { class: "k-search__ic" }, [icon("search", { size: 18 })]), input, panel]);
  // Bound once, here: the roles and listeners belong to these two nodes for as
  // long as the app bar exists. A missing house script is a load failure the
  // page should show, not a search box that silently does nothing.
  window.House.typeahead(input, panel);

  // The page owns the words: refill on every change, empty when there is no
  // query. The house script watches the list and opens, moves or closes it.
  function render() {
    const q = input.value.trim();
    if (!q) { panel.replaceChildren(); return; }
    const rows = [];
    const records = searchRecords(q, getEntities(), 6);
    const actions = actionsFor(q, 4);
    if (records.length) {
      rows.push(el("div", { class: "k-search__lbl list-head", text: "Your records" }));
      records.forEach((r) => rows.push(resultRow(r, RECORD_TAGS[r.type] || "", { option: true })));
    }
    if (actions.length) {
      rows.push(el("div", { class: "k-search__lbl list-head", text: "Actions" }));
      actions.forEach((a) => rows.push(resultRow(a, "Action", { option: true })));
    }
    panel.replaceChildren(...rows);
  }

  input.addEventListener("input", render);
  input.addEventListener("focus", () => { if (input.value.trim()) render(); });
  // A pick (Enter on the active row, or a tap) navigates; the list has already
  // closed. The field is cleared and released so the bar returns to rest.
  input.addEventListener("house:pick", (e) => {
    const href = e.detail.option.getAttribute("href");
    input.value = "";
    panel.replaceChildren();
    input.blur();
    if (href) go(href);
  });
  // A tap is a pick too, and the row's own link then goes to the same hash,
  // which the router does not see as a second change.
  // A MODIFIED click (Ctrl/Cmd/Shift/Alt: a new tab or window) is not a pick:
  // it is stopped here, in the capture phase, before the house script's own
  // click listener on the list can treat it as one and move this tab too. The
  // link's native default still runs, so the browser opens it where asked.
  panel.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) e.stopPropagation();
  }, true);
  return wrap;
}

// Landing "command" box: free-text intent → suggested actions (and records),
// with default suggestion chips when empty. Drives the "what would you like to
// accomplish today?" prompt.
const LANDING_SUGGESTIONS = ["request-enhancement", "audit", "documents", "add-entity"];
function landingCommand() {
  const input = el("input", { class: "k-cmd__in", attrs: { type: "text", placeholder: "Try “add an entity”, “audit my policies”, “download a document”…", "aria-label": "What would you like to do?", autocomplete: "off" } });
  const goBtn = el("button", { class: "k-cmd__go", attrs: { type: "button", "aria-label": "Go" } }, [icon("arrow-right", { size: 20 })]);
  const panel = el("div", { class: "k-cmd__panel" });
  const wrap = el("div", { class: "k-cmd" }, [
    el("div", { class: "k-cmd__bar" }, [el("span", { class: "k-cmd__ic" }, [icon("spark", { size: 20 })]), input, goBtn]),
    panel,
  ]);
  let firstHref = null;

  function render() {
    const q = input.value.trim();
    panel.replaceChildren();
    firstHref = null;
    if (!q) { wrap.classList.remove("is-open"); return; }
    const actions = actionsFor(q, 5);
    const records = searchRecords(q, getEntities(), 4);
    if (actions.length) {
      panel.appendChild(el("div", { class: "k-search__lbl", text: "Suggested actions" }));
      actions.forEach((a) => { if (!firstHref) firstHref = a.href; panel.appendChild(resultRow(a, "Action")); });
    }
    if (records.length) {
      panel.appendChild(el("div", { class: "k-search__lbl", text: "In your account" }));
      records.forEach((r) => { if (!firstHref) firstHref = r.href; panel.appendChild(resultRow(r, RECORD_TAGS[r.type] || "")); });
    }
    if (!actions.length && !records.length) {
      panel.appendChild(el("div", { class: "k-search__empty", text: `I didn't find anything for “${q}”. Try “add an entity” or “audit my policies”.` }));
    }
    wrap.classList.add("is-open");
  }
  function submit() { if (firstHref) { go(firstHref); } }

  input.addEventListener("input", render);
  input.addEventListener("focus", () => { if (input.value.trim()) render(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
  goBtn.addEventListener("click", submit);
  panel.addEventListener("click", (e) => { if (e.target.closest("a")) wrap.classList.remove("is-open"); });

  const chips = LANDING_SUGGESTIONS
    .map((id) => KEEP_ACTIONS.find((a) => a.id === id))
    .filter(Boolean)
    .map((a) => el("a", { class: "btn", attrs: { href: a.href } }, [icon(a.icon, { size: 15 }), el("span", { text: a.label })]));

  return el("div", { class: "k-cmd-wrap" }, [wrap, el("div", { class: "k-cmd__chips" }, chips)]);
}

function popover(trigger, panel, alignRight) {
  const wrap = el("div", { class: `k-pop${alignRight ? " k-pop--right" : ""}` });
  trigger.setAttribute("aria-haspopup", "true");
  trigger.setAttribute("aria-expanded", "false");
  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const open = !wrap.classList.contains("is-open");
    closeKeepMenus();
    if (open) {
      wrap.classList.add("is-open");
      trigger.setAttribute("aria-expanded", "true");
      boundMenu(panel);
    }
  });
  wrap.appendChild(trigger);
  wrap.appendChild(panel);
  return wrap;
}

// Notifications come from policies that are expiring or lapsed (the renewal signal).
// A message from the broker comes first.
function buildNotifications() {
  const out = getUnread().map((m) => ({ kind: "msg", icon: "mail", text: m.subject, sub: `New message from ${BROKER_NAME}`, href: "#/keep/messages" }));
  for (const { policy: p, asset: a } of policyRows(getEntities())) {
    const k = policyKind(p);
    if (k === "warn") out.push({ kind: "warn", text: `${p.line} expires in ${p.renewalInDays} days`, sub: `${a.name} · renew soon`, href: `#/keep/policy/${p.id}` });
    else if (k === "exp") out.push({ kind: "exp", text: `${p.line} has lapsed`, sub: `${a.name} · action needed`, href: `#/keep/policy/${p.id}` });
  }
  return out;
}

function notifMenu() {
  const items = buildNotifications();
  const trigger = el("button", { class: "k-iconbtn", attrs: { type: "button", "aria-label": `Notifications${items.length ? ` (${items.length})` : ""}` } },
    [icon("bell", { size: 20 }), items.length ? el("span", { class: "k-dot" }) : null]);
  const panel = el("div", { class: "k-menu k-notif" }, [
    el("div", { class: "k-notif__title", text: `Notifications${items.length ? ` · ${items.length}` : ""}` }),
    ...(items.length
      ? items.map((n) => el("a", { class: "k-notif__item", attrs: { href: n.href } }, [
          el("span", { class: `k-notif__dot k-notif__dot--${n.kind}` }, [icon(n.icon || "alert", { size: 16 })]),
          el("div", {}, [el("div", { class: "k-notif__txt", text: n.text }), el("div", { class: "k-notif__sub", text: n.sub })]),
        ]))
      : [el("div", { class: "k-notif__empty", text: "You're all caught up." })]),
  ]);
  return popover(trigger, panel, true);
}

function accountMenu() {
  const user = getUser();
  const trigger = el("button", { class: "k-av k-av--btn", attrs: { type: "button", "aria-label": "Account menu" } }, [el("span", { text: user.initials })]);
  const panel = el("div", { class: "k-menu" }, [
    el("div", { class: "k-menu__head" }, [
      el("span", { class: "k-av" }, [el("span", { text: user.initials })]),
      el("div", {}, [
        el("div", { class: "k-menu__name", text: user.name }),
        el("div", { class: "k-menu__email", text: user.email }),
      ]),
    ]),
    el("a", { attrs: { href: "#/keep/review" } }, [icon("clipboard", { size: 18 }), el("span", { text: "Coverage review" })]),
    el("a", { attrs: { href: "#/keep/messages" } }, [icon("mail", { size: 18 }), el("span", { text: "Messages" })]),
    el("a", { attrs: { href: "#/keep/requests" } }, [icon("spark", { size: 18 }), el("span", { text: "My requests" })]),
    el("a", { attrs: { href: "#/keep/updates" } }, [icon("book", { size: 18 }), el("span", { text: "Insurance updates" })]),
    getShared().length ? el("a", { attrs: { href: "#/keep/shared" } }, [icon("handshake", { size: 18 }), el("span", { text: "Shared with you" })]) : null,
    el("a", { attrs: { href: "#/keep/account" } }, [icon("user", { size: 18 }), el("span", { text: "Account settings" })]),
    el("a", { attrs: { href: "#/keep/security" } }, [icon("shield", { size: 18 }), el("span", { text: "Security & privacy" })]),
    el("a", { attrs: { href: "#/keep/documents" } }, [icon("doc", { size: 18 }), el("span", { text: "Documents" })]),
    el("a", { attrs: { href: "#/keep/help" } }, [icon("spark", { size: 18 }), el("span", { text: "Help" })]),
    el("div", { class: "k-menu__sep" }),
    signOutButton("k-menu__item k-menu__danger"),
  ]);
  return popover(trigger, panel, true);
}

// Sign out of Supabase Auth, clear the cache, return to login.
function signOutButton(cls) {
  const btn = el("button", { class: cls, attrs: { type: "button" } }, [icon("lock", { size: 18 }), el("span", { text: "Sign out" })]);
  btn.addEventListener("click", async () => { await signOut(); go("#/keep/login"); });
  return btn;
}

// The app bar's primary destinations, in ONE place because they are rendered
// TWICE — as the wide `.k-nav` strip and as the compact `.k-navmenu` popover
// that replaces it below the bar's intrinsic width. Two hand-maintained copies
// is how `.k-nav` came to hold five links while the account menu (the only
// other way around below 760px) carried just one of them, leaving Entities,
// Assets and Policies unreachable on a phone. Add a destination here and both
// renderers pick it up; S29 asserts the two sets are equal, so a renderer that
// stops consulting this list fails rather than silently dropping a link.
// ⚠️ Every `icon` here must name a `<symbol id="icon-…">` in index.html's
// sprite. `icon()` builds a `<use href="#icon-NAME">` and an unknown name
// renders an EMPTY svg with no error anywhere — the silent-failure shape this
// repo keeps paying for. The names below are the vocabulary already used for
// these same concepts elsewhere, not new art: `ent-company` from
// `entity-display.js`'s `entityAvatarIcon`, `briefcase` from `ASSET_META`.
const KEEP_NAV = [
  { label: "Home", href: "#/keep", key: "home", icon: "home" },
  { label: "Entities", href: "#/keep/list", key: "list", icon: "ent-company" },
  { label: "Assets", href: "#/keep/assets", key: "assets", icon: "briefcase" },
  { label: "Policies", href: "#/keep/insurance", key: "insurance", icon: "shield" },
  { label: "Documents", href: "#/keep/documents", key: "documents", icon: "doc" },
];

// The compact form of `.k-nav`, shown exactly where that strip is hidden.
// Deliberately built on the shared `popover()` so it inherits what this
// project's "Collapsible reveals (always)" standard requires and what the
// other two app-bar menus already have: outside-click, Escape and scroll all
// close it, and `aria-expanded` tracks the state.
function navMenu(active) {
  const trigger = el("button", { class: "k-iconbtn k-navmenu", attrs: { type: "button", "aria-label": "Portal menu" } }, [icon("menu", { size: 20 })]);
  const panel = el("nav", { class: "k-menu", attrs: { "aria-label": "Portal" } },
    KEEP_NAV.map((n) => el("a", { class: n.key === active ? "on" : "", attrs: { href: n.href } }, [icon(n.icon, { size: 18 }), el("span", { text: n.label })])));
  // `.k-menu` is right-aligned (`right: 0`) because the other two app-bar
  // menus hang off the bar's right edge. This one hangs off the LEFT, beside
  // the brand, so without the modifier the panel would extend leftwards and
  // run off the viewport at exactly the narrow widths it exists to serve.
  const wrap = popover(trigger, panel, false);
  wrap.classList.add("k-pop--nav");
  return wrap;
}

function appBar(active) {
  const link = (n) => el("a", { class: n.key === active ? "on" : "", attrs: { href: n.href } }, [el("span", { text: n.label })]);
  return el("header", { class: "k-bar" }, [
    el("div", { class: "k-bar__in" }, [
      el("a", { class: "k-brand", attrs: { href: "#/keep", "aria-label": "The Keep — home" } }, [
        icon("shield", { size: 26, class: "k-mark" }),
        el("span", { class: "k-brand__name", text: "Harborline" }),
        el("span", { class: "k-tag", text: "The Keep" }),
      ]),
      navMenu(active),
      el("nav", { class: "k-nav", attrs: { "aria-label": "Portal" } }, KEEP_NAV.map(link)),
      el("div", { class: "k-bar__rt" }, [searchBox(), notifMenu(), accountMenu()]),
    ]),
  ]);
}

// ── Viewing someone else's records ──────────────────────────────────────────
const mayFollow = (href) => !viewing() || !href.startsWith("#/keep") || viewerMayOpen(keepSubRoute(href));

// Says whose records these are, on every page.
function viewerBar() {
  const theirs = viewing();
  return theirs && el("div", { class: "k-viewbar", attrs: { role: "note" } }, [
    icon("user", { size: 18 }),
    el("p", {}, [el("span", { text: "You are viewing " }), el("b", { text: `${theirs.name}’s insurance` }), el("span", { text: ". Read only." })]),
    el("a", { class: "k-ilink", attrs: { href: "#/keep/shared" }, text: "Switch" }),
  ]);
}

// Takes out every link to a page a viewer may not open (add, request, shop, help),
// with whatever held only that link. A button that writes is left out where it is made.
function dropClosedLinks(root) {
  if (!viewing()) return root;
  for (const a of root.querySelectorAll('a[href^="#/keep"]')) {
    if (mayFollow(a.getAttribute("href"))) continue;
    let box = a.parentElement;
    a.remove();
    while (box && box !== root && !box.childNodes.length) { const up = box.parentElement; box.remove(); box = up; }
  }
  return root;
}

// `active` is the KEEP_NAV key to light. `read: true` is a reading page or a
// form: same frame and left edge, with its content capped at a readable width.
function page(active, contentChildren, opts = {}) {
  const wrapClass = `k-wrap${opts.read ? " k-wrap--read" : ""}`;
  const bar = appBar(active);
  // The search's house list is `position: fixed` and placed in viewport
  // coordinates by House.fit, but `.k-bar` carries `backdrop-filter`, which
  // makes it the containing block for fixed descendants: inside the bar the
  // list would land offset by the bar's own position. So it hangs from the
  // page instead, beside the bar, and goes with the page on the next route.
  const list = bar.querySelector(".k-search__panel");
  return dropClosedLinks(el("div", { class: `k-page k-page--${active}` }, [ribbon(), bar, viewerBar(), el("div", { class: wrapClass }, contentChildren), list]));
}

// For a view that awaits before it mounts: call at the start, then mount only if
// the returned function still says so. False once a newer guarded render began,
// the address changed, or the login did (a sign-out changes neither of the others).
let renders = 0;
function renderGuard() {
  const mine = ++renders, hash = location.hash, epoch = authEpoch();
  return () => mine === renders && location.hash === hash && authEpoch() === epoch;
}

// Friendly labels for the Keep's static routes (dynamic entity/asset routes
// fall through to a plain "Back").
const KEEP_LABELS = {
  "#/keep": "home",
  "#/keep/list": "entities",
  "#/keep/grid": "entities",
  "#/keep/insurance": "policies",
  "#/keep/summary": "the summary",
  "#/keep/what-if": "what if",
  // Absent until 2026-10-08, so a back control pointing AT the assets table read
  // a bare "Back" instead of naming it. The two add-* forms are deliberately
  // still absent: pointing a user back INTO a half-filled form is not a
  // destination worth naming, and `backLink` already gives those their own
  // parent fallback.
  "#/keep/assets": "assets",
  "#/keep/entities": "relationships",
  "#/keep/documents": "documents",
  "#/keep/requests": "my requests",
  "#/keep/help": "help",
  "#/keep/review": "coverage review",
  "#/keep/updates": "updates",
  "#/keep/messages": "messages",
  "#/keep/shared": "shared with you",
  "#/keep/account": "account",
  "#/keep/security": "security",
};

// ⚠️ ROUTES THAT ARE NEVER A BACK DESTINATION, however the user reached them.
// Two kinds, and each is here because it was MEASURED doing harm, not reasoned
// about:
//
//   `login` — `renderKeepLogin`'s success path is `go("#/keep")`, and
//   `nav.track` runs on every route including login, so the nav stack records
//   `#/keep/login` as the origin of the landing page of EVERY signed-in session.
//   It starts with `#/keep`, so the prefix test in `originRoute` admitted it:
//   the first screen after every sign-in offered a bare "Back" to the login
//   card, and `dispatchKeep` renders that card for `sub === "login"` with no
//   session check, so following it showed a signed-in client the login form.
//
//   `add-asset` / `add-entity` / `request` — SINGLE-USE FORMS the app navigates
//   away from on success (`assets.js` → `#/keep/asset/:id`, `keep.js` →
//   `#/keep/entity/:id`, `policies-view.js` → `#/keep/requests`). Offering the
//   submitted form as the place you came from invites a second submission: on the
//   request form that is a DUPLICATE enhancement request. `KEEP_LABELS` already
//   declines to name these routes, so before this they were both unnamed and
//   offered — a bare "Back" to a blank form.
//   ⚠️ `request` IS LISTED BARE, not only as `request/<id>`, and the first
//   version of this got that wrong. `#/keep/request` with no id is the GENERAL
//   enhancement form — reached from the "New request" button on My requests
//   (`policies-view.js`) and from global search (`logic/search.js`), both of
//   which link the bare route — and it submits to `#/keep/requests`, whose
//   `backLink("#/keep", "home")` then pointed straight back at the form it had
//   just submitted. So the one route the exclusion was added for was the one it
//   missed. Caught by Codex on the PR.
//
// Both found by independent review of this branch (rounds 7 and 8, 2026-10-09),
// each by driving a real sign-in / a real submit rather than reading the code:
// the deep-link and credited-destination checks that came first could not reach
// either stack. The pattern is anchored and allows a trailing `/` or a query
// string, because `#/keep/login/` and `#/keep/login?x=1` both route to the login
// card and an exact-string exclusion missed both.
//
// ⚠️ THIS IS AN ALLOW-LIST, AND IT USED TO BE A DENY-LIST. The direction is the
// whole point, and it changed because the deny-list failed TWICE on this one
// branch — `#/keep/login` (Codex round 1) and the bare `#/keep/request` (Codex
// round 2), each a real defect, each "a route nobody remembered to exclude".
// `global.md` → *Review Rounds Have to Terminate* says that when the same
// mechanism fails again across rounds the mechanism is in the wrong place:
// redesign rather than patch it a third time. A deny-list is incomplete by
// construction — every route added later is a candidate omission and NOTHING
// fails when one is missed.
//
// Inverted, the failure mode of forgetting a route is a MISSING back control,
// which is cosmetic, instead of one pointing at a login card or a submitted
// form, which is not. And `.github/scripts/check-keep-back-routes.mjs` makes
// forgetting one fail the build: it asserts this table's keys are exactly the
// `case` labels in `dispatchKeep`, so a new Keep route cannot ship without a
// decision recorded here.
//
// `""` is `#/keep` itself (the router's `case undefined`).
const BACK_ELIGIBLE = {
  "": true,              // home — a credited Help topic, so it needs a way back
  login: false,          // ⚠️ auth. Every sign-in lands with this as its origin.
  reset: false,          // ⚠️ auth, like login
  "set-password": false, // ⚠️ auth, and it opens only from an emailed link
  insurance: true,
  summary: true,
  "what-if": true,
  conversation: true,
  list: true,
  grid: true,
  entities: true,
  entity: true,
  assets: true,
  asset: true,
  policy: true,
  request: false,        // ⚠️ single-use form; returning duplicates a request
  requests: true,        // the LIST is an ordinary page — not the form
  shop: false,           // ⚠️ single-use form
  "add-asset": false,    // ⚠️ single-use form
  "add-entity": false,   // ⚠️ single-use form
  documents: true,
  account: true,
  security: true,
  help: true,
  review: true,
  updates: true,
  messages: true,
  shared: true,
};

// The Keep sub-route of a hash: "#/keep/entity/22?x=1" -> "entity", "#/keep" ->
// "". Mirrors how `js/main.js` routes — strip the query, split on "/", drop
// empties — so the two cannot disagree about what route a hash names, which is
// what the trailing-slash and query-string variants (`#/keep/login/`,
// `#/keep/login?x=1`) both exploited.
export function keepSubRoute(hash) {
  const parts = hash.replace(/^#/, "").split("?")[0].split("/").filter(Boolean);
  return parts[0] === "keep" ? (parts[1] || "") : null;
}

// The in-app Keep route the user actually came from, or null when there is none
// to offer. ONE predicate, shared by every back control — `originHref` below
// (nine `backLink` call sites plus `kProgress`'s cancel) and `originBackRow`
// further down — so the exclusions above are decided in one place rather than
// per call site, and a new back control inherits them by construction.
function originRoute() {
  const prev = previousRoute();
  if (!prev || prev === location.hash) return null;
  const sub = keepSubRoute(prev);
  // `null` is a non-Keep route (the public site); an unlisted one is a Keep route
  // nobody has classified. Neither is offered — the guard script turns the second
  // into a build failure rather than leaving it to be noticed in review.
  if (sub === null || BACK_ELIGIBLE[sub] !== true || !mayFollow(prev)) return null;
  return prev;
}

// The route to return to: where the user actually came from (when it's an
// offerable Keep route), else the hierarchical fallback the caller passes
// (deep-links/reloads).
function originHref(fallbackHref) {
  return originRoute() || fallbackHref;
}

// Origin-aware back affordance (CLAUDE.md coding standard).
function backLink(fallbackHref, fallbackLabel) {
  const href = originHref(fallbackHref);
  let label = fallbackLabel;
  if (href !== fallbackHref) {
    // Came from somewhere other than the parent — use a known route name, or a
    // plain "Back" for dynamic routes (entity/asset).
    label = KEEP_LABELS[href.split("?")[0]] || null;
  }
  return backRow(href, label);
}

// The one markup for a back control, shared by `backLink` and `originBackRow`.
function backRow(href, label) {
  return el("div", { class: "k-backrow" }, [
    el("a", { class: "link-action k-back", attrs: { href, "aria-label": label ? `Back to ${label}` : "Back" } }, [
      icon("arrow-right", { size: 18, class: "icon-flip" }),
      el("span", { text: label ? label.charAt(0).toUpperCase() + label.slice(1) : "Back" }),
    ]),
  ]);
}

// Friendly label for a route, resolving a dynamic entity route to its name so a
// back control reads "← Jordan Mercer" rather than a bare "Back".
function routeLabel(hash) {
  const named = KEEP_LABELS[hash.split("?")[0]];
  if (named) return named;
  const m = hash.match(/^#\/keep\/entity(?:\/([^/]+))?$/);
  if (m) { const e = m[1] ? getEntity(m[1]) : primaryEntity(); return e ? e.name : "entity"; }
  return null;
}
// Back row shown only when you arrived from another in-app Keep page (e.g. an
// entity detail via its Relationships / All entities control, or a Help-desk
// credit) — so a deep link or a fresh load doesn't get a spurious back control.
//
// A switch from one app-bar tab to another is not a drill-down, so it draws none:
// the bar already shows both places (owner, 2026-12-25). Arriving on a tab from
// anywhere else, such as a Help credit or a request, still does.
const isTab = (hash) => ["", "list", "grid", "entities", "assets", "insurance", "documents"].includes(keepSubRoute(hash));
function originBackRow() {
  const prev = originRoute();
  if (!prev || (isTab(prev) && isTab(location.hash))) return null;
  return backRow(prev, routeLabel(prev));
}

function cic(asset) {
  const meta = assetMeta(asset.type);
  return el("span", { class: `k-cic k-cic--${meta.cic}` }, [icon(meta.icon, { size: 28 })]);
}

// Canonical category label for an asset's type (Home, Vehicle, Commercial space…)
// — a fixed vocabulary, so the Type column never echoes freeform meta text.
function assetTypeLabel(asset) {
  return assetMeta(asset.type).label;
}

// Detailed, frame-less asset-type picture (drawn straight on the row). Used as
// the leading column in the Assets table; all types share the one red tint.
const ASSET_TYPE_ICON = {
  home: "as-home", auto: "as-auto", watercraft: "as-boat", valuables: "as-gem",
  "commercial-space": "as-commercial", "commercial-auto": "as-truck", business: "as-commercial", other: "as-box",
};
function assetTypeIcon(asset) {
  return el("span", { class: "k-aicon" }, [icon(ASSET_TYPE_ICON[asset.type] || "as-box", { size: 30 })]);
}

// Detailed, frame-less policy-type picture for the leading column in the
// Policies table (mirrors assetTypeIcon; policyType() picks the icon by line).
function policyTypeIcon(policy) {
  return el("span", { class: "k-aicon" }, [icon(policyType(policy).icon, { size: 30 })]);
}

function coveragePill(status, gapLabel = "Gap") {
  if (status === "in-place") return el("span", { class: "k-pill k-pill--ok" }, [icon("check", { size: 15 }), el("span", { text: "In place" })]);
  if (status === "gap") return el("span", { class: "k-pill k-pill--gap" }, [icon("alert", { size: 15 }), el("span", { text: gapLabel })]);
  return el("span", { class: "k-pill k-pill--rec" }, [icon("spark", { size: 15 }), el("span", { text: "Suggested" })]);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Both guard null. `d.getDate() + null` coerces to +0, leaving the date
// UNCHANGED — so an absent effective_date or renewal_date rendered as TODAY: a
// fabricated, plausible-looking date, which is worse than a visible blank
// because nothing signals it was never recorded. Both columns are nullable.
// The calendar date `days` from today, or null when there is no usable number.
function dateAt(days) {
  if (days == null || !Number.isFinite(Number(days))) return null;
  const d = new Date(); d.setDate(d.getDate() + Number(days));
  return d;
}
const dateText = (d) => (d ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : "—");
const dateFromDays = (days) => dateText(dateAt(days));
// A policy's own dates come from the date on file: its count of days belongs to the
// day it was read, and goes stale on a page left open overnight.
const onFile = (iso, days) => {
  if (!iso) return dateAt(days);
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
const renewsOn = (policy) => onFile(policy.renewalDate, policy.renewalInDays);
const startDate = (policy) => dateText(onFile(policy.effectiveDate, policy.effectiveInDays));
const endDate = (policy) => dateText(renewsOn(policy));
function endDateShort(policy) {
  const d = renewsOn(policy);
  return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : "—";
}
// ⚠️ TAKES THE POLICY, NOT A NUMBER (2026-10-14) — see policyKind. The badge is
// the Keep's answer to "is this in force?", and until this change it could only
// see the renewal date, so a CANCELLED policy read "Active · renews <date>".
function expiryBadge(policy) {
  const kind = policyKind(policy);
  const renewalInDays = policy ? policy.renewalInDays : null;
  // Status first, per help-ask's prompt rule — before the renewal-date checks,
  // or a cancelled policy with no date on file reports the missing date instead
  // of the cancellation, which is the less important of the two facts.
  if (kind === "nostatus") return el("span", { class: "k-exp" }, [el("span", { text: "Status not on file" })]);
  // The status VERBATIM in both branches. This app does not own that vocabulary,
  // so it reports what the record says rather than rounding it to a word of its
  // own. ⚠️ ONLY A STATUS WE RECOGNISE AS TERMINAL GETS THE ALARM. `unknown` —
  // anything non-affirmative we cannot classify, e.g. `pending` or `quoted` —
  // renders NEUTRAL. The first version gave both the red/expired treatment, so
  // the app invented an ended state for a policy that was merely not yet bound,
  // while the line above claimed it owned no vocabulary. Found by review.
  if (kind === "ended") return el("span", { class: "k-exp k-exp--exp" }, [icon("x", { size: 14 }), el("span", { text: statusText(policy.status) })]);
  if (kind === "unknown") return el("span", { class: "k-exp" }, [el("span", { text: statusText(policy.status) })]);
  if (kind === "pending") return el("span", { class: "k-exp" }, [el("span", { text: `Cover starts ${startDate(policy)}` })]);
  // No renewal date on file. Must come before the Active fallthrough, which would
  // claim the policy renews on a date nobody recorded.
  if (kind == null) return el("span", { class: "k-exp" }, [el("span", { text: "Renewal date not on file" })]);
  if (kind === "exp" && Number(renewalInDays) === 0) return el("span", { class: "k-exp k-exp--exp" }, [icon("alert", { size: 14 }), el("span", { text: "Due today" })]);
  if (kind === "exp") return el("span", { class: "k-exp k-exp--exp" }, [icon("x", { size: 14 }), el("span", { text: `Lapsed ${endDateShort(policy)}` })]);
  if (kind === "warn") return el("span", { class: "k-exp k-exp--warn" }, [icon("alert", { size: 14 }), el("span", { text: `Expires in ${renewalInDays} day${renewalInDays === 1 ? "" : "s"} · ${endDateShort(policy)}` })]);
  // Active: no check icon — the subtle green text alone conveys the state.
  return el("span", { class: "k-exp k-exp--ok" }, [el("span", { text: `Active · renews ${endDate(policy)}` })]);
}

function policySummaryCard(policy) {
  const kind = policyKind(policy);
  // "ended" shares the lapsed treatment: both mean the cover is not in force,
  // and the badge beside it already says which of the two it is.
  const cls = (kind === "exp" || kind === "ended") ? " lapsed" : (kind === "warn" ? " exp" : "");
  const chips = policy.coverages.slice(0, 3).map((c) => el("span", { class: "legacy-pill", text: `${c.label} ${c.limit}` }));
  return el("a", { class: `k-pcard${cls}`, attrs: { href: `#/keep/policy/${policy.id}` } }, [
    el("div", { class: "k-pcard__head" }, [
      el("span", { class: `k-cic k-cic--${policy.cic}` }, [icon(policy.icon, { size: 24 })]),
      el("div", { class: "k-pcard__t" }, [
        el("div", { class: "k-pcard__line", text: policy.line }),
        el("div", { class: "k-pcard__sub", text: [policy.carrier, policy.number].filter(Boolean).join(" · ") || "—" }),
      ]),
      expiryBadge(policy),
    ]),
    el("div", { class: "k-pcard__foot" }, [
      el("div", { class: "k-pcard__chips" }, chips),
      el("span", { class: "k-pcard__view", text: "View policy →" }),
    ]),
  ]);
}

function policiesSection(asset) {
  const policies = asset.policies || [];
  return detailSection("Policies on file", `Maintained by your broker, ${BROKER_NAME}`, policies.length
    ? [...policies.map(policySummaryCard), viewing() ? null : reminderNote()]
    : el("div", { class: "k-empty", text: "No policies on file — ask your broker to add one." }));
}

// The client's own "Me" entity (kind personal) — the default landing for the
// Entities tab, which opens straight onto this detail view. Falls back to the
// first managed entity if there's no personal one.
function primaryEntity() {
  const ents = getEntities();
  return ents.find((e) => e.kind === "personal") || ents[0] || null;
}

function entityAvatar(entity) {
  // Detailed line icon + colour, both from the single entity-display source.
  const suffix = isIndividual(entity) ? "person" : colorSuffix(entity);
  return el("span", { class: `k-bigav k-bigav--${suffix}` }, [icon(entityAvatarIcon(entity), { size: 30 })]);
}



// Shared sortable table. Sorting is driven by clicking the column headers: click
// a header to sort by it (ascending), click again to flip to descending. The
// active column shows a ▲/▼ caret. Columns without a `get` are not sortable.
//   columns: [{ label, get?(row), cell(row) -> node|[nodes], tdClass?, phone? }]
//            `phone: false` leaves the column off the card a row becomes on a
//            phone; the first labelled column is the card's title.
//   opts:    { defaultIdx, defaultDir (1 asc / -1 desc), rowClass(row) }
// Returns { wrap, entries } — entries [{ row, tr }] so callers can filter (search).
function sortableTable(columns, rows, opts = {}) {
  const titleIdx = columns.findIndex((c) => c.label);
  const tdClass = (c, i) => [c.tdClass, i === titleIdx ? "k-td--title" : "", c.phone === false || !c.label ? "k-td--wide" : ""].filter(Boolean).join(" ");
  const entries = rows.map((row) => {
    // Optional whole-row link: clicking anywhere on the row (except an inner
    // link/button) navigates to opts.rowHref(row). The row keeps its per-cell
    // anchor for keyboard focus + middle-click; this just widens the hit target.
    const href = opts.rowHref ? opts.rowHref(row) : null;
    const cls = [opts.rowClass ? opts.rowClass(row) : "", href ? "k-row--link" : ""].filter(Boolean).join(" ");
    return {
      row, href,
      tr: el("tr", { class: cls },
        columns.map((c, i) => el("td", { class: tdClass(c, i), attrs: { "data-label": c.label } }, [].concat(c.cell(row)).filter(Boolean)))),
    };
  });
  const tbody = el("tbody", {}, entries.map((e) => e.tr));

  // Delegated row navigation: a plain click on a linked row opens it, but clicks
  // on an inner <a>/<button> are left to the native element.
  if (opts.rowHref) {
    tbody.addEventListener("click", (ev) => {
      if (ev.target.closest("a, button")) return;
      const tr = ev.target.closest("tr");
      const entry = entries.find((e) => e.tr === tr);
      if (entry && entry.href) location.hash = entry.href;
    });
  }

  const firstSortable = columns.findIndex((c) => c.get);
  const state = { idx: opts.defaultIdx != null ? opts.defaultIdx : Math.max(0, firstSortable), dir: opts.defaultDir || 1 };

  const ths = columns.map((c, i) => {
    if (!c.get) return el("th", { text: c.label });
    const caret = el("span", { class: "k-th__caret" });
    const btn = el("button", { class: "th-sort", attrs: { type: "button", title: `Sort by ${c.label}` } }, [el("span", { text: c.label }), caret]);
    const th = el("th", {}, [btn]);
    const activate = () => {
      if (state.idx === i) state.dir = -state.dir; else { state.idx = i; state.dir = 1; }
      apply();
    };
    btn.addEventListener("click", activate);
    th._caret = caret; th._colIdx = i;
    return th;
  });

  function apply() {
    const col = columns[state.idx];
    if (col && col.get) {
      [...entries].sort((A, B) => {
        const av = col.get(A.row), bv = col.get(B.row);
        const d = (typeof av === "number" && typeof bv === "number")
          ? av - bv
          : String(av == null ? "" : av).localeCompare(String(bv == null ? "" : bv));
        return d * state.dir;
      }).forEach((e) => tbody.appendChild(e.tr));
    }
    ths.forEach((th) => {
      if (!th._caret) return;
      const on = th._colIdx === state.idx;
      th.setAttribute("aria-sort", on ? (state.dir === 1 ? "ascending" : "descending") : "none");
      th._caret.textContent = on ? (state.dir === 1 ? "▲" : "▼") : "";
    });
    phoneSort.value = String(state.idx);
  }

  // The headers are gone once rows are cards, so a phone sorts from a select.
  const phoneSort = el("select", { attrs: { "aria-label": "Sort by" } },
    columns.map((c, i) => (c.get ? el("option", { attrs: { value: String(i) }, text: c.label }) : null)).filter(Boolean));
  phoneSort.addEventListener("change", () => { state.idx = Number(phoneSort.value); state.dir = 1; apply(); });
  apply();

  const wrap = el("div", {}, [
    el("div", { class: "k-tsort" }, [el("span", { text: "Sort by" }), phoneSort]),
    el("div", { class: "k-itable-wrap k-itable-wrap--cards" }, [
      el("table", { class: "k-itable" }, [el("thead", {}, [el("tr", {}, ths)]), tbody]),
    ]),
  ]);
  return { wrap, entries };
}

// One figure in a summary strip. With `href` the whole tile opens the list the
// figure counts.
function statTile(label, value, sub, href) {
  return el(href ? "a" : "div", { class: "k-stat", attrs: href ? { href } : {} }, [
    el("span", { class: "k-stat__v", text: String(value) }),
    el("span", { class: "k-stat__l", text: label }),
    sub ? el("span", { class: "k-stat__s", text: sub }) : null,
  ]);
}

// Horizontal progress tracker for a request's lifecycle (Submitted → Broker
// review → Underwriting → Approved). Declined renders as a single off-track step.
function requestStepper(status, kind) {
  const info = stageInfo(status, kind);
  if (info.declined) {
    return el("div", { class: "k-steps k-steps--declined" }, [
      el("div", { class: "k-step is-declined" }, [
        el("span", { class: "k-step__dot" }, [icon("x", { size: 13 })]),
        el("span", { class: "k-step__lbl", text: statusDisplay(status, kind).label }),
      ]),
    ]);
  }
  return el("div", { class: "k-steps" }, requestStages(kind).map((s, i) => {
    const n = i + 1;
    // The last step reached is an outcome, not work in progress: a tick, in green.
    const done = n < info.step || (info.terminal && n === info.step);
    const cls = [done ? "is-done" : (n === info.step ? "is-current" : ""), done && n === info.step ? "is-final" : ""].filter(Boolean).join(" ");
    return el("div", { class: `k-step ${cls}` }, [
      el("span", { class: "k-step__dot" }, [done ? icon("check", { size: 13 }) : el("span", { text: String(n) })]),
      el("span", { class: "k-step__lbl", text: s.track }),
    ]);
  }));
}


export {
  BROKER_NAME, loadCardOrder, saveCardOrder, buildReminderSettings,
  money, saveFile, downloadButton, docItem, docDownloadMenu, ribbon, landingCommand, page, renderGuard,
  originHref, backLink, originBackRow, cic, assetTypeLabel, assetTypeIcon, policyTypeIcon,
  coveragePill, dateFromDays, endDate, startDate, expiryBadge, policiesSection, primaryEntity,
  entityAvatar, signOutButton, sortableTable, statTile, reportCard, requestStepper,
  setButtonBusy, ilink, detailGroup, defList, field, formError, detailSection, noticePanel,
};
