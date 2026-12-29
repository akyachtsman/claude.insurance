// keep/views/place.js — an asset's address: asking for it, finding it, and showing it
// with its flood zone. What it is for is logic/place.js.
import { el } from "../../dom.js";
import { go } from "../../main.js";
import { ensureData, findAddress, saveAssetAttrs, viewing } from "../../supabase.js";
import { describePlace } from "../../weather.js";
import { floodText, isTyped, keepKnown, placeOf, takesAddress, withPlace, withUnit } from "../logic/place.js";
import { dialogField, formDialog } from "./dialogs.js";

const WHY_NOT = {
  invalid: "Type the street, city and state, such as 123 Main St, Miami Beach, FL.",
  busy: "That was a lot of addresses at once. Wait a minute and try again.",
  unavailable: "The address couldn't be looked up just now. Try again in a minute.",
};

// The address field for any form. `node` goes in the form. `place()` looks up what is
// typed and resolves to { ok, place } (null for an empty field, `unchanged` when it is
// the address already kept) or { ok: false, error }, which the form shows.
export function pickPlace(current = null) {
  const input = el("input", { attrs: { type: "text", maxlength: "200", autocomplete: "street-address", placeholder: "123 Main St, Miami Beach, FL 33139", value: current ? current.address : "" } });
  const choices = el("fieldset", { class: "k-place__pick", attrs: { hidden: "hidden" } });
  const node = el("div", { class: "k-place" }, [
    dialogField("Address", input), choices,
    el("p", { class: "k-place__note", text: "We look it up with the Census Bureau, FEMA and the National Weather Service. Your name is not sent." }),
  ]);
  let matches = [];
  const show = (list) => {
    matches = list;
    choices.hidden = !list.length;
    choices.replaceChildren(...(list.length ? [el("legend", { class: "label", text: list.length > 1 ? "Which one is it?" : "Is this it?" }), ...list.map((m, i) =>
      el("label", { class: "k-place__opt" }, [el("input", { class: "radio", attrs: { type: "radio", name: "place-match", value: String(i) } }), el("span", { text: m.address })]))] : []));
  };
  input.addEventListener("input", () => show([]));

  async function place() {
    const text = input.value.trim();
    if (!text) return { ok: true, place: null, unchanged: !current };
    if (current && text === current.address && current.flood && current.zones.length) return { ok: true, place: current, unchanged: true };
    let found = null;
    if (matches.length) {
      const on = choices.querySelector("input:checked");
      if (!on) return { ok: false, error: "Choose the right address above, or type it again." };
      found = matches[Number(on.value)];
    } else {
      const res = await findAddress(text);
      if (!res.ok) { input.focus(); return { ok: false, error: WHY_NOT[res.reason] || WHY_NOT.unavailable }; }
      if (!res.matches.length) { input.focus(); return { ok: false, error: "No address matches that. Check the street number, and add the city, state or ZIP." }; }
      if (res.matches.length > 1) { show(res.matches); return { ok: false, error: "More than one address matches. Choose yours above." }; }
      [found] = res.matches;
      if (!isTyped(found.address, text)) { show(res.matches); return { ok: false, error: "The nearest address found is above. Choose it if it's yours, or type yours again." }; }
    }
    return { ok: true, place: keepKnown(await describePlace({ ...found, address: withUnit(found.address, text) }), current) };
  }
  return { node, place };
}

async function editPlace(asset, opener) {
  const now = placeOf(asset);
  const field = pickPlace(now);
  let kept = null;
  const saved = await formDialog({
    title: now ? "Edit address" : "Add address", submit: "Save", opener,
    intro: "For its flood zone, and for storm, flood and wildfire warnings.",
    body: [field.node],
    save: async () => {
      const got = await field.place();
      if (!got.ok) return got.error;
      if (got.unchanged) return "";
      kept = got.place;
      return (await saveAssetAttrs(asset.id, (attrs) => withPlace(attrs, got.place))).ok ? "" : "That wasn't saved. Check your connection and try again.";
    },
  });
  if (!saved) return;
  if (kept) window.House.toast(kept.flood ? `${floodText(kept.flood)}.` : "Saved. FEMA couldn't be reached, so its flood zone isn't known yet.");
  await ensureData();
  go(location.hash);
}

// The address line under an asset's name. A viewer is not shown one: their copy of the
// record leaves it out.
export function placeLine(asset) {
  if (!takesAddress(asset) || viewing()) return null;
  const place = placeOf(asset);
  const btn = el("button", { class: "k-place__edit", attrs: { type: "button" }, text: place ? "Edit address" : "Add address" });
  btn.addEventListener("click", () => editPlace(asset, btn));
  if (!place) return el("div", { class: "k-facts" }, [el("span", { text: "No address yet, so no flood zone or storm warnings" }), btn]);
  const risky = place.flood && ["high", "near"].includes(place.flood.risk);
  return el("div", { class: "k-facts" }, [
    el("span", { text: place.address }), el("span", { class: risky ? "k-place__risk" : "", text: floodText(place.flood) }), btn,
  ]);
}
