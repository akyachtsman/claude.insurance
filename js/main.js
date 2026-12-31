// main.js — app bootstrap and hash router.
// Routes: #/ (landing), #/residential, #/commercial, #/coverage/:id,
//         #/qualify, #/summary, #/keep/… (client portal), #/desk/… (broker desk).
//         Deep-linkable; old #/hub redirects to #/residential.

import { draft, el, focusContent, mount } from "./dom.js";
import { renderLanding } from "./views/landing.js";
import { renderSection } from "./views/section.js";
import { renderCoverage } from "./views/coverage.js";
import { renderQualify } from "./views/qualify.js";
import { renderSummary } from "./views/summary.js";
import { createNavStack, createHistorySignal } from "./nav.js";
import { pageTitle } from "./titles.js";
import { noAnswer, timeLimit } from "./wait.js";
import { cardsInstead, savedCardsLink } from "./offline-cards.js";
import "./update-notice.js";

// Programmatic navigation. Re-renders if the hash is unchanged.
// → when it re-renders, a promise of the page being drawn
export function go(hash) {
  if (location.hash === hash) return route();
  location.hash = hash;
}

// Send the visitor on from an address that shows no page. Neither the browser's Back nor
// the page's own returns to it.
export function redirect(hash) {
  if (nav.dropTop() === hash) history.back(); // they came from there
  else location.replace(hash);
}

// Navigation stack for "origin-aware back" (.main/CODING.md, Standards).
// Logic lives in js/nav.js (pure + unit-tested in js/nav.test.mjs).
const nav = createNavStack();
// Stamps each history entry with an identity so the nav stack can tell a Back/Forward from
// a link, and WHICH entry it landed on. The two halves live and are tested in nav.js.
const navSignal = createHistorySignal(window.history);
export function previousRoute() { return nav.previous(); }
// Record what the page now shows in the address of the entry we are on, without
// dispatching: a filtered list can be linked to, and Back returns to it. `leaving` when the
// page on screen is about to go instead.
export function replaceRoute(hash, { leaving = false } = {}) {
  const stays = !leaving && shown === location.hash;
  try { history.replaceState(history.state, "", hash); } catch { return; } // a sandboxed page keeps its address
  nav.replaceTop(hash);
  if (stays) shown = hash;
}

// The client portal and the Broker desk, with the database client they need, are most of the
// app. A public page shows without them, and `start` brings them in behind it: not only when
// a login asks, since a page left open across a deploy would then mix old files with new.
let portal = null;
let loading = null;
function loadPortal() {
  loading ||= import("./portal.js").then((m) => { portal = m; return m; }, (e) => { loading = null; window.HARBORLINE_FAILED?.(); throw e; });
  return loading;
}
// The browser offers once to install the app, maybe before the portal is here to keep it
// (js/keep/views/install.js).
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.HARBORLINE_INSTALL = e; });
window.addEventListener("appinstalled", () => { window.HARBORLINE_INSTALL = null; });

// A dispatch in flight must not mount after the login behind it has changed: `dispatchKeep`
// awaits twice before the view mounts, and a sign-out landing in between would otherwise be
// painted over with the signed-out client's page (S22). One counter: an auth change calls
// `route()`, so it supersedes just as a hashchange does. Checked after EVERY await on the
// way to a mount, and in `route()` so a superseded dispatch cannot paint the error
// placeholder or steal focus.
let dispatchGen = 0;

// Every press answers at once (design.md §4). When the page a link leads to has to wait for
// something, "Loading…" takes the place of the content until it is here: inside the
// signed-in frame where that stays, else as the page. Not for the address already on screen
// (`shown`), drawn again after a save: there the button that was pressed is still busy.
const SOON = 80; // ms: a page ready by then just appears
let shown = null;
const loadingLine = (cls) => el("div", { class: `boot ${cls}`, attrs: { role: "status" } }, [el("span", { text: "Loading…" })]);
const CONTENT = { keep: "#app .k-wrap", desk: "#app .d-page" };
function showLoading(top) {
  const place = CONTENT[top] && document.querySelector(CONTENT[top]);
  if (!place) return mount(loadingLine("boot--now"));
  const held = place.contains(document.activeElement);
  place.replaceChildren(loadingLine("boot--now boot--in"));
  if (held) focusContent(false);
  window.scrollTo(0, 0);
}

function giveUp(boot, top) {
  const again = el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Try again" });
  again.addEventListener("click", () => {
    if (!portal && ["keep", "desk"].includes(top)) { again.disabled = true; location.reload(); return; } // a download that hangs is asked for once a page
    boot.replaceWith(loadingLine(`boot--now${boot.classList.contains("boot--in") ? " boot--in" : ""}`));
    focusContent(false);
    route();
  });
  boot.replaceChildren(el("p", { text: `This page hasn't loaded. ${noAnswer("Loading…")}` }), again, savedCardsLink());
}

function address() {
  const [pathPart, query] = (location.hash.replace(/^#/, "") || "/").split("?");
  return { parts: pathPart.split("/").filter(Boolean), params: new URLSearchParams(query || "") }; // ["coverage","home"]
}
export async function route() {
  const fullHash = location.hash || "#/";
  nav.track(fullHash, navSignal());
  portal?.leavePage();
  const { parts, params } = address();

  // Bumped here, after the code above that could throw: claiming the counter is a promise to
  // render something.
  //
  // The Keep and the desk swap the public site's chrome for their own (CSS via body class).
  document.body.classList.toggle("in-keep", parts[0] === "keep");
  document.body.classList.toggle("in-desk", parts[0] === "desk");

  const gen = ++dispatchGen;
  const app = document.getElementById("app"), was = app.firstChild;
  const waiting = setTimeout(() => {
    if (gen === dispatchGen && app.firstChild === was && shown !== fullHash && !app.querySelector(".boot")) showLoading(parts[0]);
  }, SOON);
  // No answer in time: "Loading…" says so. The page still shows if it comes after all.
  const stop = timeLimit(() => { if (gen === dispatchGen) for (const boot of app.querySelectorAll(".boot")) giveUp(boot, parts[0]); });
  try {
    // A dialog hangs off <body>, so drawing a page does not remove it. It belongs
    // to the page, and the login, that opened it.
    for (const d of document.querySelectorAll("dialog[open]")) window.House.dialog.close(d);
    await dispatch(parts, params, () => gen === dispatchGen);
  } catch (err) {
    console.error("route error:", err);
    if (gen !== dispatchGen) return;
    mountFailure();
  } finally { clearTimeout(waiting); stop(); }
  if (gen !== dispatchGen) return;
  setActiveNav(parts[0] ? `/${parts[0]}` : "/");
  arrive(parts);
}

function mountFailure() {
  mount(el("div", { class: "placeholder" }, [
    el("h1", { class: "placeholder__title", text: "Something went wrong" }),
    el("p", { text: "We couldn't load this view. Please reload the page." }),
    savedCardsLink(),
  ]));
}

// Draw the page on screen again, by itself, as the draft `d` (js/live.js). Until it is put in,
// the page on screen is the one that counts.
export async function drawAgain(d) {
  const { parts, params } = address();
  let gen = null;
  d.taken.push(() => { gen = ++dispatchGen; });
  await dispatch(parts, params, () => (gen === null ? draft === d : gen === dispatchGen));
  if (d.placed && gen === dispatchGen) nameTab(parts);
}

// `alive`: the page is still the one asked for.
async function dispatch(parts, params, alive) {
  const [top, sub] = parts;
  switch (top) {
    case undefined:
      return renderLanding();
    case "residential":
    case "commercial":
      return renderSection(top, alive);
    case "coverage":
      return renderCoverage(sub, alive);
    case "qualify":
      return renderQualify(params, alive);
    case "summary":
      return renderSummary(alive);
    case "keep":
    case "desk": {
      // Before the download, which has no connection either.
      if (top === "keep" && await cardsInstead()) return;
      if (!alive()) return;
      if (!portal && !document.querySelector(".boot")) {
        const boot = loadingLine("boot--now");
        mount(boot);
        // On a signal too weak for the portal, the ID cards on this device still open.
        setTimeout(() => { if (boot.isConnected && !boot.querySelector("a")) boot.append(savedCardsLink()); }, 8000);
      }
      const { dispatchKeep, dispatchDesk } = await loadPortal();
      if (!alive()) return;
      return (top === "keep" ? dispatchKeep : dispatchDesk)(parts.slice(1), params, alive);
    }
    case "hub": // back-compat with the old default route
      redirect("#/residential");
      return;
    default:
      return renderLanding();
  }
}

function setActiveNav(path) {
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.getAttribute("data-nav") === path) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

// Name the tab, and the region focus goes to, for the page that just arrived. A first
// load leaves focus at the top of the page, where Tab starts at "Skip to content".
const HOME_TITLE = document.title;
let arrived = false;
function nameTab(parts) {
  const app = document.getElementById("app");
  document.title = pageTitle(parts, {
    heading: app.querySelector("h1")?.textContent.trim(), signIn: Boolean(app.querySelector(".k-authcard")), home: HOME_TITLE,
  });
}
function arrive(parts) {
  const app = document.getElementById("app");
  // An address that only sends on to another has drawn nothing: the next one arrives.
  if (app.querySelector(".boot")) return;
  shown = location.hash || "#/";
  nameTab(parts);
  if (arrived) focusContent(false);
  arrived = true;
}

// The skip link is a jump, not a route: followed as a link, "#app" is an address the
// router does not know, which is the public home page.
document.querySelector(".skip-link").addEventListener("click", (e) => { e.preventDefault(); focusContent(true); });

// The public header's phone menu is a native <details>; this closes it when a
// link in it is followed, on a tap elsewhere, and on Escape (focus goes back).
const siteMenu = document.querySelector(".site-menu");
if (siteMenu) {
  document.addEventListener("click", (e) => {
    if (e.target.closest(".site-menu__panel a") || !siteMenu.contains(e.target)) siteMenu.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !siteMenu.open) return;
    siteMenu.open = false;
    siteMenu.querySelector("summary").focus();
  });
}

// Delegated navigation for non-anchor controls (e.g. the nav CTA button).
document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-go]");
  if (trigger) {
    e.preventDefault();
    go(`#${trigger.getAttribute("data-go")}`);
  }
});

// js/supabase.js takes an emailed link's tokens out of the address as it loads, which
// has to come before the first route is read. When that download fails they stay in the
// address, for the reload the page asks for; read as a route, they are the public home.
const start = () => (window.HARBORLINE_EMAILED
  ? loadPortal().then(() => route(), (err) => { console.error("portal download:", err); if (!dispatchGen) mountFailure(); })
  : route().then(() => { setTimeout(() => loadPortal().catch((err) => console.warn("portal download:", err)), 500); }));
// Such a link opened in a tab that already holds the app only changes the hash: load again.
window.addEventListener("hashchange", () => (window.HARBORLINE_LINK.test(location.hash) ? location.reload() : route()));
window.addEventListener("DOMContentLoaded", start);
if (document.readyState !== "loading") start();
