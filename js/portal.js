// portal.js — the signed-in half of the router: the Keep (#/keep/…) and the Broker
// desk (#/desk/…). main.js downloads this file, and everything it imports, with the
// first address that needs it. `alive()` is false once a newer dispatch has begun.

import {
  renderKeepLogin, notABroker, renderKeepLanding, renderKeepInsurance, renderKeepEntityList, renderKeepEntityGrid, renderKeepEntities, renderKeepEntity,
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
import { checkSavedCards } from "./keep/views/saved-cards.js";
import { getSession, ensureData, refreshData, onAuthChange, getUser, isStaff, signOut, emailedLinkOpened, passwordSetup, secondStepNeeded, viewing, getEntities, recordsFailed, invalidate, readAnswer, watchRequests } from "./supabase.js";
import { drawAgain, redirect, route } from "./main.js";
import { signal, startLive } from "./live.js";
export { leavePage } from "./live.js";

startLive({
  read: readAnswer, viewing,
  // The shared records are read again first, so every page drawn from them is.
  draw: async (d) => { await refreshData(0); await drawAgain(d); },
  again: () => { invalidate(); route(); },
});

// A login change, in this tab or another, dispatches the current route again: the route
// guard then clears a page that was already on screen, which the epoch cannot do.
// A dialog hangs from <body>, outside the page the re-render replaces, so one open over a
// client's records is closed here too, unsaved.
let stopWatching = null;
const watch = () => { stopWatching ||= watchRequests(signal); };
onAuthChange(() => {
  stopWatching?.();
  stopWatching = null;
  for (const box of document.querySelectorAll("dialog[open]")) window.House.dialog.close(box);
  route();
});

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
export async function dispatchKeep(rest, params, alive) {
  const [sub, id] = rest;
  if (sub === "login") return renderKeepLogin(id);
  if (sub === "reset") return renderKeepReset();
  if (sub === "set-password") return openSetPassword(alive);

  // An emailed sign-in link lands on `#/keep` with its session still being set.
  await emailedLinkOpened();
  const session = await getSession();
  if (!alive()) return;
  if (!session) return renderKeepLogin();
  const factorId = await secondStepNeeded(session);
  if (!alive()) return;
  if (factorId) return renderKeepSecondStep(factorId, route);
  await ensureData(session.user);
  // A broker records cover and terms from their own desk, so an open tab reads again.
  await refreshData();
  // The last gate before a signed-in view mounts (see `dispatchGen` in main.js).
  if (!alive()) return;
  watch();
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
export async function dispatchDesk(rest, params, alive) {
  const [sub, id, act] = rest;
  const session = await getSession();
  if (!alive()) return;
  if (!session) {
    // The login card is the Keep's, chrome included.
    document.body.classList.replace("in-desk", "in-keep");
    return renderKeepLogin("broker");
  }
  const factorId = await secondStepNeeded(session);
  if (!alive()) return;
  if (factorId) {
    document.body.classList.replace("in-desk", "in-keep");
    return renderKeepSecondStep(factorId, route);
  }
  await ensureData(session.user);
  if (!alive()) return;
  watch();
  checkSavedCards();
  if (!isStaff()) return notABroker() ? signOut() : redirect("#/keep");
  const { role } = getUser();
  if (!mayOpen(role, sub)) return redirect(deskHome(role));

  // Desk views load their own rows, so each checks `alive` again before mounting.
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

async function openSetPassword(alive) {
  const setup = await passwordSetup();
  // The server won't change a password until the second step is done.
  const factorId = setup.state === "ready" ? await secondStepNeeded(await getSession()) : null;
  if (!alive()) return;
  if (factorId) return renderKeepSecondStep(factorId, route);
  renderKeepSetPassword(setup);
}
