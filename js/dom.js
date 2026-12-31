// dom.js — tiny DOM helpers. All text goes through textContent (never innerHTML)
// so backend/user data can't inject markup (per the global directive).

export function el(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.class) node.className = opts.class;
  if (opts.text !== undefined) node.textContent = opts.text;
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) node.setAttribute(k, v);
  if (opts.on) for (const [evt, fn] of Object.entries(opts.on)) node.addEventListener(evt, fn);
  for (const child of [].concat(children)) {
    if (child) node.appendChild(child);
  }
  return node;
}

// A form control under its label, tied to it by the control's id. `more` goes below.
export function labelled(text, control, ...more) {
  return el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: control.id }, text }), control, ...more]);
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

// Where the page itself starts. A signed-in page carries its own menu inside #app, so
// for a keyboard "the content" is what comes after it, whose records these are first.
const contentStart = () => document.querySelector("#app :is(.k-viewbar, .k-wrap, .d-main)") || document.getElementById("app");
export function focusContent(scroll) {
  const start = contentStart();
  start.setAttribute("tabindex", "-1");
  start.focus({ preventScroll: !scroll });
}

// Every screen's root passes through here, so this is where each one is marked
// `legacy-screen`: the house-style move (design.md, step 1 of 3, 2026-10-29)
// holds the old look back under that class in styles/legacy.css. A screen moved
// onto the house components in step 2 stops taking the class, and a screen built
// on them from the start (the broker desk) never takes it: `{ house: true }`.
// While a page is being drawn again by itself (js/live.js), `draft` is that drawing: `mount` puts
// it in without moving anything, or not at all.
export let draft = null;
export const setDraft = (d) => { draft?.end?.(); draft = d; };
let live = null;
export const setLive = (l) => { live = l; };
export function mount(node, { house = false } = {}) {
  if (!house) node.classList.add("legacy-screen");
  const app = document.getElementById("app");
  if (draft) { live.place(app, node); return; }
  // Focus on what is about to go (the content, or the answer just pressed) would fall back
  // to the top of the document. It goes to the new content instead.
  // A button at work is off, and has lost the focus it was pressed with.
  const at = document.activeElement;
  const held = at === document.body ? Boolean(app.querySelector('[aria-busy="true"]')) : app.contains(at);
  clear(app);
  app.appendChild(node);
  if (held) focusContent(false);
  // At once: a menu opened while it still moved would be closed by the scrolling.
  window.scrollTo({ top: 0, behavior: "instant" });
  live?.pageDrawn(node);
}
