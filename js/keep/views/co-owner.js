// keep/views/co-owner.js — "Owned with spouse" on the forms that add and edit an asset, and
// the question a married client in California is asked on the asset's page.
import { el } from "../../dom.js";
import { addEntity, authEpoch, getEntities, saveAssetAttrs, updateEntity, viewing } from "../../supabase.js";
import { NOBODY, mayShare, partnersOf, withCoOwner } from "../logic/co-owner.js";
import { assetState } from "../logic/coverage-details.js";
import { NAME_MAX } from "../logic/record-edit.js";
import { setButtonBusy } from "./shell.js";

const NEW = "new"; // yes, with someone not on file yet
const FAILED = "That wasn't saved. Check your connection and try again.";

// `wrap(label, control)` is the form's own field. Call `sync(entity)` with whoever the asset
// belongs to, at the start and when that changes. `answer()` → { ok, value } for `withCoOwner`,
// after adding a spouse who was not on file. `tried()`: that was
// attempted, so the records may hold somebody this page has not read.
export function coOwnerField(type, wrap, current = "") {
  const pick = el("select");
  const name = el("input", { attrs: { type: "text", maxlength: String(NAME_MAX), autocomplete: "off" } });
  const pickField = wrap("Owned with spouse", pick), nameField = wrap("Spouse's full name", name);
  const epoch = authEpoch();
  const id = crypto.randomUUID(); // the same on every try, so a spouse is never added twice
  let tried = false;
  let made = null; // the spouse once stored, while the asset itself may not be
  let chosen = current;
  const show = () => { if (!pickField.hidden && pick.value === NEW) pickField.after(nameField); else nameField.remove(); };
  pick.addEventListener("change", () => { chosen = pick.value; show(); });

  function sync(entity) {
    pickField.hidden = !mayShare(type, entity);
    const partners = pickField.hidden ? [] : partnersOf(entity, getEntities());
    const options = [["", "Not answered"], [NOBODY, "No, one owner"], ...partners.map((p) => [p.id, `Yes, with ${p.name}`]),
      ...(!pickField.hidden && !partners.length && entity.kind === "personal" ? [[NEW, "Yes, and I'll add my spouse"]] : [])];
    pick.replaceChildren(...options.map(([value, text]) => el("option", { attrs: { value }, text })));
    // Moved from one of the couple to the other, "yes" is still yes.
    const yes = chosen && chosen !== NOBODY;
    pick.value = options.some(([v]) => v === chosen) ? chosen : (yes && chosen !== NEW && partners.length === 1 && getEntities().some((e) => e.id === chosen) ? partners[0].id : "");
    show();
  }

  async function answer() {
    if (pickField.hidden) return { ok: true, value: "" };
    if (pick.value !== NEW) return { ok: true, value: pick.value };
    const typed = name.value.trim();
    if (!typed) { name.focus(); return { ok: false, error: "Enter your spouse's full name." }; }
    if (!made) {
      tried = true;
      const res = await addEntity({ id, kind: "person", typeLabel: "Spouse", name: typed, epoch });
      if (!res.ok) return { ok: false, error: res.error || FAILED };
      made = { id, name: res.again ? null : typed };
    }
    if (made.name !== typed) {
      if (!(await updateEntity(made.id, { name: typed })).ok) return { ok: false, error: FAILED };
      made.name = typed;
    }
    return { ok: true, value: made.id };
  }
  return { nodes: [pickField], sync, answer, tried: () => tried };
}

// Asked only where the answer changes who may need to be on the policy, and only until it is
// answered. `refresh` redraws the page.
export function jointQuestion(asset, entity, refresh) {
  const spouse = asset.askJoint;
  if (!spouse || viewing() || assetState(asset) !== "CA") return null;
  const status = el("p", { class: "k-error", attrs: { role: "alert" } });
  const button = (text, value) => el("button", { class: "btn", attrs: { type: "button" }, text, on: { click: async (e) => {
    const others = buttons.filter((b) => b !== e.currentTarget);
    const free = () => { others.forEach((b) => { b.disabled = false; }); };
    const done = setButtonBusy(e.currentTarget, "Saving…", { over: free });
    others.forEach((b) => { b.disabled = true; });
    status.textContent = "";
    const res = await saveAssetAttrs(asset.id, (attrs) => withCoOwner(attrs, value));
    if (res.ok) return refresh();
    free();
    done();
    status.textContent = FAILED;
  } } });
  const buttons = [button("Yes, we both own it", spouse.id), button("No, one owner", NOBODY)];
  return el("section", { class: "k-panel k-joint", attrs: { "aria-labelledby": "joint-q" } }, [
    el("h2", { attrs: { id: "joint-q" }, text: `Do you and ${entity.kind === "personal" ? spouse.name : entity.name} own this together?` }),
    el("p", {}, [
      el("span", { text: "In California, what either of you buys with money earned while married usually belongs to both, even in one name. A gift, an inheritance or something owned before the marriage usually does not. " }),
      el("a", { class: "k-ilink", attrs: { href: "https://selfhelp.courts.ca.gov/divorce/property-debts", target: "_blank", rel: "noopener noreferrer" }, text: "California Courts on property" }),
    ]),
    el("p", { text: "If you both own it, we check that its policies name you both. If you are not sure who owns it, ask an attorney." }),
    el("div", { class: "k-headacts" }, buttons), status,
  ]);
}
