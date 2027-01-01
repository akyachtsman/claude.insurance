// live.js — keeps an open page up to date with what other people save (design.md §20). The one
// shared way: no page has a timer or a listener of its own.
//
// Every read a page makes goes through `liveFetch`, so the page names its data by reading it.
// When the database says something changed, and once a minute, the same reads are made again.
// Only when an answer differs is the page drawn again, from those answers, by its own code: a
// `draft` that `mount` (dom.js) puts in place of the old page with nothing moved.
import { draft, setDraft, setLive } from "./dom.js";
import { timeLimit } from "./wait.js";

const MINUTE = 60_000, RETRY = 10_000, STILL = 800; // ms
let app = null; // { read(url, accept), draw(draft), again(), viewing() }, from portal.js

// ── What the page on screen was drawn from ──────────────────────────────────
// By "accept address": the answers as they last came in, and as they were when it was drawn.
let latest = new Map(), shown = new Map();
let records = new Set(); // the reads behind the records every page shares (supabase.js)
const collecting = new Set();
let page = 0; // moves with every page drawn, so an answer about the one before is dropped
let day = "";

const failed = (answer) => /^(0|401|408|429|5\d\d) /.test(answer);
const tableOf = (key) => key.match(/\/rest\/v1\/(\w+)/)[1];

export async function liveFetch(input, init = {}) {
  const url = String(input.url || input);
  // `low`: this file's own reading again.
  if ((init.method || "GET") !== "GET" || init.priority === "low" || !url.includes("/rest/v1/")) return fetch(input, init);
  const accept = new Headers(init.headers).get("accept") || "", key = `${accept} ${url}`;
  for (const set of collecting) set.add(key);
  const held = (draft || own)?.served?.get(key);
  if (held) return new Response(held.slice(4), { status: Number(held.slice(0, 3)), headers: { "content-type": "application/json" } });
  const d = draft;
  const note = (answer) => {
    if (d && failed(answer) && !failed(shown.get(key) ?? "")) d.unread = true;
    latest.set(key, answer);
    if (page && !shown.has(key)) shown.set(key, answer);
  };
  try {
    const res = await fetch(input, init);
    note(`${res.status} ${await res.clone().text()}`);
    return res;
  } catch (e) { note("0 "); throw e; }
}

// The shared records are read once for many pages, so their reads belong to each of them.
export async function asRecords(read) {
  const mine = new Set();
  collecting.add(mine);
  try { const got = await read(); records = mine; return got; } finally { collecting.delete(mine); }
}

// A new address: what the last page read is no longer on screen.
export function leavePage() {
  setDraft(null);
  page = 0;
  own = unsaved = null;
  late = false;
  latest = new Map([...latest].filter(([key]) => records.has(key)));
  shown = new Map();
}
let pages = 0;
// Called by `mount`, with the page's root.
export function pageDrawn(root) {
  page = ++pages;
  shown = new Map(latest);
  day = new Date().toDateString();
  late = false;
  first = words(root);
  touched.clear();
  for (const f of fields(root)) began.set(f, valueOf(f));
}

// A page that can put new rows in place by itself, around a message being typed.
let own = null; // { tables, draw, served }
export function drawsItself(tables, draw) { own = { tables, draw, served: null }; }

// A page that holds something not saved outside its fields says so.
let unsaved = null;
export function waitsWhile(test) { unsaved = test; }

// ── The person's hands ──────────────────────────────────────────────────────
const fields = (root) => root.querySelectorAll("input, textarea, select");
const valueOf = (f) => (f.type === "checkbox" || f.type === "radio" ? f.checked : f.value);
const began = new WeakMap(); // field → what it held when the page was drawn
const touched = new Set();
let held = false, lastTouch = 0;
// Typed or marked, and not what the page itself remembers (`data-kept`) or only looks through.
const looking = (f) => f.matches('[type="search"], [type="range"], select') && !f.closest("form");
const moved = (f) => valueOf(f) !== (began.has(f) ? began.get(f) : f.type === "checkbox" ? null : "");
const typed = () => [...touched].some((f) => f.isConnected && !f.closest("[data-kept]") && !looking(f) && moved(f));
const OPEN = 'dialog[open], [aria-busy="true"], .boot, [aria-haspopup][aria-expanded="true"], .menu-pop:not([hidden]), :is(.k-pop, .k-cmd, .k-dd, .glossary).is-open';
// A form waits as a whole: what is picked in it need not be a field.
const FORM = "#app form:not(.k-compose, .d-addline, .k-cov__ask, .k-help__form, [data-kept])";
const free = () => !held && Date.now() - lastTouch > STILL && !document.querySelector(`${OPEN}, ${FORM}`) && window.getSelection().isCollapsed && !typed() && !unsaved?.();

function touch(e) {
  if (e.type === "blur" && e.target !== window) return; // a control losing focus, not the window
  lastTouch = Date.now();
  if (e.type === "pointerdown") held = true;
  if (e.type === "pointerup" || e.type === "pointercancel" || e.type === "blur") held = false;
  if (e.type === "input" || e.type === "change") touched.add(e.target);
  if (draft && !draft.asked) { draft.cut = true; setDraft(null); } // read again once they are done
}

// ── Reading again ───────────────────────────────────────────────────────────
// → the answers now, and the tables whose answers differ from what is on screen. Throws when
// one could not be read.
async function readAgain() {
  const got = new Map(await Promise.all([...shown.keys()].map(async (key) => {
    const at = key.lastIndexOf(" ");
    const res = await app.read(key.slice(at + 1), key.slice(0, at)).catch(() => null);
    const answer = res ? `${res.status} ${await res.text()}` : "0 ";
    if (failed(answer) && !failed(shown.get(key) ?? "0 ")) throw new Error("not read");
    return [key, answer];
  })));
  const changed = [...got].filter(([key, answer]) => answer !== shown.get(key) && !(failed(answer) && failed(shown.get(key) ?? "0 "))).map(([key]) => tableOf(key));
  return { got, changed: new Date().toDateString() === day ? changed : [...changed, "day"] };
}
// What the page is about was in what it read, and is in none of it now: removed, or no longer
// this person's to see.
const about = () => location.hash.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) || [];
const isIn = (answers, id) => [...answers.values()].some((a) => a.includes(id));
const role = (answers) => [...answers].find(([key]) => tableOf(key) === "profiles")?.[1].match(/"role":"\w+"/)?.[0];
const ended = ({ got, changed }) => (changed.includes("shared_owners") && app.viewing())
  || (changed.includes("profiles") && role(shown) !== role(got)) || about().some((id) => isIn(shown, id) && !isIn(got, id));

// `late`: something changed and is not on screen yet. A reading counts unless one begun after it
// has come in (`heard`): none holds up another, and slow ones are not dropped for ever.
let turn = 0, heard = 0, late = false, retry = 0, tries = 0, soon = 0;
// The database says something changed: a save can be several writes.
export function signal() { clearTimeout(soon); soon = setTimeout(check, 250); }
async function check() {
  if (!page || !shown.size || document.hidden) return; // a public page reads nothing here
  if (draft) { late = true; return; }
  const mine = ++turn, on = page;
  const current = () => mine >= heard && on === page;
  clearTimeout(retry);
  late = false;
  try {
    const now = await readAgain();
    if (!current()) return;
    heard = mine;
    if (!now.changed.length) { tries = 0; return; }
    if (ended(now)) { app.again(); return; }
    if (own && now.changed.some((t) => own.tables.includes(t))) {
      const o = own;
      o.served = now.got;
      try { await o.draw(); } finally { o.served = null; }
      if (!current()) return;
      for (const [key, answer] of now.got) if (o.tables.includes(tableOf(key))) { latest.set(key, answer); shown.set(key, answer); }
      if (now.changed.every((t) => o.tables.includes(t))) { tries = 0; return; }
    }
    if (!free()) { late = true; return; }
    const d = {};
    await drawAgain(d, now.got);
    if (d.placed) tries = 0;
    if (!current()) return; // placed, or on another page by now
    if (!d.cut) throw new Error("not drawn"); // not again at once: it may well fail again
    late = true;
  } catch {
    if (current()) retry = setTimeout(check, Math.min(RETRY * 2 ** tries++, MINUTE));
  }
}

// `d.placed` afterwards: it was drawn.
async function drawAgain(d, got) {
  const dropped = new Promise((done) => { d.end = done; });
  Object.assign(d, { taken: [], served: new Map([...got].filter(([, a]) => !failed(a))) });
  for (const [key, answer] of got) latest.set(key, answer);
  setDraft(d);
  // One that is dropped may still be waiting for something.
  const drawn = app.draw(d).catch((e) => { if (e !== DROPPED) console.warn("not drawn again —", e && e.message); });
  const stop = timeLimit(() => { if (draft === d) setDraft(null); });
  await Promise.race([drawn, dropped]);
  stop();
  if (d.placed) await drawn;
  if (draft === d) setDraft(null);
}

// Before something is printed, copied or sent: is the page still what the records say?
// → "same", "changed" (and drawn again), "typed" (changed, and left because of what is typed
// in it) or "failed".
export async function stillTrue() {
  const mine = ++turn, on = page;
  try {
    const { got, changed } = await readAgain();
    if (on !== page) return "failed";
    heard = mine;
    if (!changed.length) return "same";
    const d = { asked: true };
    await drawAgain(d, got);
    late = !d.placed && mine === turn;
    return d.same ? "same" : d.typed ? "typed" : d.placed ? "changed" : "failed";
  } catch { return "failed"; }
}

// What this page has just added to `table` itself is not news to it: those rows, by id, and
// nothing else that changed meanwhile.
export async function ownRows(table, ids) {
  const on = page;
  const now = await readAgain().catch(() => null);
  if (!now || on !== page) return;
  for (const [key, answer] of now.got) {
    if (tableOf(key) === table && !failed(answer) && JSON.parse(answer.slice(4)).every((r) => ids.includes(r.id) || shown.get(key).includes(JSON.stringify(r)))) shown.set(key, answer);
  }
}

// ── Putting the new page in ─────────────────────────────────────────────────
const DROPPED = new Error("the page on screen stays");
let first = ""; // what the page said when it was drawn
const unseen = new WeakMap();
// `node` sends or saves something the page does not show: `act` → it, as text.
export const alsoSays = (node, act) => { unseen.set(node, act); };
const words = (root) => {
  const all = [...(root.querySelector(".d-main, .k-wrap") || root).querySelectorAll("*")];
  const said = all.filter((n) => !n.closest('button, [role="status"], [role="alert"]'));
  return [...said.map((n) => (n.matches("input, textarea, select") ? valueOf(n) : [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data).join(""))),
    ...all.filter((n) => unseen.has(n)).map((n) => unseen.get(n)())].join("\n");
};

// The same element in another drawing of the page: by its name, and its place among those of
// that name. Counts in a name ("Closed (3)") may have moved, and so have ids made by counting.
const COUNTED = /^(d-[ef]|dlg-|own-|cov-|house-\w+-)\d+/;
const nameOf = (n) => [n.tagName, COUNTED.test(n.id) ? n.closest(".field")?.firstChild.textContent : n.id, n.getAttribute("href"), n.getAttribute("aria-label"), n.getAttribute("name"),
  n.matches("a, button, summary, h1, h2, h3, th, tr, li, label") ? n.textContent.replace(/[\d▲▼]+/g, "").slice(0, 80) : n.matches("details") ? n.querySelector("summary")?.textContent.replace(/[\d▲▼]+/g, "") : n.id ? "" : n.className].join("|");
function finder(from, to) {
  const byName = (root) => { const all = new Map(); for (const n of root.querySelectorAll("*")) { const name = nameOf(n); all.set(name, [...(all.get(name) || []), n]); } return all; };
  const was = byName(from), is = byName(to);
  return (n) => { const name = nameOf(n); return is.get(name)?.[was.get(name)?.indexOf(n)] || null; };
}

// Swaps `node` in for the page on screen, called by `mount` for a draft.
export function place(root, node) {
  const d = draft;
  if (d.unread) throw DROPPED; // it would say so in place of what is on screen
  if (d.asked) {
    const now = words(node);
    d.same = now === first || now === words(root);
    d.typed = !d.same && (typed() || Boolean(unsaved?.()));
    if (d.same || d.typed) throw DROPPED;
  }
  const old = root.firstElementChild, at = document.activeElement;
  const same = finder(old, node);
  const focus = root.contains(at) && same(at), caret = focus && "selectionStart" in at ? [at.selectionStart, at.selectionEnd] : null;
  const top = [...old.querySelectorAll("h1, h2, h3, tr, li, a, button, summary, label")].find((n) => n.offsetParent && n.getBoundingClientRect().top >= 0 && !n.closest(".k-bar, .d-side, .d-top"));
  const anchor = top && same(top), was = top && top.getBoundingClientRect().top, y = window.scrollY;
  const scrolled = [...old.querySelectorAll("*")].filter((n) => n.scrollTop || n.scrollLeft).map((n) => [same(n), n.scrollTop, n.scrollLeft]);
  const said = [...old.querySelectorAll('[role="status"], [role="alert"]')].filter((n) => n.textContent && !n.dataset.houseMsg).map((n) => [same(n), n]);
  const beside = [...old.querySelectorAll("[data-house-msg]")].map((n) => [same(old.querySelector(`[aria-describedby~="${n.id}"]`) || n), n]);
  const undo = [];
  for (const n of old.querySelectorAll("details")) undo.push([same(n), (to) => { to.open = n.open; }]);
  for (const n of old.querySelectorAll('button[aria-expanded="true"]')) undo.push([same(n), (to) => { if (to.getAttribute("aria-expanded") === "false") to.click(); }]);
  for (const n of fields(old)) if (looking(n) && moved(n)) undo.push([same(n), (to) => { if (to.value === n.value) return; to.value = n.value; for (const e of ["input", "change"]) to.dispatchEvent(new Event(e, { bubbles: true })); }]);
  for (const n of old.querySelectorAll('th[aria-sort$="ending"]')) undo.push([same(n), (to) => { for (let i = 0; i < 2 && to.getAttribute("aria-sort") !== n.getAttribute("aria-sort"); i += 1) (to.querySelector("button") || to).click(); }]);
  d.placed = true;
  own = unsaved = null;
  d.taken.forEach((take) => take());
  setDraft(null);
  root.replaceChildren(node);
  pageDrawn(node);
  d.found = same;
  // After the page's own code has run: it may still be filling itself in.
  queueMicrotask(() => {
    for (const [to, act] of undo) if (to) act(to);
    for (const [to, n] of said) if (to && !to.textContent) to.replaceChildren(...n.childNodes);
    for (const [to, n] of beside) if (to) window.House.message(to, n.textContent, { kind: n.getAttribute("role") === "alert" ? "err" : "info" });
    if (focus) { focus.focus({ preventScroll: true }); if (caret && caret[0] !== null) focus.setSelectionRange(...caret); }
    window.scrollTo({ top: anchor && anchor.isConnected ? window.scrollY + anchor.getBoundingClientRect().top - was : y, behavior: "instant" });
    for (const [to, t, l] of scrolled) if (to) to.scrollTo(l, t);
  });
}

// ── Starting it ─────────────────────────────────────────────────────────────
export function startLive(with_) {
  app = with_;
  setLive({ place, pageDrawn });
  for (const name of ["pointerdown", "pointerup", "pointercancel", "keydown", "input", "change", "wheel", "touchmove", "blur"]) window.addEventListener(name, touch, { capture: true, passive: true });
  setInterval(check, MINUTE);
  setInterval(() => { if (late && free()) check(); }, 400);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
}
