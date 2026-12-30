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
const CUT_OFF = "The new version can't be reached right now. Check your connection, or try again in a few minutes.";

const host = document.getElementById("update");
let asked = Date.now();
let told = 0; // the newest version the person has been told of, also after "Later"

// An answer, or a failure after ten seconds without one.
const soon = (answer) => Promise.race([answer, new Promise((_, fail) => { setTimeout(fail, WAIT); })]);

// When the published version went out: 0 when the answer doesn't say, null with no answer.
async function published() {
  try {
    const res = await soon(fetch(location.pathname, { method: "HEAD", cache: "no-cache" }));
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

// The shared dialog comes with the portal; a public page fetches it for this question alone.
let tries = 0;
async function house() {
  // Some browsers keep a failed import for good, so another try asks by another address.
  if (!window.House) await import(`../styles/components.js${tries++ ? `?again=${tries}` : ""}`);
  return window.House;
}

function show(live) {
  told = live;
  if (host.firstChild) return;
  const text = el("span", { text: TEXT });
  const say = (words) => {
    text.textContent = words;
    text.className = words === CUT_OFF ? "inline-msg err" : "";
    if (words === CUT_OFF) text.setAttribute("role", "alert"); else text.removeAttribute("role");
  };
  const reload = el("button", { class: "btn", attrs: { type: "button" }, text: "Reload" });
  const later = el("button", { class: "btn", attrs: { type: "button" }, text: "Later" });
  let going = false; // not `disabled`, which would drop the focus
  const checking = (on) => { reload.textContent = on ? "Checking…" : "Reload"; reload.setAttribute("aria-busy", String(on)); };
  reload.addEventListener("click", async () => {
    if (going) return;
    going = true;
    checking(true);
    say("Checking the connection…");
    // With no connection a reload would swap the page for the browser's error. Checked
    // before the question: a wait after the yes would lose what is typed meanwhile.
    const [ready, dialog] = await Promise.all([published(), soon(house()).catch(() => null)]);
    if (!reload.isConnected) return; // "Later" was pressed meanwhile
    checking(false);
    say(ready && dialog ? TEXT : CUT_OFF);
    // It may open while someone types: "danger" puts the focus on "Not yet".
    if (ready && dialog && await dialog.confirm({
      title: "Reload now?", body: "Anything you haven't saved or sent yet will be lost.",
      confirm: "Reload", kind: "danger", cancel: "Not yet", opener: reload,
    })) {
      if (navigator.onLine) location.reload(); else say(CUT_OFF);
    }
    going = false;
  });
  later.addEventListener("click", () => { host.replaceChildren(); focusContent(false); });
  host.append(el("div", { class: "banner update-bar" }, [text, reload, later]));
}

document.addEventListener("visibilitychange", check);
window.addEventListener("online", check);
setInterval(check, EVERY);
// The check in <head> found one too late to reload unasked.
const late = () => { if (window.HARBORLINE_NEWER) show(window.HARBORLINE_NEWER); };
window.addEventListener("harborline-newer", late);
late();
