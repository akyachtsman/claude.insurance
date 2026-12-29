// main.js — app bootstrap and hash router.
// Routes: #/ (landing), #/residential, #/commercial, #/coverage/:id,
//         #/qualify, #/summary, #/keep/… (client portal), #/desk/… (broker desk).
//         Deep-linkable; old #/hub redirects to #/residential.

import { el, focusContent, mount } from "./dom.js";
import { renderLanding } from "./views/landing.js";
import { renderSection } from "./views/section.js";
import { renderCoverage } from "./views/coverage.js";
import { renderQualify } from "./views/qualify.js";
import { renderSummary } from "./views/summary.js";
import { createNavStack, createHistorySignal } from "./nav.js";
import { pageTitle } from "./titles.js";
import { cardsInstead, savedCardsLink } from "./offline-cards.js";

// Programmatic navigation. Re-renders if the hash is unchanged.
export function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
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
// dispatching: a filtered list can be linked to, and Back returns to it.
export function replaceRoute(hash) {
  try { history.replaceState(history.state, "", hash); } catch { return; } // a sandboxed page keeps its address
  nav.replaceTop(hash);
}

// The client portal and the Broker desk, with the database client they need, arrive with
// the first address that asks for them: a visitor to the public site never downloads them.
// A failed download is asked for again next time.
let portal = null;
let loading = null;
// True once the portal's files are known to be of this page's own deploy. A page that began
// on a portal address asked for them all together (index.html).
let joined = document.body.className !== "";
function loadPortal() {
  loading ||= import("./portal.js").then((m) => { portal = m; return m; }, (e) => { loading = null; throw e; });
  return loading;
}
// Pointing at a login link, or tabbing to it, starts the download.
for (const type of ["pointerover", "focusin"]) {
  document.addEventListener(type, (e) => { if (e.target.closest?.('a[href^="#/keep"]')) loadPortal().catch(() => {}); }, { passive: true });
}

// A dispatch in flight must not mount after the login behind it has changed: `dispatchKeep`
// awaits twice before the view mounts, and a sign-out landing in between would otherwise be
// painted over with the signed-out client's page (S22). One counter: an auth change calls
// `route()`, so it supersedes just as a hashchange does. Checked after EVERY await on the
// way to a mount, and in `route()` so a superseded dispatch cannot paint the error
// placeholder or steal focus.
let dispatchGen = 0;

export async function route() {
  const fullHash = location.hash || "#/";
  nav.track(fullHash, navSignal());

  const raw = location.hash.replace(/^#/, "") || "/";
  const [pathPart, query] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean); // ["coverage","home"]
  const params = new URLSearchParams(query || "");

  // Bumped here, after the code above that could throw: claiming the counter is a promise to
  // render something.
  //
  // The Keep and the desk swap the public site's chrome for their own (CSS via body class).
  document.body.classList.toggle("in-keep", parts[0] === "keep");
  document.body.classList.toggle("in-desk", parts[0] === "desk");

  const gen = ++dispatchGen;
  try {
    // A dialog hangs off <body>, so drawing a page does not remove it. It belongs
    // to the page, and the login, that opened it.
    for (const d of document.querySelectorAll("dialog[open]")) window.House.dialog.close(d);
    await dispatch(parts, params, gen);
  } catch (err) {
    console.error("route error:", err);
    if (gen !== dispatchGen) return;
    mountFailure();
  }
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

async function dispatch(parts, params, gen) {
  const [top, sub] = parts;
  const alive = () => gen === dispatchGen; // the page is still the one asked for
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
        const boot = el("div", { class: "boot" }, [el("span", { text: "Loading…" })]);
        mount(boot);
        // On a signal too weak for the portal, the ID cards on this device still open.
        setTimeout(() => { if (boot.isConnected && !boot.querySelector("a")) boot.append(savedCardsLink()); }, 8000);
      }
      const renew = () => window.HARBORLINE_RENEW?.(alive);
      const renewing = joined ? null : renew();
      const { dispatchKeep, dispatchDesk } = await loadPortal().catch(async (err) => {
        if (await (renewing || renew())) await new Promise(() => {});   // the page starts again
        throw err;
      });
      if (await renewing) await new Promise(() => {});
      if (!alive()) return;
      joined = true;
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
function arrive(parts) {
  const app = document.getElementById("app");
  // An address that only sends on to another has drawn nothing: the next one arrives.
  if (app.querySelector(".boot")) return;
  document.title = pageTitle(parts, {
    heading: app.querySelector("h1")?.textContent.trim(), signIn: Boolean(app.querySelector(".k-authcard")), home: HOME_TITLE,
  });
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
  ? loadPortal().then(route, (err) => { console.error("portal download:", err); if (!dispatchGen) mountFailure(); })
  : route());
window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", start);
if (document.readyState !== "loading") start();
