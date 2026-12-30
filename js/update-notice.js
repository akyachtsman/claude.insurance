// update-notice.js — an open page goes on running the version it was loaded with. This
// asks now and then which version is published, and offers a reload once a newer one is.
// (A page the browser kept is caught in index.html's <head>.) It never reloads by itself,
// and always asks first: what a page holds unsaved (typing, a filled form, a draft kept for
// later, a send under way) can't be told from here.

import { el, focusContent } from "./dom.js";

const EVERY = 15 * 60_000;
const GAP = 5 * 60_000; // coming back to the tab again and again asks once
const WAIT = 10_000;
const TEXT = "A new version is ready.";
const ASK = "Reload now? Anything you haven't saved or sent yet will be lost.";
const CUT_OFF = "The new version can't be reached right now. Check your connection, or try again in a few minutes.";

const host = document.getElementById("update");
let asked = Date.now();
let told = 0; // the newest version the person has been told of, also after "Later"

// When the published version went out: 0 when the answer doesn't say, null with no answer.
async function published() {
  try {
    const res = await Promise.race([
      fetch(location.pathname, { method: "HEAD", cache: "no-cache" }),
      new Promise((_, fail) => { setTimeout(fail, WAIT); }),
    ]);
    return (res.ok && Date.parse(res.headers.get("last-modified"))) || 0;
  } catch { return null; }
}

async function check() {
  if (document.hidden || Date.now() - asked < GAP) return;
  asked = Date.now();
  const live = await published();
  if (live === null) asked = 0; // no answer: ask again as soon as there is a connection
  // Two of GitHub's servers can date one deploy a second apart.
  if (live - Math.max(window.HARBORLINE_MADE, told) > 1e4) show(live);
}

// The bar asks its question itself: the house dialog comes with the portal, which a public
// page may not have.
function show(live) {
  told = live;
  if (host.firstChild) return;
  const text = el("span");
  const reload = el("button", { class: "btn btn-primary", attrs: { type: "button" } });
  const later = el("button", { class: "btn", attrs: { type: "button" } });
  let asking = false;
  let going = false; // not `disabled`, which would drop the focus
  let since = 0;
  // A press meant for the words before: the second half of a double tap, which phones
  // count as a press of its own, must not answer the question or put the bar away.
  const early = () => performance.now() - since < 500;
  const say = (words, ask = false) => {
    since = performance.now();
    asking = ask;
    text.textContent = words;
    reload.textContent = ask ? "Reload now" : "Reload";
    later.textContent = ask ? "Not yet" : "Later";
  };
  reload.addEventListener("click", async () => {
    if (going || early()) return;
    if (asking) {
      if (navigator.onLine) location.reload(); else say(CUT_OFF);
      return;
    }
    going = true;
    text.textContent = "Checking the connection…";
    // With no connection a reload would swap the page for the browser's error. Checked
    // before the question: nothing done after the yes can then be lost.
    const ready = await published();
    going = false;
    if (!reload.isConnected) return; // "Later" was pressed meanwhile
    if (!ready) { say(CUT_OFF); return; }
    say(ASK, true);
    // A second Enter must not be the yes; someone typing elsewhere keeps their place.
    if (document.activeElement === reload) later.focus();
  });
  later.addEventListener("click", () => {
    if (early()) return;
    if (asking) { say(TEXT); return; }
    host.replaceChildren();
    focusContent(false);
  });
  say(TEXT);
  host.append(el("div", { class: "banner update-bar" }, [text, reload, later]));
}

document.addEventListener("visibilitychange", check);
window.addEventListener("online", check);
setInterval(check, EVERY);
// The check in <head> found one too late to reload unasked.
const late = () => { if (window.HARBORLINE_NEWER) show(window.HARBORLINE_NEWER); };
window.addEventListener("harborline-newer", late);
late();
