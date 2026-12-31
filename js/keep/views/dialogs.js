// keep/views/dialogs.js — edit and delete for the client's own entities and
// assets. Every dialog is the house one (window.House, styles/components.js):
// it owns focus, Esc, × and the unsaved-typing rule.

import { el } from "../../dom.js";
import { go } from "../../main.js";
import { CHANGED_SINCE, rereadData, getEntities, getOwners, loadOwners, saveAssetAttrs, updateAsset, updateEntity, deleteAsset, deleteEntity, viewing } from "../../supabase.js";
import { withCoOwner } from "../logic/co-owner.js";
import { coOwnerField } from "./co-owner.js";
import { setButtonBusy } from "./shell.js";
import { ENTITY_TYPE_GROUPS, kindForType } from "../logic/entity-types.js";
import { NAME_MAX, assetPatch, entityPatch, assetDeletion, entityDeletion } from "../logic/record-edit.js";

let uid = 0;

// One labelled control in a dialog.
export function dialogField(label, control, { required = false } = {}) {
  control.id = control.id || `dlg-${++uid}`;
  control.classList.add("input");
  return el("div", { class: "field" }, [
    el("label", { class: "label", attrs: { for: control.id } }, [
      el("span", { text: label }), required ? el("span", { class: "req", text: " *", attrs: { "aria-hidden": "true" } }) : null,
    ]),
    control,
  ]);
}

// A dialog around a form. `save` does the work and resolves to "" when it is
// done, or to what went wrong, which stays on screen with the typing kept; true when
// `body` says itself what is wrong. `seconds` → how long this save may take (js/wait.js).
// Past that the dialog can be cancelled: it still resolves to true, and the page is drawn
// again, when the save turns out to have gone through and the person is still there.
export function formDialog({ title, intro, body, submit, busy = "Saving…", seconds, save, opener }) {
  const error = el("p", { class: "k-error", attrs: { role: "alert" } });
  const act = el("button", { class: "btn btn-primary", text: submit, attrs: { type: "submit" } });
  const close = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Close", title: "Close", "data-dialog-close": "" } }, [window.House.icon("x")]);
  const form = el("form", { class: "k-dlgform", attrs: { novalidate: "novalidate" } }, [
    el("div", { class: "dialog-body" }, [
      el("div", { class: "k-dlgfields" }, [intro ? el("p", { text: intro }) : null, ...body, error]),
    ]),
    el("div", { class: "dialog-footer" }, [
      el("button", { class: "btn btn-secondary", text: "Cancel", attrs: { type: "button", "data-dialog-close": "" } }), act,
    ]),
  ]);
  const box = el("dialog", { class: "dialog" }, [
    el("div", { class: "dialog-header" }, [el("h2", { class: "dialog-title", text: title }), close]),
    form,
  ]);
  let newest = 0, waiting = 0, late = false, kept = false; // `kept`: something was saved
  const after = {}; // how a save the person stopped waiting for turned out
  after.all = new Promise((resolve) => { after.known = resolve; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (act.disabled) return;
    error.textContent = "";
    const press = ++newest;
    const done = setButtonBusy(act, busy, { seconds: seconds?.(), over: () => { late = true; window.House.dialog.setBusy(box, false); } });
    window.House.dialog.setBusy(box, true);
    waiting += 1;
    const problem = await save();
    waiting -= 1;
    if (!problem) kept = true;
    if (!box.isConnected) { if (kept || !waiting) after.known(kept); return; }
    if (press !== newest) return; // pressed again since: that press has the say
    if (!problem) return window.House.dialog.close(box, true);
    window.House.dialog.setBusy(box, false);
    done();
    error.textContent = problem === true ? "" : problem;
  });
  document.body.append(box);
  const at = location.hash;
  return window.House.dialog.open(box, { opener }).then(async (v) => {
    box.remove();
    if (v === true || !late || location.hash !== at) return v === true;
    if (!kept && !(waiting && await after.all) || location.hash !== at) return false;
    // Drawing the page again would lose what is being typed on it now.
    if (!document.querySelector("dialog[open]") && !document.activeElement?.matches("input, textarea, select")) return true;
    window.House.toast("Your last change was saved after all. Reload the page to see it.");
    return false;
  });
}

const OFFLINE = "That wasn't saved. Check your connection and try again.";

// Redraw the page the person is on with what is now stored, or go to `hash`, unless they
// have left `from`, the page they saved on, by the time it is read. `opener`, the button the
// change began with, is busy until then.
export async function refresh(opener, hash = location.hash, from = location.hash) {
  if (opener && !opener.disabled) setButtonBusy(opener, "Updating…");
  if (location.hash === from) await rereadData();
  if (location.hash === from) go(hash);
}

async function editAsset(asset, entity, opener) {
  const name = el("input", { attrs: { type: "text", maxlength: String(NAME_MAX), value: asset.name } });
  const value = el("input", { attrs: { type: "text", inputmode: "decimal", value: asset.value == null ? "" : String(asset.value) } });
  const owner = el("select", {}, getEntities().map((e) => el("option", { attrs: { value: e.id }, text: e.name })));
  owner.value = entity ? entity.id : "";
  const before = asset.attrs.coOwner || "", sent = [before], was = { name: asset.name, value: asset.value, entity_id: entity?.id };
  const owned = coOwnerField(asset.type, dialogField, before);
  const sync = () => owned.sync(getEntities().find((e) => e.id === owner.value));
  owner.addEventListener("change", sync);
  sync();
  const saved = await formDialog({
    title: "Edit asset", submit: "Save", opener,
    body: [dialogField("Name", name, { required: true }), dialogField("Estimated value ($)", value), dialogField("Belongs to", owner, { required: true }), ...owned.nodes],
    save: async () => {
      const v = assetPatch({ name: name.value, value: value.value, entityId: owner.value });
      if (!v.ok) { ({ name, value, entity: owner })[v.field].focus(); return v.error; }
      const joint = await owned.answer();
      if (!joint.ok) return joint.error || OFFLINE;
      // Over the co-owner shown, or one this form sent before, whose answer never came.
      const ours = [...sent];
      if (joint.value !== before) sent.push(joint.value);
      const res = sent.length === 1 ? await updateAsset(asset.id, v.patch, was)
        : await saveAssetAttrs(asset.id, (attrs) => (ours.includes(attrs?.coOwner || "") ? withCoOwner(attrs, joint.value) : null), v.patch, was);
      return res.ok ? "" : res.stale ? CHANGED_SINCE : OFFLINE;
    },
  });
  if (saved || owned.tried()) await refresh(opener);
}

async function editEntity(entity, opener) {
  const own = entity.kind === "personal", was = { name: entity.name, kind: entity.kind, subtype: entity.subtype, industry: entity.industry };
  const name = el("input", { attrs: { type: "text", maxlength: String(NAME_MAX), value: entity.name } });
  const current = entity.subtype || entity.label || "";
  const listed = ENTITY_TYPE_GROUPS.some((g) => g.types.includes(current));
  const type = el("select", {}, [
    // An older record's type that the list no longer has, or none, stays as it is.
    listed ? null : el("option", { attrs: { value: current }, text: current || "Not set" }),
    ...ENTITY_TYPE_GROUPS.map((g) => el("optgroup", { attrs: { label: g.category } }, g.types.map((t) => el("option", { attrs: { value: t }, text: t })))),
  ]);
  type.value = current;
  const industry = el("input", { attrs: { type: "text", maxlength: "60", value: entity.industry || "", placeholder: "e.g. Restaurants" } });
  const industryField = dialogField("Industry", industry);
  const sync = () => { industryField.hidden = (type.value === current ? entity.kind : kindForType(type.value)) !== "business"; };
  type.addEventListener("change", sync);
  sync();
  const saved = await formDialog({
    title: "Edit entity", submit: "Save", opener,
    body: [dialogField("Name", name, { required: true }), ...(own ? [] : [dialogField("Type", type), industryField])],
    save: async () => {
      // A new type depends on whether anyone owns it.
      if (type.value !== current && !(await loadOwners())) return OFFLINE;
      const v = entityPatch({ kind: entity.kind, subtype: current, owned: getOwners(entity.id).length > 0 }, { name: name.value, typeLabel: type.value, industry: industry.value });
      if (!v.ok) { ({ name, type })[v.field].focus(); return v.error; }
      const res = await updateEntity(entity.id, v.patch, was);
      return res.ok ? "" : res.stale ? CHANGED_SINCE : OFFLINE;
    },
  });
  if (saved) await refresh(opener);
}

// Shared by both records: say why not, or ask, delete, and leave the page that
// no longer exists.
async function remove({ what, name, can, run, then, opener }) {
  if (!can.ok) return window.House.notice({ title: `This ${what} can't be deleted`, body: can.why, opener });
  const yes = await window.House.confirm({ title: `Delete ${name}?`, body: `${can.also || ""}This cannot be undone.`, confirm: "Delete permanently", kind: "delete", opener });
  if (!yes) return;
  const from = location.hash;
  const done = setButtonBusy(opener, "Deleting…");
  const res = await run();
  if (!res.ok) {
    done();
    return window.House.notice({ title: `${name} was not deleted`, body: res.hasPolicies ? "Your broker has just added a policy to it. Reload the page to see it." : "Check your connection and try again.", opener });
  }
  await refresh(opener, then, from);
}

function actions(what, onEdit, onDelete) {
  if (viewing()) return null; // someone else's records are read only
  const btn = (iconName, label, fn) => {
    const b = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": label, title: label } }, [window.House.icon(iconName)]);
    b.addEventListener("click", () => fn(b));
    return b;
  };
  return el("div", { class: "k-recactions" }, [btn("pencil", `Edit ${what}`, onEdit), btn("trash", `Delete ${what}`, onDelete)]);
}

export function assetActions(asset, entity) {
  return actions("asset", (b) => editAsset(asset, entity, b), (b) => remove({
    what: "asset", name: asset.name, can: assetDeletion(asset), opener: b,
    run: () => deleteAsset(asset.id), then: entity ? `#/keep/entity/${entity.id}` : "#/keep/assets",
  }));
}

// The assets under somebody else that this person owns too.
export const ownedWith = (id) => getEntities().flatMap((e) => e.assets).filter((a) => a.coOwner && a.coOwner.id === id);

export function entityActions(entity) {
  return actions("entity", (b) => editEntity(entity, b), (b) => remove({
    what: "entity", name: entity.name, can: entityDeletion(entity, ownedWith(entity.id).length), opener: b,
    run: () => deleteEntity(entity.id), then: "#/keep/list",
  }));
}
