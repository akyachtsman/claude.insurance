// main.js — app bootstrap and hash router.
// Routes: #/ (landing), #/residential, #/commercial, #/coverage/:id,
//         #/qualify, #/summary, #/keep/… (client portal), #/desk/… (broker desk).
//         Deep-linkable; old #/hub redirects to #/residential.

import { el, mount } from "./dom.js";
import { renderLanding } from "./views/landing.js";
import { renderSection } from "./views/section.js";
import { renderCoverage } from "./views/coverage.js";
import { renderQualify } from "./views/qualify.js";
import { renderSummary } from "./views/summary.js";
import {
  renderKeepLogin, renderKeepLanding, renderKeepInsurance, renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity,
  renderKeepAsset, renderKeepAddAsset, renderKeepAddEntity, renderKeepPolicy, renderKeepAssets,
  renderKeepRequest, renderKeepRequests,
  renderKeepDocuments, renderKeepAccount, renderKeepSecurity,
} from "./keep/views/keep.js";
import { renderKeepHelp } from "./keep/views/help-view.js";
import { renderKeepConversation } from "./keep/views/conversation.js";
import { renderKeepWhatIf } from "./keep/views/what-if-view.js";
import { renderKeepSummary } from "./keep/views/schedule.js";
import { renderKeepShop } from "./keep/views/shop-view.js";
import { renderKeepReview, renderKeepUpdates } from "./keep/views/outreach-view.js";
import { renderKeepMessages } from "./keep/views/messages-view.js";
import { renderKeepShared, renderKeepLocked, renderKeepNothingShared } from "./keep/views/sharing.js";
import { isOwnPage, viewerMayOpen } from "./keep/logic/sharing.js";
import { mayOpen, deskHome } from "./desk/views/shell.js";
import { renderCoverage as renderDeskCoverage, renderAssetFile, renderClients, renderClient } from "./desk/views/coverage.js";
import { renderPipeline } from "./desk/views/pipeline.js";
import { renderRequest } from "./desk/views/request.js";
import { renderUnderwriters, renderUnderwriter, renderFinder } from "./desk/views/underwriters.js";
import { renderUnderwriterForm } from "./desk/views/underwriter-form.js";
import { renderOutreach } from "./desk/views/outreach.js";
import { renderSettings } from "./desk/views/settings.js";
import { renderCoverEntry } from "./desk/views/cover-entry.js";
import { renderEditPolicy, renderNewPolicy } from "./desk/views/policy-form.js";
import { renderClientList } from "./desk/views/client-list.js";
import { renderKeepReset, renderKeepSetPassword } from "./keep/views/access.js";
import { renderKeepSecondStep } from "./keep/views/second-step.js";
import { getSession, ensureData, refreshData, onAuthChange, getUser, isStaff, emailedLinkOpened, passwordSetup, secondStepNeeded, viewing, getEntities, recordsFailed } from "./supabase.js";
import { createNavStack, createHistorySignal } from "./nav.js";

// Programmatic navigation. Re-renders if the hash is unchanged.
export function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

// Navigation stack for "origin-aware back" (see CLAUDE.md coding standards).
// Logic lives in js/nav.js (pure + unit-tested in js/nav.test.mjs).
const nav = createNavStack();
// Stamps each history entry with an identity so the nav stack can tell a
// Back/Forward from a link, and WHICH entry it landed on. Lives in nav.js so
// the two halves of that scheme are unit-tested together — they disagreeing is
// what the last two review rounds found.
const navSignal = createHistorySignal(window.history);
export function previousRoute() { return nav.previous(); }
// Record what the page now shows in the address of the entry we are on, without
// dispatching: a filtered list can be linked to, and Back returns to it.
export function replaceRoute(hash) {
  try { history.replaceState(history.state, "", hash); } catch { return; } // a sandboxed page keeps its address
  nav.replaceTop(hash);
}

// ⚠️ A LOGIN CHANGE RE-DISPATCHES THE CURRENT ROUTE, including one that happened
// in ANOTHER TAB. Without this, a cross-tab sign-out left this tab sitting on a
// rendered Keep page — the Help desk still showing the previous person's
// question, answer and credited record values — because the epoch only guards
// what is WRITTEN or RESTORED, never what is already on screen. Re-dispatching
// runs the route guard, which sends an unauthenticated Keep route to the login
// card and so clears it. Found by Codex, round 19.
//
// A dialog hangs from <body>, outside the page the re-render replaces, so one open
// over a client's records is closed here too, unsaved.
onAuthChange(() => {
  for (const box of document.querySelectorAll("dialog[open]")) window.House.dialog.close(box);
  route();
});

// ⚠️ A DISPATCH IN FLIGHT MUST NOT MOUNT AFTER THE LOGIN BEHIND IT HAS CHANGED.
// `dispatchKeep` awaits `getSession()` and then `ensureData()`, so a COLD Keep
// navigation has two suspension points between the guard passing and the view
// mounting. A sign-out landing in either of them re-dispatches (above), renders
// the login card — and then the original dispatch resumed and mounted the
// signed-out client's private page OVER it, with their entities, policies and
// values on screen under no session at all. The epoch guards what Help WRITES
// and RESTORES, and round 19 guarded what is ALREADY RENDERED; neither reaches a
// render that has not happened yet. Found by Codex, round 20.
//
// One counter, bumped at the top of every `route()`: an auth change calls
// `route()`, so it supersedes by the same mechanism as a hashchange, and there is
// no second thing to keep in step. Checked after EVERY await on the way to a
// mount, and in `route()` itself so a superseded dispatch cannot paint the error
// placeholder or steal focus.
let dispatchGen = 0;

async function route() {
  const fullHash = location.hash || "#/";
  nav.track(fullHash, navSignal());

  const raw = location.hash.replace(/^#/, "") || "/";
  const [pathPart, query] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean); // ["coverage","home"]
  const params = new URLSearchParams(query || "");

  // ⚠️ BUMPED HERE, NOT AT THE TOP OF THE FUNCTION. The first version claimed
  // the counter and then ran `nav.track` and the hash parse above it, outside
  // the `try` — so a throw in either one superseded whatever was in flight and
  // then rendered nothing itself, leaving the page blank or stale with only an
  // unhandled rejection to show for it. Claiming the counter is a promise to
  // render; make it after the code that could break that promise. Found by an
  // independent review of the round-20 commit, which called it the only route to
  // a blank page it could find. Everything from here down is inside the `try`.
  // The Keep portal swaps the public site chrome for its own (CSS via body class).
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
    ]));
  }
  if (gen !== dispatchGen) return;
  setActiveNav(parts[0] ? `/${parts[0]}` : "/");
  focusMain();
}

async function dispatch(parts, params, gen) {
  const [top, sub] = parts;
  switch (top) {
    case undefined:
      return renderLanding();
    case "residential":
    case "commercial":
      return renderSection(params, top);
    case "coverage":
      return renderCoverage(params, sub);
    case "qualify":
      return renderQualify(params);
    case "summary":
      return renderSummary(params);
    case "keep":
      return dispatchKeep(parts.slice(1), params, gen);
    case "desk":
      return dispatchDesk(parts.slice(1), params, gen);
    case "hub": // back-compat with the old default route
      location.replace("#/residential");
      return;
    default:
      return renderLanding();
  }
}

// The Keep sub-router. Routes: #/keep (landing), /login, /list (My
// Entities), /entities (relationships map), /grid, /entity/:id, /assets,
// /asset/:id, /shop/:id, /insurance (all policies), /summary (the same to print), /what-if
// (who pays for a loss), /policy/:id, /requests (My requests),
// /request/:id (or /request?asset=<id>&cover=<finding id>, prefilled from the
// Coverage review), /conversation/:id, /add-asset, /add-entity, /documents, /account, /security,
// /help, /review (Coverage review), /updates (insurance updates), /shared (clients who
// let this person view their records), and before
// sign-in /reset (ask for a password email) and /set-password.
// Guards every route except those three behind a Supabase Auth session, and loads the
// user's data once before rendering so the views can read it synchronously.
async function dispatchKeep(rest, params, gen) {
  const [sub, id] = rest;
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
  // The last gate before a signed-in view mounts. See the note on `dispatchGen`:
  // without this the page below renders under whatever session arrives next,
  // including none.
  if (gen !== dispatchGen) return;
  // Staff have their own portal; nothing in the Keep is for them.
  if (isStaff()) return location.replace("#/desk");
  const instead = viewerPage(rest);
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
      return renderKeepEntity({}, id);
    case "assets":
      return renderKeepAssets(params);
    case "asset":
      return renderKeepAsset({}, id);
    case "shop":
      return renderKeepShop(id);
    case "policy":
      return renderKeepPolicy({}, id);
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
    case "shared":
      return renderKeepShared();
    default:
      return renderKeepLanding();
  }
}

// What someone who only views gets in place of the page asked for, or null for the
// page itself. It refuses routes and adds none: every route is a `case` above.
function viewerPage([sub]) {
  const theirs = viewing();
  if (theirs) {
    if (!viewerMayOpen(sub)) return () => location.replace("#/keep");
    return theirs.locked && !isOwnPage(sub) ? renderKeepLocked : null;
  }
  // Someone who only views, once no client shares with them, or a new client whose
  // profile is not set up yet: nothing tells them apart, so the page speaks to both.
  const nothing = !getUser().isClient && !getEntities().length && !recordsFailed();
  return nothing && !sub ? renderKeepNothingShared : null;
}

// The Broker desk (js/desk/): #/desk (coverage board), /asset/:id, /pipeline,
// /request/:id (one request and its messages), /underwriters, /underwriter/:id,
// /underwriter/new, /underwriter/:id/edit, /finder, /clients, /client/:id,
// /outreach (with /draft, /write, /messages, /standard, /updates), /settings, /cover/:policyId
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
  if (!isStaff()) return location.replace("#/keep");
  const { role } = getUser();
  if (!mayOpen(role, sub)) return location.replace(deskHome(role));

  // Desk views load their own rows, so each checks this again before mounting.
  const alive = () => gen === dispatchGen;
  switch (sub) {
    case undefined: return renderDeskCoverage(params, alive);
    case "asset": return renderAssetFile(id, alive);
    case "pipeline": return renderPipeline(alive);
    case "request": return renderRequest(id, alive);
    case "underwriters": return renderUnderwriters(alive);
    case "underwriter": return id === "new" ? renderUnderwriterForm(null, alive) : act === "edit" ? renderUnderwriterForm(id, alive) : renderUnderwriter(id, alive);
    case "finder": return renderFinder(params, alive);
    case "clients": return renderClients(alive);
    case "client": return renderClient(id, alive);
    case "outreach": return renderOutreach(id, params, alive);
    case "settings": return renderSettings();
    case "cover": return renderCoverEntry(id, alive);
    case "policy": return id === "new" ? renderNewPolicy(params, alive) : renderEditPolicy(id, alive);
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

// Move focus to the main region on navigation (a11y), without scroll jank.
function focusMain() {
  const app = document.getElementById("app");
  if (app) app.focus({ preventScroll: true });
}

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
