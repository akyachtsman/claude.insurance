// keep/views/changed-view.js — "Something changed" (#/keep/changed, and one page for each
// event): what happened, a few questions, and one button that updates the records and
// sends the request. What each event asks and changes is logic/life-events.js.
import { el, labelled, mount } from "../../dom.js";
import { icon } from "../../icons.js";
import { addAsset, addEnhancementRequest, addEntity, addRelationship, authEpoch, findAsset, getEntities, getRelationships, getUser, invalidate, loadRequests, notifyEnhancement, ownersKnown, recordsFailed, refreshData, saveAssetAttrs, updateAsset } from "../../supabase.js";
import { ASSET_GROUPS } from "../logic/asset-kinds.js";
import { isoDay } from "../logic/days.js";
import { LIFE_EVENTS, alreadySent, applies, lifeEvent, missingFor, optionsFor, planFor, questionsOf, readAnswers, resume } from "../logic/life-events.js";
import { backLink, noticePanel, page, redrawList, renderGuard, saved, setButtonBusy } from "./shell.js";
import { control, oneTab } from "./shop-view.js";

const BUSINESS_KINDS = ASSET_GROUPS.flatMap((g) => g.items).filter((i) => i.type === "business").map((i) => i.label);

// One step of the plan. `made` holds the ids that earlier steps created. `ids`: the form's own id
// for each kind of record it adds, never more than one of a kind, the same on every press.
const STEPS = {
  asset: async (w, made, epoch, ids) => {
    const res = await addAsset({ ...w, id: ids.asset, entityId: w.entityId || made.entity });
    if (res.ok) made.asset = res.id;
    return res;
  },
  entity: async (w, made, epoch, ids) => {
    const res = await addEntity({ ...w, id: ids.entity, epoch, over: true });
    if (res.ok) made.entity = res.id;
    return res;
  },
  owner: (w, made, epoch, ids) => addRelationship({ id: ids.owner, owner: made.uid, fromEntity: w.from, toEntity: w.to || made.entity, stake: w.stake }),
  update: (w) => { const { asset } = findAsset(w.assetId); return updateAsset(w.assetId, w.patch, { value: asset.value, meta: asset.meta }); },
  answers: (w) => saveAssetAttrs(w.assetId, (attrs) => ({ ...attrs, uw: { ...((attrs || {}).uw || {}), ...w.uw } })),
};

// What is on file now, read again, or null when what the event needs could not be read.
async function readRecords(event) {
  invalidate();
  const { ok } = await refreshData();
  return ok && getUser() && !recordsFailed() && (ownersKnown() || !event.links) ? { entities: getEntities(), relationships: getRelationships() } : null;
}

const CUT_OFF = "Not everything was saved. Check your connection and press the button again: what is saved already is not added twice.";
const NOT_SENT = "Your request may not have been sent. Check your connection and press the button again: nothing is sent twice.";
const UNREAD = "Your records could not be read. Check your connection and press the button again: nothing is added or sent twice.";

// Carries out the plan and sends its request. Returns what went wrong, or "". Nothing is
// kept for later: the next press, or the same answers on another day, is planned from what
// is on file by then, so what this one saved is left out (logic/life-events.js).
async function carryOut(plan, epoch, newest, ids) {
  const sameLogin = () => authEpoch() === epoch && newest(); // pressed again since: that press goes on from here
  const made = { uid: getUser().id };
  for (const step of plan.writes) {
    const res = await STEPS[step.do](step, made, epoch, ids);
    if (!sameLogin()) return "";
    if (!res.ok) return res.error ? `Not everything was saved. ${res.error}` : CUT_OFF;
  }
  const request = { ...plan.request, assetId: plan.request.assetId || made.asset || null, entityId: plan.request.entityId || made.entity || null };
  const { ok, requests } = await loadRequests();
  if (!sameLogin()) return "";
  if (!ok) return NOT_SENT;
  const there = alreadySent(requests, request);
  const res = there || await addEnhancementRequest({ ...request, epoch });
  if (!sameLogin()) return "";
  if (!there && !res.ok) return res.error ? `Your request was not sent. ${res.error}` : NOT_SENT;
  await notifyEnhancement(res.id, "requested"); // best effort; the request is saved, and one is emailed once
  return "";
}

export function renderKeepChanged(id, params) {
  renderGuard(); // ends a page still reading its records, which would otherwise be drawn over this form
  const event = lifeEvent(id);
  const from = getEntities().flatMap((e) => e.assets || []).find((a) => a.id === params.get("asset"));
  const about = from ? `?${new URLSearchParams({ asset: from.id })}` : "";
  const notice = (text) => mount(page("requests", [backLink("#/keep", "home"), el("h1", { class: "k-h1", text: "Something changed" }), el("div", { class: "k-empty", text })], { read: true }));
  if (recordsFailed() || (event && event.links && !ownersKnown())) return notice("Your records couldn't be loaded, so they can't be updated. Please reload the page.");
  if (event) return renderEvent(event, params, about);
  mount(page("requests", [
    from ? backLink(`#/keep/asset/${from.id}`, from.name) : backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: "Something changed" }),
    el("p", { class: "k-sub", text: "Pick what happened. A few questions update your records and tell your broker what to check." }),
    el("nav", { class: "k-choices", attrs: { "aria-label": "What happened" } }, LIFE_EVENTS.map((e) =>
      el("a", { class: "k-choice k-choice--link", attrs: { href: `#/keep/changed/${e.id}${about}` } }, [
        el("span", { class: "k-cic" }, [icon(e.icon, { size: 26 })]),
        el("span", { class: "k-choice__label" }, [el("span", { text: e.label }), el("small", { text: e.hint })]),
      ]))),
    el("p", { class: "k-choicenote" }, [
      el("span", { text: "Something else? " }),
      el("a", { attrs: { href: "#/keep/request" }, text: "Write to your broker" }),
    ]),
  ]));
}

// `again`: the form as it was when a press did not get to the end, { typed, problem, wrong,
// saves, records, tried, ids }. It is drawn anew because what is on file, which the questions
// follow, has changed.
function renderEvent(event, params, about, again = null) {
  const ctx = { entities: getEntities(), relationships: getRelationships(), businessKinds: BUSINESS_KINDS, ...(again && again.records),
    get today() { return isoDay(new Date()); } }; // the page may stay open past midnight
  const head = [
    backLink(`#/keep/changed${about}`, "something changed"),
    el("h1", { class: "k-h1", text: event.title }),
    el("p", { class: "k-sub", text: event.why }),
  ];
  const missing = missingFor(event, ctx);
  if (missing) {
    mount(page("requests", [...head, again ? el("p", { class: "k-sub", text: "Your records have changed, so your update was not finished." }) : null, noticePanel("gap", missing.text, "", [
      el("div", { class: "k-notice__act" }, [el("a", { class: "btn btn-primary", attrs: { href: missing.href }, text: missing.label })]),
    ])], { read: true }));
    return;
  }

  // Shared by one demo login, so a login change stops what this page was doing.
  const epoch = authEpoch();
  const questions = questionsOf(event, ctx);
  // Opened from an asset: the questions that can be about it start on it.
  const start = (q) => (again && q.key in again.typed ? again.typed[q.key] : q.key === "asset" && optionsFor(q).some(([k]) => k === params.get("asset")) ? params.get("asset") : q.start || "");

  const fields = questions.map((q) => {
    if (q.kind === "many") {
      const boxes = optionsFor(q).map(([k, text]) => {
        const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: k } });
        box.checked = start(q).includes(k);
        return { box, node: el("label", { class: "k-shop__check" }, [box, el("span", { text })]) };
      });
      const node = el("fieldset", { class: "k-shop__set k-chg__wide k-chg__jobs" }, [el("legend", { class: "label", text: q.label }), ...boxes.map((b) => b.node)]);
      return { q, node, input: boxes[0].box, after: node.lastChild, read: () => boxes.filter((b) => b.box.checked).map((b) => b.box.value) };
    }
    if (q.kind === "note") {
      const input = el("textarea", { class: "input", attrs: { id: "chg-note", rows: "3", maxlength: "1500" } });
      input.value = start(q);
      const node = labelled(q.label, input);
      node.classList.add("k-chg__wide");
      return { q, node, input, read: () => input.value };
    }
    const c = control(q, start(q), { page: "chg" });
    // A day typed half-way reads as blank; it is a mistake, not no answer.
    return { q, node: c.node, input: c.input, read: () => (c.input.validity.badInput ? "?" : c.input.value) };
  });
  const typed = () => Object.fromEntries(fields.map((f) => [f.q.key, f.read()]));

  const sent = el("section", { class: "k-chg__sent", attrs: { "aria-label": "What happens when you send this" } });
  const send = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: "Update and send to my broker" });
  const buttons = el("div", { class: "k-shop__acts" }, [send]);

  // Shows the questions that apply, and what sending will do once they are answered.
  function draw() {
    const raw = typed(), open = new Set(applies(questions, raw));
    for (const f of fields) f.node.hidden = !open.has(f.q);
    const { ok, values } = readAnswers(event, ctx, raw);
    if (!ok) { sent.replaceChildren(el("p", { text: "Answer the questions above to see what changes in your records and what your broker is asked." })); return; }
    const plan = planFor(event, ctx, values);
    sent.replaceChildren(
      el("h2", { text: "In your records" }),
      plan.changes.length ? el("ul", {}, plan.changes.map((t) => el("li", { text: t }))) : el("p", { text: "Nothing changes. Your broker is told." }),
      el("h2", { text: "Your broker gets" }),
      el("p", { text: plan.request.message }),
    );
  }

  const set = el("fieldset", { class: "k-chg__form" }, [
    el("div", { class: "k-shop__fields" }, fields.map((f) => f.node)),
  ]);

  const form = el("form", { class: "card k-shop", attrs: { novalidate: "novalidate" } }, [set, sent, buttons]);
  // "Is it the same?" is asked anew when the name typed now is somebody or something else's.
  const likes = () => (event.likes ? event.likes(ctx, typed()).map((x) => x.id).join() : "");
  let liked = likes();
  form.addEventListener("input", () => {
    const now = likes(), same = fields.find((f) => f.q.key === "same");
    if (now !== liked && same) same.input.value = "";
    liked = now;
    draw();
  });
  // The answers, or null once each wrong one says what is wrong with it.
  function answers() {
    for (const f of fields) window.House.message(f.input, "");
    const { ok, values, errors } = readAnswers(event, ctx, typed());
    if (ok) return values;
    const wrong = fields.filter((f) => errors[f.q.key]);
    for (const f of wrong) window.House.message(f.input, errors[f.q.key], { after: f.after || f.input });
    if (wrong.length) wrong[0].input.focus();
    return null;
  }

  // The records the last press planned its saves from, until they are read again: what came
  // on file since is what that press added.
  let tried = again ? again.tried : null;
  const ids = again ? again.ids : { asset: crypto.randomUUID(), entity: crypto.randomUUID(), owner: crypto.randomUUID() };
  let saves = Boolean(again && again.saves), presses = 0;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    window.House.message(send, "");
    if (!answers()) return;
    const press = ++presses, newest = () => press === presses;
    setButtonBusy(send, "Sending…");
    set.disabled = true;
    const at = location.hash;
    // One tab at a time, and from the records as they are then: another tab, or an earlier
    // press whose answer got lost, may have saved some of this.
    let wrong = false, raw = typed();
    const refresh = (now) => {
      Object.assign(ctx, now);
      if (tried) raw = resume(event, tried, ctx, raw);
      tried = null;
    };
    const problem = await oneTab("keep.changed", async () => {
      const now = authEpoch() === epoch && await readRecords(event);
      if (authEpoch() !== epoch || !newest()) return "";
      if (!now) return UNREAD;
      refresh(now);
      const { ok, values } = missingFor(event, ctx) ? { ok: false } : readAnswers(event, ctx, raw);
      wrong = !ok;
      if (!ok) return "Your records have changed. Look at the answers again.";
      const plan = planFor(event, ctx, values);
      saves = saves || plan.writes.length > 0;
      tried = { ...ctx };
      return carryOut(plan, epoch, newest, ids);
    }).catch((err) => { console.warn("Something changed stopped —", err && err.message); return CUT_OFF; });
    if (authEpoch() !== epoch || !newest()) return;
    // The person may have gone to another page meanwhile, and stays there.
    const here = () => send.isConnected && location.hash === at;
    if (!problem) {
      const text = saves ? "Your records are updated and your broker has your request." : "Sent to your broker.";
      if (here()) window.House.toast(text);
      saved(here, epoch, "#/keep/requests", text);
      return;
    }
    // Drawn from what is on file now or, when that cannot be read, from the last that was.
    const now = here() && await readRecords(event);
    if (authEpoch() !== epoch) return;
    if (!here()) {
      window.House.toast("Your update may not be complete. If it is not under My requests, fill in Something changed again: what is saved already is not added twice.", { error: true });
      redrawList(epoch);
      return;
    }
    if (now) refresh(now);
    const records = { entities: ctx.entities, relationships: ctx.relationships };
    renderEvent(event, params, about, { typed: raw, problem, wrong, saves, records, tried, ids });
  });

  draw();
  const view = page("requests", [...head, form,
    el("p", { class: "k-setnote", text: "Your cover does not change until your broker confirms it." }),
  ], { read: true });
  mount(view);
  window.House.init(view);
  if (!again) return;
  if (again.wrong) answers();
  else send.focus();
  window.House.message(send, again.problem, { after: buttons });
}
