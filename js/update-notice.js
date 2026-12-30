// update-notice.js — an open page goes on running the version it was loaded with. This
// asks now and then which version is published, and offers a reload once a newer one is.
// It never reloads by itself. (A page the browser kept is caught in index.html's <head>.)

import { el, focusContent } from "./dom.js";
import { getProfile, isSubmitted } from "./store.js";
import { sending } from "./sending.js";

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
    const res = await fetch(location.pathname, { method: "HEAD", cache: "no-cache", signal: AbortSignal.timeout(WAIT) });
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

// Typing since this page opened, the questionnaire's answers and what is still being sent
// are gone after a reload.
let typed = false;
const typing = (e) => { if (e.target.type !== "search") typed = true; };
const atRisk = () => typed || sending() || /^#\/qualify\b/.test(location.hash) || Boolean(getProfile() && !isSubmitted());

function show(live) {
  told = live;
  if (host.firstChild) return;
  const text = el("span", { text: TEXT });
  const reload = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Reload" });
  const later = el("button", { class: "btn", attrs: { type: "button" }, text: "Later" });
  reload.addEventListener("click", async () => {
    reload.disabled = true;
    text.textContent = TEXT;
    // With no connection a reload would swap the page for the browser's error.
    const ready = await published() && (window.House || await import("../styles/components.js").catch(() => null));
    if (!reload.isConnected) return; // "Later" was pressed meanwhile
    reload.disabled = false; // before the dialog, which gives the focus back to it
    if (!ready) { text.textContent = CUT_OFF; reload.focus(); return; }
    if (atRisk() && !(await window.House.confirm({
      title: "Reload now?", body: "Anything that isn't saved or sent yet will be lost.",
      confirm: "Reload", cancel: "Not yet", opener: reload,
    }))) return;
    location.reload();
  });
  later.addEventListener("click", () => { host.replaceChildren(); focusContent(false); });
  host.append(el("div", { class: "banner update-bar" }, [text, reload, later]));
}

document.addEventListener("input", typing, true);
document.addEventListener("change", typing, true);
window.addEventListener("hashchange", () => { typed = false; });
document.addEventListener("visibilitychange", check);
window.addEventListener("online", check);
setInterval(check, EVERY);
// The check in <head> found one too late to reload unasked.
const late = () => { if (window.HARBORLINE_NEWER) show(window.HARBORLINE_NEWER); };
window.addEventListener("harborline-newer", late);
late();
