// desk/views/policy-read.js — two parts of the Record cover form (cover-entry.js):
// "Read from a PDF", which sends the file to be read and hands back suggestions, and the
// policy's dates and premium. The file is never stored, and nothing here saves.
import { el } from "../../dom.js";
import { readPolicyPdf } from "../../supabase.js";
import { helpModelLabel } from "../../keep/logic/help-model.js";
import { PERIODS, doubts, factsOnFile, factsToSave, fileProblem, madeOutTo, readFacts, refusalText, startsEarly, differ, withoutPdf, wrongDocument } from "../logic/policy-read.js";
import { dateOf, section } from "./shell.js";

const dayText = (day) => dateOf(Date.parse(`${day}T12:00`));

const named = (names) => new Intl.ListFormat("en").format(names);

const asDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

// `onRead(reading, more)` fills the form and returns { filled, changed }, how many rows;
// `more` adds it to the last one, to be taken out with it. `onTakeOut()` does that.
export function pdfCard({ policy, keys, alive, onRead, onTakeOut }) {
  let file = null, reading = false;
  let open = null; // the questioned files in the form: { names, readings, wrong }
  const picker = el("input", { class: "visually-hidden", attrs: { type: "file", id: "policy-pdf", accept: "application/pdf,.pdf", tabindex: "-1", "aria-hidden": "true" } });
  const choose = el("button", { class: "btn", attrs: { type: "button" }, text: "Choose file" });
  const prompt = el("p", { text: "Drag a file here, or" });
  const name = el("b", { class: "d-pdf__name" });
  const drop = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Remove the file", title: "Remove the file" } }, [window.House.icon("x")]);
  const chosen = el("div", { class: "d-pdf__chosen", attrs: { hidden: "" } }, [name, drop]);
  const read = el("button", { class: "btn btn-primary", attrs: { type: "button", hidden: "" }, text: "Read this PDF" });
  const box = el("div", { class: "upload" }, [
    window.House.icon("upload"), prompt, picker, choose, chosen, read, el("span", { class: "upload-limits", text: "PDF only, up to 8 MB and about 25 pages" }),
  ]);
  const result = el("div", { attrs: { role: "status" } });
  const say = (text) => window.House.message(box, text, { after: box });

  function show(next) {
    file = next;
    name.textContent = file ? file.name : "";
    chosen.hidden = read.hidden = !file;
    prompt.hidden = choose.hidden = Boolean(file);
    if (!file) picker.value = "";
  }
  async function take(next) {
    if (!next || reading) return;
    say("");
    const wrong = fileProblem(next, await next.slice(0, 5).text().catch(() => ""));
    if (wrong) { show(null); say(wrong); return; }
    show(next);
    read.focus();
  }
  choose.addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => take(picker.files[0]));
  drop.addEventListener("click", () => { say(""); show(null); choose.focus(); });
  box.addEventListener("dragover", (e) => { e.preventDefault(); if (!reading) box.classList.add("is-over"); });
  box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("is-over"); });
  box.addEventListener("drop", (e) => { e.preventDefault(); box.classList.remove("is-over"); take(e.dataTransfer.files[0]); });

  read.addEventListener("click", async () => {
    say(""); // the last file's answers are still in the form, so its warning and undo stay
    reading = drop.disabled = true;
    const done = window.House.busy(read, "Reading… up to 2 minutes");
    const from = file.name;
    const res = await asDataUrl(file).then((url) => readPolicyPdf({ policyId: policy.id, keys, pdf: url.slice(url.indexOf(",") + 1) }), () => ({ ok: false, reason: "unreadable" }));
    if (!alive()) return;
    reading = drop.disabled = false;
    done();
    if (!res.ok) { say(refusalText(res.reason)); return; }
    // A second file adds to the first, which may be another part of the same policy. After
    // one that looked like the wrong document, a file of another policy replaces it.
    const last = open, more = Boolean(last && !last.readings.some((r) => differ(r, res)));
    const dropped = last && !more ? named(last.names) : "";
    if (dropped) onTakeOut();
    const { filled, changed } = onRead(res, more);
    show(null);
    const to = madeOutTo(res.facts), said = doubts(res, policy);
    const wrong = [...new Set([...(more ? last.wrong : []), ...said])];
    const names = more ? [...last.names, from] : [from];
    open = wrongDocument(wrong).length ? { names, readings: more ? [...last.readings, res] : [res], wrong: wrongDocument(wrong) } : null;
    const out = el("button", { class: "btn", attrs: { type: "button" }, text: "Take these answers out" });
    out.addEventListener("click", () => {
      onTakeOut();
      open = null;
      result.replaceChildren(el("p", { text: `What ${named(names)} filled in is taken out. Anything you changed yourself is still there, with the date or period beside it.` }));
      (choose.hidden ? read : choose).focus();
    });
    result.replaceChildren(
      ...(wrong.length ? [el("div", { class: "banner d-banner d-pdf__warn" }, [el("b", { text: "Check that this is the right document." }), el("ul", { class: "d-bullets" }, wrong.map((text) => el("li", { text })))])] : []),
      el("p", { class: "banner d-banner", text: [
        `${filled} ${filled === 1 ? "row is" : "rows are"} filled in from ${from}${to ? `, made out to ${to}` : ""}.`,
        changed ? `${changed} ${changed === 1 ? "differs" : "differ"} from the answer that was here.` : "",
        dropped ? `What ${dropped} filled in was taken out first.` : "",
        more ? `It was added to what ${named(last.names)} filled in.` : "",
        "Check each one against the page: saving records them as your answer. A row the PDF says nothing about was left alone.",
      ].filter(Boolean).join(" ") }),
      el("p", { class: "card-sub", text: `Read by AI: Anthropic (${helpModelLabel(res.model) || res.model}). It can misread a page.` }),
      out,
    );
  });

  const node = section("Read from a PDF", [box, result], {
    sub: "Claude reads the declarations page and fills in the form for you to check. The file goes to Anthropic, which deletes it within 30 days, and is not kept here. For now, use a made-up policy, not a real client's.",
  });
  node.classList.add("d-pdf");
  return node;
}

// Start date, renewal date and premium. → { node, fill(facts), unfill(), save() } where save()
// shows any mistake beside its field and returns { ok, facts }.
export function factsCard(policy) {
  const file = factsOnFile(policy);
  const field = (key, label, input) => {
    input.id = `policy-${key}`;
    input.value = file[key];
    return el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: input.id }, text: label }), input]);
  };
  const inputs = {
    effective: el("input", { class: "input", attrs: { type: "date" } }), renewal: el("input", { class: "input", attrs: { type: "date" } }),
    premium: el("input", { class: "input", attrs: { type: "text", inputmode: "decimal", autocomplete: "off", maxlength: "20" } }),
    period: el("select", { class: "input" }, Object.entries(PERIODS).map(([v, t]) => el("option", { attrs: { value: v }, text: t }))),
  };
  const from = el("p", { class: "card-sub d-cover__from", attrs: { hidden: "" } });
  const node = section("Dates and premium", [
    el("div", { class: "d-pdf__facts" }, [
      field("effective", "Start date", inputs.effective), field("renewal", "Renewal date", inputs.renewal),
      field("premium", "Premium", inputs.premium), field("period", "Premium covers", inputs.period),
    ]), from,
  ]);
  const onForm = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
  let put = null; // the fields before and after what `unfill` takes out: { before, after }
  return {
    node,
    // Takes out what the last PDF put in, unless the broker has changed it since.
    unfill() {
      if (!put) return;
      for (const [key, value] of Object.entries(withoutPdf(onForm(), put))) {
        if (inputs[key].value === value) continue;
        inputs[key].value = value;
        window.House.message(inputs[key], "");
      }
      put = null;
      from.hidden = true;
    },
    fill(facts, more) {
      const before = more && put ? withoutPdf(onForm(), put) : onForm();
      const said = readFacts(facts), was = [];
      const onScreen = { effective: "the start date was", renewal: "the renewal date was", premium: "the premium was" };
      for (const key of ["effective", "renewal", "premium", "period"]) {
        if (!said[key] || said[key] === inputs[key].value) continue;
        if (onScreen[key] && inputs[key].value) was.push(`${onScreen[key]} ${key === "premium" ? inputs[key].value : dayText(inputs[key].value)}`);
        inputs[key].value = said[key];
        window.House.message(inputs[key], "");
      }
      put = { before, after: onForm() };
      const any = said.effective || said.renewal || said.premium;
      from.textContent = [
        any ? `Read from the PDF${facts.page ? `, page ${facts.page}` : ""}.` : "", said.note,
        was.length ? `Before: ${was.join(", ")}.` : "",
      ].filter(Boolean).join(" ");
      from.hidden = !from.textContent;
    },
    // Asks before a term that has not begun replaces the one in force. → may it be saved
    async mayReplace(opener) {
      const next = startsEarly({ effective: inputs.effective.value }, policy);
      return !next || window.House.confirm({
        title: "Replace the term in force?", confirm: "Save the new term", opener,
        body: `This term starts on ${dayText(next)}, and the one on file runs until ${dayText(policy.renewalDate)}. Only one can be on file. If you save now, the client sees this policy as not started until then.`,
      });
    },
    save() {
      const res = factsToSave(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])), policy);
      for (const key of Object.keys(inputs)) window.House.message(inputs[key], res.errors[key] || "", { after: inputs[key] });
      if (!res.ok) inputs[Object.keys(res.errors)[0]].focus();
      return res;
    },
  };
}
