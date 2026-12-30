// update-notice.js — an open page goes on running the version it was loaded with. This
// asks now and then which version is published, and offers a reload once a newer one is.
// (A page the browser kept is caught in index.html's <head>.) It never reloads by itself,
// and always asks first: what a page holds unsaved (typing, a filled form, a draft kept for
// later, a send under way) can't be told from here.

import { el, focusContent } from "./dom.js";
import "../styles/components.js"; // window.House, for the question; public pages have no portal yet

const EVERY = 15 * 60_000;
const GAP = 5 * 60_000; // coming back to the tab again and again asks once
const WAIT = 10_000;
const TEXT = "A new version is ready.";
const CUT_OFF = "The new version can't be reached. Check your connection and try again.";

const host = document.getElementById("update");
let asked = Date.now();
let told = 0; // the newest version the person has been told of, also after "Later"

// When the published version went out, or 0 with no answer.
async function published() {
  try {
    const res = await Promise.race([
      fetch(location.pathname, { method: "HEAD", cache: "no-cache" }),
      new Promise((_, fail) => { setTimeout(fail, WAIT); }),
    ]);
    return (res.ok && Date.parse(res.headers.get("last-modified"))) || 0;
  } catch { return 0; }
}

async function check() {
  if (document.hidden || Date.now() - asked < GAP) return;
  asked = Date.now();
  const live = await published();
  if (!live) asked = 0; // no answer: ask again as soon as there is a connection
  // Two of GitHub's servers can date one deploy a second apart.
  if (live - Math.max(window.HARBORLINE_MADE, told) > 1e4) show(live);
}

function show(live) {
  told = live;
  if (host.firstChild) return;
  const text = el("span", { text: TEXT });
  const reload = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Reload" });
  const later = el("button", { class: "btn", attrs: { type: "button" }, text: "Later" });
  let going = false; // not `disabled`, which would drop the focus
  reload.addEventListener("click", async () => {
    if (going) return;
    going = true;
    text.textContent = "Checking the connection…";
    // With no connection a reload would swap the page for the browser's error. Checked
    // before the question: nothing done after the yes can then be lost.
    const ready = await published();
    going = false;
    if (!reload.isConnected) return; // "Later" was pressed meanwhile
    text.textContent = ready ? TEXT : CUT_OFF;
    // It may open while someone types: "danger" puts the focus on "Not yet".
    if (ready && await window.House.confirm({
      title: "Reload now?", body: "Anything you haven't saved or sent yet will be lost.",
      confirm: "Reload", kind: "danger", cancel: "Not yet", opener: reload,
    })) location.reload();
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
