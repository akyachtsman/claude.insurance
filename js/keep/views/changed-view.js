// keep/views/changed-view.js — "Something changed" (#/keep/changed, and one page for each
// event): what happened, a few questions, and one button that updates the records and
// sends the request. What each event asks and changes is logic/life-events.js.
import { el, labelled, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { addAsset, addEnhancementRequest, addEntity, addRelationship, authEpoch, ensureData, getEntities, getUser, notifyEnhancement, onAuthChange, recordsFailed, saveAssetAttrs, updateAsset } from "../../supabase.js";
import { isoDay } from "../logic/days.js";
import { LIFE_EVENTS, applies, lifeEvent, missingFor, optionsFor, planFor, questionsOf, readAnswers } from "../logic/life-events.js";
import { ASSET_GROUPS } from "./assets.js";
import { backLink, noticePanel, page } from "./shell.js";
import { control } from "./shop-view.js";

const BUSINESS_KINDS = ASSET_GROUPS.flatMap((g) => g.items).filter((i) => i.type === "business").map((i) => i.label);

// One step of the plan. `made` holds the ids that earlier steps created.
const STEPS = {
  asset: async (w, made) => {
    const res = await addAsset({ ...w, entityId: w.entityId || made.entity });
    if (res.ok) made.asset = res.id;
    return res;
  },
  entity: async (w, made) => {
    const res = await addEntity(w);
    if (res.ok) Object.assign(made, { entity: res.id, owner: res.owner });
    return res;
  },
  owner: (w, made) => addRelationship({ owner: made.owner, fromEntity: w.from, toEntity: made.entity, stake: w.stake }),
  update: (w) => updateAsset(w.assetId, w.patch),
  answers: (w) => saveAssetAttrs(w.assetId, (attrs) => ({ ...attrs, uw: { ...((attrs || {}).uw || {}), ...w.uw } })),
};

// An update that was cut off after its first save, kept for this tab until it is finished:
// { uid, plan, made }. Without it, leaving the page would lose which steps are done.
const KEPT_KEY = "keep.changed";
const kept = {
  get() {
    let work = this.held || null;
    try { work = JSON.parse(sessionStorage.getItem(KEPT_KEY)) || work; } catch { /* private mode: only a reload is affected */ }
    return work && work.uid === getUser()?.id ? work : null;
  },
  // Not once its person has signed out or someone else has signed in.
  set(work) {
    if (signedIn !== undefined && signedIn !== work.uid) return;
    this.held = work;
    try { sessionStorage.setItem(KEPT_KEY, JSON.stringify(work)); } catch { /* private mode */ }
  },
  clear() { this.held = null; try { sessionStorage.removeItem(KEPT_KEY); } catch { /* private mode */ } },
};
// Who a login change left signed in: undefined until there is one, null for nobody.
let signedIn;
onAuthChange((key) => {
  signedIn = key ? key.split(":")[0] : null;
  if (!key) kept.clear();
});

// The person whose update is being saved right now, or null.
let saving = null;

// Does what is left of the plan. Returns what went wrong, or "".
async function carryOut(work, epoch) {
  const { plan, made } = work;
  const sameLogin = () => authEpoch() === epoch;
  while (plan.writes.length) {
    const step = plan.writes[0];
    const res = await STEPS[step.do](step, made);
    // Recorded before the login is looked at: a save that landed must never be repeated.
    if (res.ok) {
      plan.writes.shift();
      plan.begun = true;
      kept.set(work);
    }
    if (!sameLogin()) return "";
    if (!res.ok) return plan.begun ? "Not everything was saved. Check your connection and press the button again to finish." : "Nothing was saved. Check your connection and try again.";
  }
  const res = await addEnhancementRequest({ ...plan.request, assetId: plan.request.assetId || made.asset, entityId: plan.request.entityId || made.entity, epoch });
  if (res.ok) kept.clear();
  if (!sameLogin()) return "";
  if (!res.ok) return plan.begun ? "Your records are updated, but the request was not sent. Press the button again to send it." : "The request was not sent. Check your connection and try again.";
  await notifyEnhancement(res.id, "requested"); // best effort; the request is saved
  return "";
}

// The press of the button, on the form and on the page that finishes a cut-off update.
// `unlock` runs when it can be pressed again.
async function press(work, epoch, send, buttons, unlock) {
  const done = window.House.busy(send, "Sending…");
  let problem;
  saving = work.uid;
  try { problem = await carryOut(work, epoch); } finally { saving = null; }
  const reopen = () => { if (location.hash.startsWith("#/keep/changed")) go(location.hash); };
  // A login change stops the run: the page drawn for the new login says what is left.
  if (authEpoch() !== epoch) return reopen();
  // Each save dropped the records from memory; the menus on the page still read them.
  await ensureData().catch(() => null);
  if (authEpoch() !== epoch) return;
  const { begun } = work.plan, here = send.isConnected;
  if (problem && here) {
    done();
    unlock();
    window.House.message(send, problem, { after: buttons });
    return;
  }
  if (problem) window.House.toast(begun ? "Your update was cut off. Open Something changed to finish it." : "Nothing was saved or sent. Open Something changed to start again.", { error: true });
  else window.House.toast(begun ? "Your records are updated and your broker has your request." : "Sent to your broker.");
  // The person may have gone to another page meanwhile, and stays there.
  if (here) go("#/keep/requests");
  else reopen();
}

// What sending does, in the two places it is shown.
const effects = (plan) => [
  el("h2", { text: "In your records" }),
  plan.changes.length ? el("ul", {}, plan.changes.map((t) => el("li", { text: t }))) : el("p", { text: "Nothing changes. Your broker is told." }),
  el("h2", { text: "Your broker gets" }),
  el("p", { text: plan.request.message }),
];

export function renderKeepChanged(id, params) {
  const event = lifeEvent(id);
  const from = getEntities().flatMap((e) => e.assets || []).find((a) => a.id === params.get("asset"));
  const about = from ? `?${new URLSearchParams({ asset: from.id })}` : "";
  const notice = (text) => mount(page("requests", [backLink("#/keep", "home"), el("h1", { class: "k-h1", text: "Something changed" }), el("div", { class: "k-empty", text })], { read: true }));
  if (recordsFailed()) return notice("Your records couldn't be loaded, so they can't be updated. Please reload the page.");
  if (saving && saving === getUser()?.id) return notice("Your last update is still being sent. This page opens when it is done.");
  if (kept.get()) return renderUnfinished(kept.get());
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

// An update whose first steps are saved and the rest are not.
function renderUnfinished(work) {
  const epoch = authEpoch();
  const send = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Finish and send to my broker" });
  const drop = el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Don't send it" });
  const buttons = el("div", { class: "k-shop__acts" }, [send, drop]);
  send.addEventListener("click", () => {
    if (send.disabled) return;
    window.House.message(send, "");
    drop.disabled = true;
    press(work, epoch, send, buttons, () => { drop.disabled = false; });
  });
  drop.addEventListener("click", () => {
    kept.clear();
    window.House.toast("Not sent. What was already saved is still in your records.");
    go(location.hash);
  });
  const view = page("requests", [
    backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: "Finish your last update" }),
    el("p", { class: "k-sub", text: `“${work.plan.request.subject}” was cut off part-way. Some of it is already saved. Finishing does only what is left.` }),
    el("div", { class: "card k-shop" }, [el("section", { class: "k-chg__sent", attrs: { "aria-label": "What this update does" } }, effects(work.plan)), buttons]),
  ], { read: true });
  mount(view);
  window.House.init(view);
}

function renderEvent(event, params, about) {
  const ctx = { entities: getEntities(), today: isoDay(new Date()), businessKinds: BUSINESS_KINDS };
  const head = [
    backLink(`#/keep/changed${about}`, "something changed"),
    el("h1", { class: "k-h1", text: event.title }),
    el("p", { class: "k-sub", text: event.why }),
  ];
  const missing = missingFor(event, ctx);
  if (missing) {
    mount(page("requests", [...head, noticePanel("gap", missing.text, "", [
      el("div", { class: "k-notice__act" }, [el("a", { class: "btn btn-primary", attrs: { href: missing.href }, text: missing.label })]),
    ])], { read: true }));
    return;
  }

  // Shared by one demo login, so a login change stops what this page was doing.
  const epoch = authEpoch();
  const questions = questionsOf(event, ctx);
  // Opened from an asset: the questions that can be about it start on it.
  const start = (q) => (q.key === "asset" && optionsFor(q).some(([k]) => k === params.get("asset")) ? params.get("asset") : q.start || "");

  const fields = questions.map((q) => {
    if (q.kind === "many") {
      const boxes = optionsFor(q).map(([k, text]) => {
        const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: k } });
        return { box, node: el("label", { class: "k-shop__check" }, [box, el("span", { text })]) };
      });
      const node = el("fieldset", { class: "k-shop__set k-chg__wide k-chg__jobs" }, [el("legend", { class: "label", text: q.label }), ...boxes.map((b) => b.node)]);
      return { q, node, input: boxes[0].box, after: node.lastChild, read: () => boxes.filter((b) => b.box.checked).map((b) => b.box.value) };
    }
    if (q.kind === "note") {
      const input = el("textarea", { class: "input", attrs: { id: "chg-note", rows: "3", maxlength: "1500" } });
      const node = labelled(q.label, input);
      node.classList.add("k-chg__wide");
      return { q, node, input, read: () => input.value };
    }
    const c = control(q, start(q), "chg");
    return { q, node: c.node, input: c.input, read: () => c.input.value };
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
    sent.replaceChildren(...effects(planFor(event, ctx, values)));
  }

  // Set by the first press that passes: from then on the answers are fixed, and pressing
  // again carries on from the step that failed, so nothing is added twice.
  let work = null;
  const set = el("fieldset", { class: "k-chg__form" }, [
    el("div", { class: "k-shop__fields" }, fields.map((f) => f.node)),
  ]);

  const form = el("form", { class: "card k-shop", attrs: { novalidate: "novalidate" } }, [set, sent, buttons]);
  form.addEventListener("input", draw);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    for (const f of fields) window.House.message(f.input, "");
    window.House.message(send, "");
    if (!work || !work.plan.begun) {
      const { ok, values, errors } = readAnswers(event, ctx, typed());
      if (!ok) {
        const wrong = fields.filter((f) => errors[f.q.key]);
        for (const f of wrong) window.House.message(f.input, errors[f.q.key], { after: f.after || f.input });
        wrong[0].input.focus();
        return;
      }
      work = { uid: getUser().id, plan: planFor(event, ctx, values), made: {} };
    }
    set.disabled = true;
    await press(work, epoch, send, buttons, () => { set.disabled = Boolean(work.plan.begun); });
  });

  draw();
  const view = page("requests", [...head, form,
    el("p", { class: "k-setnote", text: "Your cover does not change until your broker confirms it." }),
  ], { read: true });
  mount(view);
  window.House.init(view);
}
