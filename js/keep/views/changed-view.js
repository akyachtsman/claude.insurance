// keep/views/changed-view.js — "Something changed" (#/keep/changed, and one page for each
// event): what happened, a few questions, and one button that updates the records and
// sends the request. What each event asks and changes is logic/life-events.js.
import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { addAsset, addEnhancementRequest, addEntity, addRelationship, authEpoch, ensureData, getEntities, notifyEnhancement, saveAssetAttrs, updateAsset } from "../../supabase.js";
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

export function renderKeepChanged(id, params) {
  const event = lifeEvent(id);
  if (event) return renderEvent(event, params);
  const about = params.get("asset") ? `?${new URLSearchParams({ asset: params.get("asset") })}` : "";
  mount(page("requests", [
    backLink("#/keep", "home"),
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

function renderEvent(event, params) {
  const ctx = { entities: getEntities(), today: isoDay(new Date()), businessKinds: BUSINESS_KINDS };
  const head = [
    backLink("#/keep/changed", "something changed"),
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
  const sameLogin = () => authEpoch() === epoch;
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
      return { q, node: el("div", { class: "field k-chg__wide" }, [el("label", { class: "label", attrs: { for: "chg-note" }, text: q.label }), input]), input, read: () => input.value };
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
    const plan = planFor(event, ctx, values);
    sent.replaceChildren(
      el("h2", { text: "In your records" }),
      plan.changes.length ? el("ul", {}, plan.changes.map((t) => el("li", { text: t }))) : el("p", { text: "Nothing changes. Your broker is told." }),
      el("h2", { text: "Your broker gets" }),
      el("p", { text: plan.request.message }),
    );
  }

  // Set by the first press that passes: from then on the answers are fixed, and pressing
  // again carries on from the step that failed, so nothing is added twice.
  let plan = null;
  const made = {};
  const set = el("fieldset", { class: "k-chg__form" }, [
    el("div", { class: "k-shop__fields" }, fields.map((f) => f.node)),
  ]);

  async function carryOut() {
    while (plan.writes.length) {
      const step = plan.writes[0];
      const res = await STEPS[step.do](step, made);
      if (!sameLogin()) return "";
      if (!res.ok) return "Not everything was saved. Check your connection and press the button again to finish.";
      plan.writes.shift();
      plan.begun = true;
    }
    const res = await addEnhancementRequest({ ...plan.request, assetId: plan.request.assetId || made.asset, entityId: plan.request.entityId || made.entity, epoch });
    if (!sameLogin()) return "";
    if (!res.ok) return plan.begun ? "Your records are updated, but the request was not sent. Press the button again to send it." : "The request was not sent. Check your connection and try again.";
    await notifyEnhancement(res.id, "requested"); // best effort; the request is saved
    return "";
  }

  const form = el("form", { class: "card k-shop", attrs: { novalidate: "novalidate" } }, [set, sent, buttons]);
  form.addEventListener("input", draw);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    for (const f of fields) window.House.message(f.input, "");
    window.House.message(send, "");
    if (!plan || !plan.begun) {
      const { ok, values, errors } = readAnswers(event, ctx, typed());
      if (!ok) {
        const wrong = fields.filter((f) => errors[f.q.key]);
        for (const f of wrong) window.House.message(f.input, errors[f.q.key], { after: f.after || f.input });
        wrong[0].input.focus();
        return;
      }
      plan = planFor(event, ctx, values);
    }
    const done = window.House.busy(send, "Sending…");
    set.disabled = true;
    const problem = await carryOut();
    if (!sameLogin()) return;
    // Each save dropped the records from memory; the menus above still read them.
    await ensureData().catch(() => null);
    if (!sameLogin()) return;
    if (problem) {
      done();
      set.disabled = Boolean(plan.begun);
      window.House.message(send, problem, { after: buttons });
      return;
    }
    window.House.toast(plan.begun ? "Your records are updated and your broker has your request." : "Sent to your broker.");
    go("#/keep/requests");
  });

  draw();
  const view = page("requests", [...head, form,
    el("p", { class: "k-setnote", text: "Your cover does not change until your broker confirms it." }),
  ], { read: true });
  mount(view);
  window.House.init(view);
}
