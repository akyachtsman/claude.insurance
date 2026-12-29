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
import {
  renderKeepLogin, renderKeepLanding, renderKeepInsurance, renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity,
  renderKeepAsset, renderKeepAddAsset, renderKeepAddEntity, renderKeepPolicy, renderKeepAssets,
  renderKeepRequest, renderKeepRequests,
  renderKeepUnread, renderKeepDocuments, renderKeepAccount, renderKeepSecurity,
} from "./keep/views/keep.js";
import { renderKeepHelp } from "./keep/views/help-view.js";
import { renderKeepConversation } from "./keep/views/conversation.js";
import { renderKeepWhatIf } from "./keep/views/what-if-view.js";
import { renderKeepSummary } from "./keep/views/schedule.js";
import { renderKeepInventory } from "./keep/views/inventory.js";
import { renderKeepShop } from "./keep/views/shop-view.js";
import { renderKeepChanged } from "./keep/views/changed-view.js";
import { renderKeepReview, renderKeepUpdates } from "./keep/views/outreach-view.js";
import { renderKeepMessages } from "./keep/views/messages-view.js";
import { renderKeepQuotes } from "./keep/views/quotes-view.js";
import { renderKeepShared, renderKeepLocked, renderKeepNothingShared } from "./keep/views/sharing.js";
import { isOwnPage, viewerMayOpen } from "./keep/logic/sharing.js";
import { mayOpen, deskHome } from "./desk/views/shell.js";
import { renderCoverage as renderDeskCoverage, renderAssetFile, renderClients, renderClient } from "./desk/views/coverage.js";
import { renderPacket } from "./desk/views/packet.js";
import { renderPipeline } from "./desk/views/pipeline.js";
import { renderRequest } from "./desk/views/request.js";
import { renderLeads, renderLead } from "./desk/views/leads.js";
import { renderPlacement, renderPlacements } from "./desk/views/placements.js";
import { renderUnderwriters, renderUnderwriter, renderFinder } from "./desk/views/underwriters.js";
import { renderUnderwriterForm } from "./desk/views/underwriter-form.js";
import { renderOutreach } from "./desk/views/outreach.js";
import { renderStorms } from "./desk/views/storms.js";
import { renderSettings } from "./desk/views/settings.js";
import { renderEditClient, renderNewClient } from "./desk/views/client-form.js";
import { renderCoverEntry } from "./desk/views/cover-entry.js";
import { renderEditPolicy, renderNewPolicy, renderRenewPolicy } from "./desk/views/policy-form.js";
import { renderRenewals } from "./desk/views/renewals.js";
import { renderClientList } from "./desk/views/client-list.js";
import { renderKeepReset, renderKeepSetPassword } from "./keep/views/access.js";
import { renderKeepSecondStep } from "./keep/views/second-step.js";
import { cardsInstead, checkSavedCards, savedCardsLink } from "./keep/views/saved-cards.js";
import { getSession, ensureData, refreshData, onAuthChange, getUser, isStaff, emailedLinkOpened, passwordSetup, secondStepNeeded, viewing, getEntities, recordsFailed } from "./supabase.js";
import { createNavStack, createHistorySignal } from "./nav.js";
import { pageTitle } from "./titles.js";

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

// A login change, in this tab or another, dispatches the current route again: the route
// guard then clears a page that was already on screen, which the epoch cannot do.
// A dialog hangs from <body>, outside the page the re-render replaces, so one open over a
// client's records is closed here too, unsaved.
onAuthChange(() => {
  for (const box of document.querySelectorAll("dialog[open]")) window.House.dialog.close(box);
  route();
});

// A dispatch in flight must not mount after the login behind it has changed: `dispatchKeep`
// awaits twice before the view mounts, and a sign-out landing in between would otherwise be
// painted over with the signed-out client's page (S22). One counter: an auth change calls
// `route()`, so it supersedes just as a hashchange does. Checked after EVERY await on the
// way to a mount, and in `route()` so a superseded dispatch cannot paint the error
// placeholder or steal focus.
let dispatchGen = 0;

async function route() {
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
    mount(el("div", { class: "placeholder" }, [
      el("h1", { class: "placeholder__title", text: "Something went wrong" }),
      el("p", { text: "We couldn't load this view. Please reload the page." }),
      savedCardsLink(),
    ]));
  }
  if (gen !== dispatchGen) return;
  setActiveNav(parts[0] ? `/${parts[0]}` : "/");
  arrive(parts);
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
      return dispatchKeep(parts.slice(1), params, gen);
    case "desk":
      return dispatchDesk(parts.slice(1), params, gen);
    case "hub": // back-compat with the old default route
      redirect("#/residential");
      return;
    default:
      return renderLanding();
  }
}

// The Keep sub-router. Routes: #/keep (landing), /login, /list (My
// Entities), /entities (relationships map), /grid, /entity/:id, /assets,
// /asset/:id, /inventory/:id (what is in a home; /print, for a claim), /shop/:id, /changed (and /changed/:event, what changed in the client's life), /insurance (all policies), /summary (the same to print), /what-if
// (who pays for a loss), /policy/:id, /requests (My requests),
// /request/:id (or /request?asset=<id>&cover=<finding id>, prefilled from the
// Coverage review), /conversation/:id, /add-asset, /add-entity, /documents, /account, /security,
// /help, /review (Coverage review), /updates (insurance updates), /shared (clients who
// let this person view their records), /messages (from the broker), and before sign-in
// /reset (ask for a password email) and /set-password.
// Guards every route except those three behind a Supabase Auth session, and loads the
// user's data once before rendering so the views can read it synchronously.
async function dispatchKeep(rest, params, gen) {
  const [sub, id] = rest;
  if (await cardsInstead()) return;
  if (gen !== dispatchGen) return;
  if (sub === "login") return renderKeepLogin(id);
  if (sub === "reset") return renderKeepReset();
  if (sub === "set-password") return openSetPassword(gen);

  // An emailed sign-in link lands on `#/keep` with its session still being set.
  await emailedLinkOpened();
  const session = await getSession();
  if (gen !== dispatchGen) return;
  if (!session) return renderKeepLogin();
  const factorId = await secondStepNeeded(session);
  if (gen !== dispatchGen) return;
  if (factorId) return renderKeepSecondStep(factorId, route);
  await ensureData(session.user);
  // A broker records cover and terms from their own desk, so an open tab reads again.
  await refreshData();
  // The last gate before a signed-in view mounts (see `dispatchGen`).
  if (gen !== dispatchGen) return;
  checkSavedCards();
  // Staff have their own portal; nothing in the Keep is for them.
  if (isStaff()) return redirect("#/desk");
  const instead = viewerPage(rest, params);
  if (instead) return instead();

  switch (sub) {
    case undefined:
      return renderKeepLanding();
    case "insurance":
      return renderKeepInsurance(params);
    case "summary":
      return renderKeepSummary(params);
    case "conversation":
      return renderKeepConversation(id);
    case "what-if":
      return renderKeepWhatIf(params);
    case "list":
      return renderKeepEntityList();
    case "grid":
      return renderKeepEntityGrid();
    case "add-asset":
      return renderKeepAddAsset(id);
    case "add-entity":
      return renderKeepAddEntity();
    case "entities":
      return renderKeepEntities();
    case "entity":
      return renderKeepEntity(id);
    case "assets":
      return renderKeepAssets(params);
    case "asset":
      return renderKeepAsset(id);
    case "inventory":
      return renderKeepInventory(id, rest[2]);
    case "shop":
      return renderKeepShop(id);
    case "changed":
      return renderKeepChanged(id, params);
    case "policy":
      return renderKeepPolicy(id);
    case "request":
      return renderKeepRequest(id, params);
    case "requests":
      return renderKeepRequests();
    case "documents":
      return renderKeepDocuments();
    case "account":
      return renderKeepAccount();
    case "security":
      return renderKeepSecurity();
    case "help":
      return renderKeepHelp(params);
    case "review":
      return renderKeepReview();
    case "updates":
      return renderKeepUpdates();
    case "messages":
      return renderKeepMessages();
    case "quotes":
      return renderKeepQuotes(id);
    case "shared":
      return renderKeepShared();
    default:
      return renderKeepLanding();
  }
}

const RECORD_PAGES = ["insurance", "summary", "what-if", "list", "grid", "entities", "entity", "assets", "asset", "policy", "shop", "add-asset", "add-entity", "documents", "updates"];

// What someone who only views gets in place of the page asked for, or null for the
// page itself. It refuses routes and adds none: every route is a `case` above.
function viewerPage([sub, id], params) {
  const theirs = viewing();
  if (theirs) {
    if (!viewerMayOpen(sub)) return () => redirect("#/keep");
    if (theirs.locked && !isOwnPage(sub)) return renderKeepLocked;
  }
  // A list that could not be read is not an empty one, nor is a record in it gone. The
  // other pages say so themselves.
  const aboutOne = sub === "request" && (id || params.get("asset")); // a general request needs none
  if (recordsFailed() && (aboutOne || RECORD_PAGES.includes(sub))) return renderKeepUnread;
  if (theirs) return null;
  // Someone who only views, once no client shares with them, or a new client whose
  // profile is not set up yet: nothing tells them apart, so the page speaks to both.
  const nothing = !getUser().isClient && !getEntities().length && !recordsFailed();
  return nothing && !sub ? renderKeepNothingShared : null;
}

// The Broker desk (js/desk/): #/desk (coverage board), /asset/:id, /pipeline,
// /request/:id (one request and its messages), /leads, /lead/:id, /underwriters, /underwriter/:id,
// /underwriter/new, /underwriter/:id/edit, /finder, /clients, /client/:id,
// /outreach (with /draft, /write, /messages, /standard, /updates), /storms (who is inside
// a weather warning), /settings, /cover/:policyId
// (record what a policy covers), /client-list (the rows clients see). Same guard
// as the Keep, then the role: a client goes to the Keep,
// and a route this role does not have goes to where the role starts. This picks
// screens; the row policies decide what any of them can read.
async function dispatchDesk(rest, params, gen) {
  const [sub, id, act] = rest;
  const session = await getSession();
  if (gen !== dispatchGen) return;
  if (!session) {
    // The login card is the Keep's, chrome included.
    document.body.classList.replace("in-desk", "in-keep");
    return renderKeepLogin("broker");
  }
  const factorId = await secondStepNeeded(session);
  if (gen !== dispatchGen) return;
  if (factorId) {
    document.body.classList.replace("in-desk", "in-keep");
    return renderKeepSecondStep(factorId, route);
  }
  await ensureData(session.user);
  if (gen !== dispatchGen) return;
  checkSavedCards();
  if (!isStaff()) return redirect("#/keep");
  const { role } = getUser();
  if (!mayOpen(role, sub)) return redirect(deskHome(role));

  // Desk views load their own rows, so each checks this again before mounting.
  const alive = () => gen === dispatchGen;
  switch (sub) {
    case undefined: return renderDeskCoverage(params, alive);
    case "asset": return renderAssetFile(id, alive);
    case "packet": return renderPacket(id, params, alive);
    case "pipeline": return renderPipeline(alive);
    case "request": return renderRequest(id, alive);
    case "leads": return renderLeads(alive);
    case "lead": return renderLead(id, alive);
    case "placements": return renderPlacements(alive);
    case "placement": return renderPlacement(id, alive);
    case "underwriters": return renderUnderwriters(alive);
    case "underwriter": return id === "new" ? renderUnderwriterForm(null, alive) : act === "edit" ? renderUnderwriterForm(id, alive) : renderUnderwriter(id, alive);
    case "finder": return renderFinder(params, alive);
    case "clients": return renderClients(alive);
    case "client": return id === "new" ? renderNewClient(params, alive) : act === "edit" ? renderEditClient(id, alive) : renderClient(id, alive);
    case "outreach": return renderOutreach(id, params, alive);
    case "storms": return renderStorms(alive);
    case "settings": return renderSettings();
    case "cover": return renderCoverEntry(id, alive);
    case "policy": return id === "new" ? renderNewPolicy(params, alive) : act === "renew" ? renderRenewPolicy(id, params, alive) : renderEditPolicy(id, alive);
    case "renewals": return renderRenewals(alive);
    case "client-list": return renderClientList(alive);
  }
}

async function openSetPassword(gen) {
  const setup = await passwordSetup();
  // The server won't change a password until the second step is done.
  const factorId = setup.state === "ready" ? await secondStepNeeded(await getSession()) : null;
  if (gen !== dispatchGen) return;
  if (factorId) return renderKeepSecondStep(factorId, route);
  renderKeepSetPassword(setup);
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

window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", route);
if (document.readyState !== "loading") route();
