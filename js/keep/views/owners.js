// keep/views/owners.js — who owns an entity, and at what stake: the editor in
// the Add entity form, and the "Edit owners" dialog on an entity and the map.

import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getEntities, getEntity, getOwners, getRelationships, loadOwners, saveOwners } from "../../supabase.js";
import { OWNERSHIP_ROLES, totalStake, validateOwnership, ownershipChanges, ownedBelow } from "../logic/ownership.js";
import { dialogField, formDialog, refresh } from "./dialogs.js";
import { whileBusy } from "./shell.js";

let uid = 0;

// → { node, read() }. `choices` are the entities that may be owners; `rows` are
// [{ id, ownerId, role, pct }] to start with. `read()` returns them as edited, each with the
// `newId` it is stored under if it is new, so that saving twice adds it once.
export function ownersEditor(choices, rows) {
  const list = el("div", { class: "k-own" });
  const total = el("div", { class: "k-own__total", attrs: { role: "status" } });
  const read = () => [...list.children].map((r) => ({ id: r.dataset.id, newId: r.newId, ownerId: r.owner.value, role: r.role_.value, pct: r.pct.value }));
  function refresh() {
    const t = totalStake(read());
    total.textContent = `Total stake: ${t}%`;
    total.classList.toggle("over", t > 100);
  }
  const options = (values) => values.map(([value, text]) => el("option", { attrs: { value }, text }));
  function add({ id = "", ownerId = "", role = "Owner", pct = "" } = {}) {
    const owner = el("select", { class: "k-own__owner" }, options(choices.map((e) => [e.id, e.name])));
    if (ownerId) owner.value = ownerId;
    // A role stored before this list existed stays as it is until changed.
    const roles = OWNERSHIP_ROLES.includes(role) ? OWNERSHIP_ROLES : [role, ...OWNERSHIP_ROLES];
    const roleSelect = el("select", { class: "k-own__role" }, options(roles.map((r) => [r, r])));
    roleSelect.value = role;
    const stake = el("input", { class: "k-own__pct", attrs: { type: "number", min: "1", max: "100", step: "any", inputmode: "decimal", value: String(pct) } });
    const remove = el("button", { class: "k-own__rm", attrs: { type: "button", "aria-label": "Remove owner", title: "Remove owner" } }, [icon("x", { size: 16 })]);
    const cell = (text, control) => {
      control.id = `own-${++uid}`;
      return el("div", { class: "k-own__f" }, [el("label", { attrs: { for: control.id }, text }), control]);
    };
    const row = el("div", { class: "k-own__row" }, [cell("Owner", owner), cell("Role", roleSelect), cell("Stake %", stake), remove]);
    row.dataset.id = id;
    Object.assign(row, { owner, role_: roleSelect, pct: stake, newId: crypto.randomUUID() });
    remove.addEventListener("click", () => { row.remove(); refresh(); addButton.focus(); });
    stake.addEventListener("input", refresh);
    list.append(row);
  }
  const addButton = el("button", { class: "k-own__add", attrs: { type: "button" } }, [icon("plus", { size: 16 }), el("span", { text: "Add owner" })]);
  // A new row starts on somebody not listed yet: the same owner twice is refused.
  addButton.addEventListener("click", () => {
    const used = new Set(read().map((r) => r.ownerId));
    const free = choices.find((e) => !used.has(e.id));
    add({ ownerId: free ? free.id : "" });
    refresh();
    list.lastElementChild.owner.focus();
  });
  rows.forEach(add);
  refresh();
  return { node: el("div", {}, [list, el("div", { class: "k-own__foot" }, [addButton, total])]), read };
}

// People aren't owned, so they have no owners to edit.
export const canHaveOwners = (entity) => entity.kind === "business" || entity.kind === "trust";

const OFFLINE = "That wasn't all saved. The owners stored now are shown here: check them, then try again.";

const UNREAD = "The owners couldn't be loaded, so they can't be changed. Check your connection and try again.";

// `entityId` fixed on an entity's page; on the map the dialog asks which one.
export async function editOwners({ entityId = "", opener }) {
  if (!(await whileBusy(opener, "Loading…", loadOwners))) return window.House.notice({ title: "Owners can't be edited right now", body: UNREAD, opener });
  const targets = getEntities().filter(canHaveOwners);
  const which = el("select", {}, targets.map((e) => el("option", { attrs: { value: e.id }, text: e.name })));
  which.value = targets.some((e) => e.id === entityId) ? entityId : targets[0].id;
  const box = el("div", {});
  let editor, stale = false, failed = false;
  function draw() {
    const id = which.value, below = ownedBelow(getRelationships(), id);
    const stored = getOwners(id);
    const choices = getEntities().filter((e) => e.id !== id && (!below.has(e.id) || stored.some((r) => r.from === e.id)));
    editor = ownersEditor(choices, stored.map((r) => ({ id: r.id, ownerId: r.from, role: r.role || "Owner", pct: (r.stake || "").replace(/%$/, "") })));
    box.replaceChildren(editor.node);
  }
  which.addEventListener("change", draw);
  draw();
  const fixed = entityId && getEntity(entityId);
  const from = location.hash;
  const saved = await formDialog({
    title: fixed ? `Owners of ${fixed.name}` : "Edit owners",
    intro: "Give each owner a stake, up to 100% in total. Leave the stake empty for a role with no share, such as a trustee.",
    body: [fixed ? null : dialogField("Entity", which), box],
    submit: "Save", opener,
    save: async () => {
      // After a save that failed part-way, nothing is sent until the stored owners are shown.
      const redraw = async (why) => {
        stale = !(await loadOwners());
        if (stale) return UNREAD;
        draw();
        return why ? `${why} The owners stored now are shown here.` : OFFLINE;
      };
      if (stale) return redraw();
      const rows = editor.read(), v = validateOwnership(rows);
      if (!v.ok) return v.error;
      const res = await saveOwners(which.value, ownershipChanges(getOwners(which.value), rows));
      // Part of it may be stored, so the next try starts from what is.
      failed = !res.ok;
      return res.ok ? "" : redraw(res.error);
    },
  });
  // Cancelled after a save that failed, which may have stored part: once that can be read.
  if (saved || (failed && await loadOwners())) await refresh(opener, from, from);
}
