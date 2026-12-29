// keep/views/changed-view.js — "Something changed" (#/keep/changed, and one page for each
// event): what happened, a few questions, and one button that updates the records and
// sends the request. What each event asks and changes is logic/life-events.js.
import { el, labelled, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { addAsset, addEnhancementRequest, addEntity, addRelationship, authEpoch, ensureData, getEntities, getUser, loadRequests, notifyEnhancement, onAuthChange, recordsFailed, saveAssetAttrs, updateAsset } from "../../supabase.js";
import { isoDay } from "../logic/days.js";
import { LIFE_EVENTS, alreadySent, applies, lifeEvent, missingFor, optionsFor, planFor, questionsOf, readAnswers, settle } from "../logic/life-events.js";
import { ASSET_GROUPS } from "./assets.js";
import { backLink, noticePanel, page } from "./shell.js";
import { control, oneTab } from "./shop-view.js";

const BUSINESS_KINDS = ASSET_GROUPS.flatMap((g) => g.items).filter((i) => i.type === "business").map((i) => i.label);

const STEPS = {
  asset: (w) => addAsset(w),
  entity: (w, uid, epoch) => addEntity({ ...w, epoch }),
  owner: (w, uid) => addRelationship({ id: w.id, owner: uid, fromEntity: w.from, toEntity: w.to, stake: w.stake }),
  update: (w) => updateAsset(w.assetId, w.patch),
  answers: (w) => saveAssetAttrs(w.assetId, (attrs) => ({ ...attrs, uw: { ...((attrs || {}).uw || {}), ...w.uw } })),
};

// The update being sent: { id, uid, saves, plan }, kept in this browser from the press of
// the button until its request is in. Whether a save landed can't always be known (a reload,
// a lost answer), so every step can be done twice with the same result: see `carryOut`.
// Other tabs share it: what is stored is the truth, and a run or a drop reads it inside
// `alone` before doing anything.
const KEPT_KEY = "keep.changed";
const kept = {
  get(uid = getUser()?.id) {
    let work = this.held;
    try { work = JSON.parse(localStorage.getItem(KEPT_KEY)) || work; } catch { /* private mode */ }
    return work && work.uid === uid ? work : null;
  },
  // Not once its person has signed out or someone else has signed in.
  set(work) {
    if (signedIn !== undefined && signedIn !== work.uid) return;
    // `held` only where nothing can be stored: another tab may finish what is stored.
    try { localStorage.setItem(KEPT_KEY, JSON.stringify(work)); } catch { this.held = work; }
  },
  clear() { this.held = null; try { localStorage.removeItem(KEPT_KEY); } catch { /* private mode */ } },
};
const alone = (fn) => oneTab("keep.changed", fn);
// Who a login change left signed in: undefined until there is one, null for nobody.
let signedIn;
onAuthChange((key) => {
  signedIn = key ? key.split(":")[0] : null;
  if (!key) kept.clear();
});

// The person whose update is being saved right now, or null.
let saving = null;

// Does what is left of the plan. Returns what went wrong, or "". A new record has its id
// from the start, so adding it again changes nothing; an edit writes the same values; and
// the request is sent only when the same one is not with the broker already. A record
// deleted meanwhile (`gone`) needs no edit, and the request goes without naming it.
async function carryOut(work, epoch) {
  const { uid, plan } = work;
  const sameLogin = () => authEpoch() === epoch;
  kept.set(work);
  while (plan.writes.length) {
    const step = plan.writes[0];
    const res = await STEPS[step.do](step, uid, epoch);
    if (res.ok || res.gone) {
      plan.writes.shift();
      kept.set(work);
    } else if (sameLogin()) return "Not everything was saved. Check your connection and press the button to finish.";
    if (!sameLogin()) return "";
  }
  for (;;) {
    const { ok, requests } = await loadRequests();
    if (!sameLogin()) return "";
    const there = alreadySent(requests, plan.request);
    const res = there ? { ok: true, id: there.id } : ok ? await addEnhancementRequest({ ...plan.request, epoch }) : { ok: false };
    if (res.ok) kept.clear();
    if (!sameLogin()) return "";
    if (res.ok) {
      await notifyEnhancement(res.id, "requested"); // best effort; the request is saved, and one is emailed once
      return "";
    }
    if (!res.gone || !(plan.request.policyId || plan.request.assetId || plan.request.entityId)) {
      return "Your request was not sent. Check your connection and press the button to send it.";
    }
    Object.assign(plan.request, { policyId: null, assetId: null, entityId: null });
    kept.set(work);
  }
}

// Sends the update, from the form or from the page that finishes one. Whatever goes wrong
// leads to that page, the one place to try again.
async function press(work, epoch, send, { fresh = false } = {}) {
  window.House.busy(send, "Sending…");
  let problem = "", stored = null, overtaken = false;
  saving = work.uid;
  try {
    await alone(async () => {
      if (authEpoch() !== epoch) return;
      stored = kept.get(work.uid);
      overtaken = fresh ? Boolean(stored) : stored?.id !== work.id;
      if (!overtaken) problem = await carryOut(fresh ? work : stored, epoch);
    });
  } finally { saving = null; }
  const reopen = () => { if (location.hash.startsWith("#/keep/changed")) go(location.hash); };
  // A login change stops the run: the page drawn for the new login says what is left.
  if (authEpoch() !== epoch) return reopen();
  // Each save dropped the records from memory.
  await ensureData().catch(() => null);
  if (authEpoch() !== epoch) return;
  // The person may have gone to another page meanwhile, and stays there.
  const here = send.isConnected;
  // Another tab left an update unfinished after this form was opened, or ended this one.
  if (overtaken && fresh && here) return renderUnfinished(stored, "Finish or drop this earlier update first. What you just entered was not sent.");
  if (overtaken) { window.House.toast(fresh ? "Not sent: an earlier update has to be finished first. Open Something changed." : "This update was already sent or dropped in another tab.", { error: true }); return reopen(); }
  if (problem && here) return renderUnfinished(kept.get() || work, problem);
  if (problem) window.House.toast("Your update was cut off. Open Something changed to finish it.", { error: true });
  else window.House.toast(work.saves ? "Your records are updated and your broker has your request." : "Sent to your broker.");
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

// An update that was started and did not get to its end. `problem`: why, when it just happened.
function renderUnfinished(work, problem) {
  const epoch = authEpoch();
  const send = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Finish and send to my broker" });
  const drop = el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Don't send it" });
  const buttons = el("div", { class: "k-shop__acts" }, [send, drop]);
  send.addEventListener("click", () => {
    if (send.disabled) return;
    window.House.message(send, "");
    drop.disabled = true;
    press(work, epoch, send);
  });
  drop.addEventListener("click", async () => {
    if (drop.disabled) return;
    window.House.message(send, "");
    const done = window.House.busy(drop, "Checking…");
    send.disabled = true;
    const said = await alone(async () => {
      const now = kept.get(work.uid);
      if (now?.id !== work.id) return "This update was already sent or dropped in another tab.";
      // The request is the last step: once it was tried, it may have arrived unheard.
      if (!now.plan.writes.length) {
        const { ok, requests } = await loadRequests();
        if (!ok || authEpoch() !== epoch) return "";
        const there = alreadySent(requests, now.plan.request);
        if (there) {
          kept.clear();
          await notifyEnhancement(there.id, "requested");
          return "Your broker already has this request. It is under My requests.";
        }
      }
      kept.clear();
      return "Not sent. Anything already saved is still in your records.";
    });
    if (authEpoch() !== epoch) return;
    if (said) window.House.toast(said);
    if (!send.isConnected) return;
    if (said) return go(location.hash);
    done();
    send.disabled = false;
    window.House.message(send, "We could not check whether your broker already has it. Check your connection and try again.", { after: buttons });
  });
  const view = page("requests", [
    backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: "Finish your last update" }),
    el("p", { class: "k-sub", text: `“${work.plan.request.subject}” did not get to the end. Some of it may be saved already; finishing does only what is left.` }),
    el("div", { class: "card k-shop" }, [el("section", { class: "k-chg__sent", attrs: { "aria-label": "What this update does" } }, effects(work.plan)), buttons]),
  ], { read: true });
  mount(view);
  window.House.init(view);
  if (problem) window.House.message(send, problem, { after: buttons });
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
    const { ok, values, errors, taken } = readAnswers(event, ctx, raw);
    if (!ok) { sent.replaceChildren(el("p", { text: taken ? Object.values(errors)[0] : "Answer the questions above to see what changes in your records and what your broker is asked." })); return; }
    sent.replaceChildren(...effects(planFor(event, ctx, values)));
  }

  const set = el("fieldset", { class: "k-chg__form" }, [
    el("div", { class: "k-shop__fields" }, fields.map((f) => f.node)),
  ]);

  const form = el("form", { class: "card k-shop", attrs: { novalidate: "novalidate" } }, [set, sent, buttons]);
  form.addEventListener("input", draw);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (send.disabled) return;
    for (const f of fields) window.House.message(f.input, "");
    const { ok, values, errors } = readAnswers(event, ctx, typed());
    if (!ok) {
      const wrong = fields.filter((f) => errors[f.q.key]);
      for (const f of wrong) window.House.message(f.input, errors[f.q.key], { after: f.after || f.input });
      wrong[0].input.focus();
      return;
    }
    set.disabled = true;
    const ids = { entity: crypto.randomUUID(), asset: crypto.randomUUID(), owner: crypto.randomUUID() };
    const plan = settle(planFor(event, ctx, values), ids);
    press({ id: crypto.randomUUID(), uid: getUser().id, saves: plan.writes.length > 0, plan }, epoch, send, { fresh: true });
  });

  draw();
  const view = page("requests", [...head, form,
    el("p", { class: "k-setnote", text: "Your cover does not change until your broker confirms it." }),
  ], { read: true });
  mount(view);
  window.House.init(view);
}
