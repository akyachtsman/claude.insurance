// keep/views/shop-view.js — "Shop this asset" (#/keep/shop/:id): the client fills
// in what underwriters will ask and sends the broker to find the right insurer.
// The answers are saved on the asset (logic/underwriting.js), so the broker's
// asset page and market finder start from them.
import { el, labelled, mount } from "../../dom.js";
import { go, redirect } from "../../main.js";
import { addEnhancementRequest, authEpoch, findAsset, loadRequests, notifyEnhancement, saveAssetAttrs } from "../../supabase.js";
import { CONTEXT_MAX } from "../logic/requests.js";
import { TRAIT_ASKS, US_STATES, answersOf, attrsWith, fieldsFor, mergeForm, openShopRequest, shopRequest, traitsFor } from "../logic/underwriting.js";
import { placeOf } from "../logic/place.js";
import { timeLimit } from "../../wait.js";
import { backLink, cic, page, renderGuard, setButtonBusy, tellIfLeft } from "./shell.js";

// One tab of this browser at a time runs `fn`, so two tabs sent together cannot
// both find no open request and both send one. Its turn ends at the time limit, or the same
// press again would wait for good behind one that gets no answer: `fn` then checks, after
// anything it waited for, that it is still the newest.
export const oneTab = (name, fn) => (!navigator.locks ? fn() : new Promise((resolve, reject) => {
  navigator.locks.request(name, () => {
    const act = fn();
    act.then(resolve, reject);
    return Promise.race([act.catch(() => {}), new Promise((over) => { const stop = timeLimit(over); act.then(stop, stop); })]);
  }).catch(reject);
}));

const PLACEHOLDER = { year: "1998", number: "1,200", money: "25,000", share: "100" };

// One labelled question. `page` keeps the ids of two forms apart, `hint` is a line under
// the field; an option is a value, or [value, words]. Shared with "Something changed" (changed-view.js).
export function control(f, value, { page = "shop", hint } = {}) {
  const id = `${page}-${f.key}`;
  const options = f.kind === "state" ? US_STATES : f.kind === "choice" ? f.options.map((o) => (Array.isArray(o) ? o : [o, o])) : null;
  const typed = f.kind === "date" ? { type: "date" } : f.kind === "text" ? { type: "text", maxlength: "120" } : { type: "text", inputmode: f.kind === "money" || f.kind === "share" ? "decimal" : "numeric" };
  const input = options
    ? el("select", { class: "input", attrs: { id } }, [["", f.blank || (f.required ? "Choose one" : "Not sure")], ...options].map(([v, t]) => el("option", { attrs: { value: v }, text: t })))
    : el("input", { class: "input", attrs: { id, ...typed, placeholder: f.placeholder || PLACEHOLDER[f.kind] || "", autocomplete: "off" } });
  input.value = value;
  if (hint) input.setAttribute("aria-describedby", `${id}-hint`);
  return { key: f.key, input, node: labelled(f.label, input, hint ? el("span", { class: "k-place__note", attrs: { id: `${id}-hint` }, text: hint }) : null) };
}

export async function renderKeepShop(id) {
  const found = findAsset(id);
  if (!found) return redirect("#/keep/assets");
  const { asset, entity } = found;
  const current = renderGuard();
  // A login change redraws the page; what this one was doing then stops, so the
  // next person gets neither its request nor its messages.
  const epoch = authEpoch();
  const sameLogin = () => authEpoch() === epoch;
  const { ok: checked, requests } = await loadRequests();
  if (!current()) return;
  const asked = openShopRequest(asset, requests);

  // What the form held at the last save; a field that differs from it was edited.
  let before = answersOf(asset);
  const { values, traits } = before;
  // The map's answer, until the client says otherwise.
  const place = placeOf(asset), mapped = place && place.flood && { high: "Yes", low: "No" }[place.flood.risk] === values.floodZone;
  const controls = fieldsFor(asset.type).map((f) => control(f, values[f.key], { hint: f.key === "floodZone" && mapped ? "From FEMA's flood map" : "" }));
  const boxes = traitsFor(asset.type).map((k) => {
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: k } });
    box.checked = traits.includes(k);
    return { box, node: el("label", { class: "k-shop__check" }, [box, el("span", { text: TRAIT_ASKS[k] })]) };
  });
  const note = el("textarea", { class: "input", attrs: { id: "shop-note", rows: "4", maxlength: "3000", placeholder: "When you need cover from, or what matters most to you" } });

  const save = el("button", { class: asked || !checked ? "btn btn-primary" : "btn", attrs: { type: "button" }, text: asked || !checked ? "Save changes" : "Save without sending" });
  // Not offered when the requests could not be read: one may already be open.
  const send = asked || !checked ? null : el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: "Send to my broker" });
  const buttons = el("div", { class: "k-shop__acts" }, [send, save]);

  // Saves the answers and returns the asset as saved; null when something needs
  // fixing or the save failed.
  async function keep() {
    for (const c of controls) window.House.message(c.input, "");
    window.House.message(save, "");
    const answers = { values: Object.fromEntries(controls.map((c) => [c.key, c.input.value])), traits: boxes.filter((b) => b.box.checked).map((b) => b.box.value) };
    const next = attrsWith(asset, answers);
    if (!next.ok) {
      const wrong = controls.filter((c) => next.errors[c.key]);
      for (const c of wrong) window.House.message(c.input, next.errors[c.key], { after: c.input });
      wrong[0].input.focus();
      return null;
    }
    const saved = await saveAssetAttrs(id, (attrs) => {
      const now = { ...asset, attrs };
      return attrsWith(now, mergeForm(now, before, answers)).attrs;
    });
    if (saved.ok) { before = answers; return { ...asset, attrs: saved.attrs }; }
    window.House.message(save, "That was not saved. Check your connection and try again.", { after: buttons });
    tellIfLeft(current, epoch, `Your details for ${asset.name} were not saved. Please try again.`);
    return null;
  }

  save.addEventListener("click", async () => {
    const done = setButtonBusy(save, "Saving…");
    const saved = await done.last(keep());
    if (!sameLogin()) return;
    if (saved) window.House.toast("Details saved.");
    if (saved && current()) go(`#/keep/asset/${id}`); else done();
  });

  const form = el("form", { class: "card k-shop", attrs: { novalidate: "novalidate" } }, [
    el("div", { class: "k-shop__fields" }, controls.map((c) => c.node)),
    boxes.length ? el("fieldset", { class: "k-shop__set" }, [el("legend", { class: "label", text: "Tick what applies" }), ...boxes.map((b) => b.node)]) : null,
    send ? labelled("Anything else your broker should know", note) : null,
    buttons,
  ]);
  let newest = 0, sent = false; // `sent`: this page sent it, and may have had no answer
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!send) { save.click(); return; }
    const press = ++newest;
    const done = setButtonBusy(send, "Sending…");
    const saved = await done.last(keep());
    if (!sameLogin()) return;
    if (!saved) { done(); return; }
    // Asked again: another tab may have sent it since this page opened.
    const res = await oneTab(`shop-${id}`, async () => {
      const now = await loadRequests();
      if (!now.ok || !sameLogin() || press !== newest) return { ok: false };
      const open = openShopRequest(asset, now.requests), request = shopRequest(saved, note.value);
      if (open) return sent ? { ok: true, id: open.id, older: open.message !== request.message } : { ok: false, already: true };
      sent = true;
      return addEnhancementRequest({ ...request, assetId: id, entityId: entity ? entity.id : null, context: asset.name.slice(0, CONTEXT_MAX), epoch });
    });
    if (!sameLogin() || press !== newest) return;
    if (res.already) { window.House.toast("Your broker already has this request."); if (current()) go("#/keep/requests"); return; }
    if (!res.ok) {
      done();
      window.House.message(send, `Your details are saved, but the request was not sent. ${res.error || "Try again."}`, { after: buttons });
      tellIfLeft(current, epoch, `Your request about ${asset.name} was not sent. ${res.error || "Please try again."}`);
      return;
    }
    await notifyEnhancement(res.id, "requested"); // best effort; the request is saved
    if (!sameLogin()) return;
    window.House.toast(res.older ? "An earlier try was sent, without your last changes. Add them as a message on it." : "Sent to your broker.");
    if (current()) go("#/keep/requests");
  });

  const view = page("list", [
    backLink(`#/keep/asset/${id}`, asset.name),
    el("div", { class: "k-shop__head" }, [cic(asset), el("div", {}, [
      el("h1", { class: "k-h1", text: "Shop this asset" }),
      el("p", { class: "k-sub", text: `${asset.name}. Answer what you can; your broker uses it to find the right insurer.` }),
    ])]),
    asked ? el("p", { class: "banner k-shop__asked" }, [
      el("span", { text: "Your broker is already working on this. If you change an answer here, let them know. " }),
      el("a", { attrs: { href: "#/keep/requests" }, text: "See its status" }),
    ]) : checked ? null : el("p", { class: "banner k-shop__asked", text: "We could not check whether you have already sent this, so sending is off. Reload the page to try again. You can still save your answers." }),
    form,
  ], { read: true });
  mount(view);
  window.House.init(view);
}
