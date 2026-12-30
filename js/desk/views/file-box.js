// desk/views/file-box.js — the one upload box: drag a file in or choose one, see its
// name, take it out again. What to do with the file is the caller's.
import { el } from "../../dom.js";

// `check(file)` → why it can't be used, or "". `act` is a button that goes in the box.
// → { node, file(), say(text), hold(on), clear(), focus() }
export function fileBox({ id, accept, limits, act, check, onChange }) {
  let file = null, held = false;
  const picker = el("input", { class: "visually-hidden", attrs: { type: "file", id, accept, tabindex: "-1", "aria-hidden": "true" } });
  const choose = el("button", { class: "btn", attrs: { type: "button" }, text: "Choose file" });
  const prompt = el("p", { text: "Drag a file here, or" });
  const name = el("b", { class: "d-pdf__name" });
  const drop = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Remove the file", title: "Remove the file" } }, [window.House.icon("x")]);
  const chosen = el("div", { class: "d-pdf__chosen", attrs: { hidden: "" } }, [name, drop]);
  const box = el("div", { class: "upload" }, [window.House.icon("upload"), prompt, picker, choose, chosen, act || null, el("span", { class: "upload-limits", text: limits })]);
  const node = el("div", {}, [box]);
  const say = (text) => window.House.message(box, text, { after: box });

  function show(next) {
    file = next;
    name.textContent = file ? file.name : "";
    chosen.hidden = !file;
    prompt.hidden = choose.hidden = Boolean(file);
    if (!file) picker.value = "";
    if (onChange) onChange(file);
  }
  async function take(next) {
    if (!next || held) return;
    say("");
    const wrong = await check(next);
    show(wrong ? null : next);
    if (wrong) say(wrong);
    else box.dispatchEvent(new Event("input", { bubbles: true })); // a dropped file is a change like typing
  }
  choose.addEventListener("click", () => picker.click());
  // Leaving the chooser fires a cancel that a dialog around this box would take for its own.
  picker.addEventListener("cancel", (e) => e.stopPropagation());
  picker.addEventListener("change", () => take(picker.files[0]));
  drop.addEventListener("click", () => { say(""); show(null); choose.focus(); });
  box.addEventListener("dragover", (e) => { e.preventDefault(); if (!held) box.classList.add("is-over"); });
  box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("is-over"); });
  box.addEventListener("drop", (e) => { e.preventDefault(); box.classList.remove("is-over"); take(e.dataTransfer.files[0]); });
  return { node, say, file: () => file, hold: (on) => { held = drop.disabled = on; }, clear: () => show(null), focus: () => (file && act ? act : choose).focus() };
}
