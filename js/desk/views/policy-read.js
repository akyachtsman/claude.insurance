// desk/views/policy-read.js — two parts of the Record cover form (cover-entry.js):
// "Read from a PDF", which sends the file to be read and hands back suggestions, and the
// policy's dates and premium. The file is never stored, and nothing here saves.
import { el } from "../../dom.js";
import { readPolicyPdf } from "../../supabase.js";
import { helpModelLabel } from "../../keep/logic/help-model.js";
import { PERIODS, doubts, factsOnFile, factsToSave, fileProblem, madeOutTo, readFacts, refusalText, startsEarly } from "../logic/policy-read.js";
import { fileBox } from "./file-box.js";
import { dateOf, section } from "./shell.js";

const dayText = (day) => dateOf(Date.parse(`${day}T12:00`));

const asDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

// `onRead(reading)` fills the form and returns { filled, changed }, how many rows.
export function pdfCard({ policy, keys, alive, onRead }) {
  const read = el("button", { class: "btn btn-primary", attrs: { type: "button", hidden: "" }, text: "Read this PDF" });
  const pick = fileBox({
    id: "policy-pdf", accept: "application/pdf,.pdf", limits: "PDF only, up to 8 MB and about 25 pages", act: read,
    check: async (file) => fileProblem(file, await file.slice(0, 5).text().catch(() => "")),
    onChange: (file) => { read.hidden = !file; if (file) read.focus(); },
  });
  const result = el("div", { attrs: { role: "status" } });

  read.addEventListener("click", async () => {
    pick.say("");
    result.replaceChildren();
    pick.hold(true);
    const done = window.House.busy(read, "Reading… up to 2 minutes");
    const file = pick.file(), from = file.name;
    const res = await asDataUrl(file).then((url) => readPolicyPdf({ policyId: policy.id, keys, pdf: url.slice(url.indexOf(",") + 1) }), () => ({ ok: false, reason: "unreadable" }));
    if (!alive()) return;
    pick.hold(false);
    done();
    if (!res.ok) { pick.say(refusalText(res.reason)); return; }
    const { filled, changed } = onRead(res);
    pick.clear();
    const to = madeOutTo(res.facts), wrong = doubts(res, policy);
    result.replaceChildren(
      ...(wrong.length ? [el("div", { class: "banner d-banner d-pdf__warn" }, [el("b", { text: "Check that this is the right document." }), el("ul", { class: "d-bullets" }, wrong.map((text) => el("li", { text })))])] : []),
      el("p", { class: "banner d-banner", text: [
        `${filled} ${filled === 1 ? "row is" : "rows are"} filled in from ${from}${to ? `, made out to ${to}` : ""}.`,
        changed ? `${changed} ${changed === 1 ? "differs" : "differ"} from the answer that was here.` : "",
        "Check each one against the page: saving records them as your answer. A row the PDF says nothing about was left alone.",
      ].filter(Boolean).join(" ") }),
      el("p", { class: "card-sub", text: `Read by AI: Anthropic (${helpModelLabel(res.model) || res.model}). It can misread a page.` }),
    );
  });

  const node = section("Read from a PDF", [pick.node, result], {
    sub: "Claude reads the declarations page and fills in the form for you to check. The file goes to Anthropic, which deletes it within 30 days, and is not kept here. For now, use a made-up policy, not a real client's.",
  });
  node.classList.add("d-pdf");
  return node;
}

// Start date, renewal date and premium. → { node, fill(facts), save() } where save()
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
  return {
    node,
    fill(facts) {
      const said = readFacts(facts), was = [];
      const onScreen = { effective: "the start date was", renewal: "the renewal date was", premium: "the premium was" };
      for (const key of ["effective", "renewal", "premium", "period"]) {
        if (!said[key] || said[key] === inputs[key].value) continue;
        if (onScreen[key] && inputs[key].value) was.push(`${onScreen[key]} ${key === "premium" ? inputs[key].value : dayText(inputs[key].value)}`);
        inputs[key].value = said[key];
        window.House.message(inputs[key], "");
      }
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
