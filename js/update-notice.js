// update-notice.js — an open page goes on running the version it was loaded with. This
// asks now and then which version is published, and offers a reload once a newer one is.
// It never reloads by itself. (A page the browser kept is caught in index.html's <head>.)

import { el, focusContent } from "./dom.js";
import { getProfile, isSubmitted } from "./store.js";

const EVERY = 15 * 60_000;
const GAP = 5 * 60_000; // coming back to the tab again and again asks once
const TEXT = "A new version is ready.";

const host = document.getElementById("update");
let asked = Date.now();
let told = 0; // the newest version the person has been told of, also after "Later"

// When the published version went out, or 0 with no answer.
async function published() {
  try {
    const res = await fetch(location.pathname, { method: "HEAD", cache: "no-cache" });
    return (res.ok && Date.parse(res.headers.get("last-modified"))) || 0;
  } catch { return 0; }
}

async function check() {
  if (document.hidden || Date.now() - asked < GAP) return;
  asked = Date.now();
  const live = await published();
  // Two of GitHub's servers can date one deploy a second apart.
  if (live - Math.max(window.HARBORLINE_MADE, told) > 1e4) show(live);
}

// Typing since this page opened, and the questionnaire's answers, are gone after a reload.
let typed = false;
const typing = (e) => { if (e.target.type !== "search") typed = true; };
const atRisk = () => typed || /^#\/qualify\b/.test(location.hash) || Boolean(getProfile() && !isSubmitted());

function show(live) {
  told = live;
  if (host.firstChild) return;
  const text = el("span", { text: TEXT });
  const reload = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Reload" });
  const later = el("button", { class: "btn", attrs: { type: "button" }, text: "Later" });
  reload.addEventListener("click", async () => {
    reload.disabled = true;
    text.textContent = TEXT;
    try {
      // With no connection a reload would swap the page for the browser's error.
      if (!(await published())) { text.textContent = "The new version can't be reached. Check your connection and try again."; return; }
      if (atRisk()) {
        if (!window.House) await import("../styles/components.js");
        if (!(await window.House.confirm({
          title: "Reload now?", body: "Anything on this page that isn't saved or sent will be lost.",
          confirm: "Reload", cancel: "Not yet", opener: reload,
        }))) return;
      }
      location.reload();
    } finally { reload.disabled = false; }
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
