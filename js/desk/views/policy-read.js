// desk/views/policy-read.js — two parts of the Record cover form (cover-entry.js):
// "Read from a PDF", which sends the file to be read and hands back suggestions, and the
// policy's dates and premium. The file is never stored, and nothing here saves.
import { el, labelled } from "../../dom.js";
import { mayAddClients, readPolicyPdf } from "../../supabase.js";
import { formatPremium, statusIsStopped } from "../../keep/logic/policies.js";
import { helpModelLabel } from "../../keep/logic/help-model.js";
import { mayNotHaveRun, termOnFile } from "../logic/policy-form.js";
import { PERIODS, doubts, factsOnFile, factsToSave, fileProblem, isLaterTerm, madeOutTo, readFacts, refusalText, startsEarly } from "../logic/policy-read.js";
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
  let file = null, reading = false;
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
    say(""); // what the last file left to decide stays, unanswerable, until another one is read
    reading = drop.disabled = result.inert = true;
    const done = window.House.busy(read, "Reading… up to 2 minutes");
    const from = file.name;
    const res = await asDataUrl(file).then((url) => readPolicyPdf({ policyId: policy.id, keys, pdf: url.slice(url.indexOf(",") + 1) }), () => ({ ok: false, reason: "unreadable" }));
    if (!alive()) return;
    reading = drop.disabled = result.inert = false;
    done();
    if (!res.ok) { say(refusalText(res.reason)); return; }
    show(null);
    const wrong = doubts(res, policy);
    if (wrong.length) ask(res, from, wrong); else use(res, from);
  });

  const whose = (res, from) => { const to = madeOutTo(res.facts); return `${from}${to ? `, made out to ${to}` : ""}`; };
  const warning = (wrong) => el("div", { class: "banner d-banner d-pdf__warn" }, [el("b", { text: "Check that this is the right document." }), el("ul", { class: "d-bullets" }, wrong.map((text) => el("li", { text })))]);
  const readBy = (res) => el("p", { class: "card-sub", text: `Read by AI: Anthropic (${helpModelLabel(res.model) || res.model}). It can misread a page.` });
  // A file that may be the wrong one fills in nothing until the broker says to use it, so
  // there is never another policy's answer to find and take out again.
  function ask(res, from, wrong) {
    const yes = el("button", { class: "btn", attrs: { type: "button" }, text: "Use its answers" });
    const no = el("button", { class: "btn", attrs: { type: "button" }, text: "Leave it out" });
    yes.addEventListener("click", () => { use(res, from, wrong).focus(); });
    no.addEventListener("click", () => {
      result.replaceChildren(el("p", { text: `${from} was left out. The form is as it was.` }));
      (choose.hidden ? read : choose).focus();
    });
    result.replaceChildren(warning(wrong), el("p", { class: "banner d-banner", text: `Nothing is filled in yet from ${whose(res, from)}.` }), readBy(res), el("div", { class: "d-formacts" }, [yes, no]));
  }
  function use(res, from, wrong = []) {
    const { filled, changed } = onRead(res);
    const said = el("p", { class: "banner d-banner", attrs: { tabindex: "-1" }, text: [
      `${filled} ${filled === 1 ? "row is" : "rows are"} filled in from ${whose(res, from)}.`,
      changed ? `${changed} ${changed === 1 ? "differs" : "differ"} from the answer that was here.` : "",
      "Check each one against the page: saving records them as your answer. A row the PDF says nothing about was left alone.",
    ].filter(Boolean).join(" ") });
    result.replaceChildren(...(wrong.length ? [warning(wrong)] : []), said, readBy(res));
    return said;
  }

  const node = section("Read from a PDF", [box, result], {
    sub: "Claude reads the declarations page and fills in the form for you to check. The file goes to Anthropic, which deletes it within 30 days, and is not kept here. For now, use a made-up policy, not a real client's.",
  });
  node.classList.add("d-pdf");
  return node;
}

const onFileUntil = ({ renewalDate }) => (renewalDate ? `the one on file runs until ${dayText(renewalDate)}` : "the one on file has no renewal date");
// Asks before a later term is saved over the one on file. → may it be saved
export async function mayReplaceTerm(effective, policy, opener) {
  const early = startsEarly({ effective }, policy);
  return (!early && !isLaterTerm({ effective }, policy)) || window.House.confirm({
    title: "Replace the term on file?", confirm: "Save over it", opener,
    body: `This term starts on ${dayText(effective)}, and ${onFileUntil(policy)}. Saving here replaces that term, so its dates and premium are lost${early ? ", and the client sees this policy as not started until then" : ""}. To keep both, use Renew on the asset's page.`,
  });
}
// What a save on Record cover should do with these dates.
// → "save" over the term on file, "renew" beside it, "taken" when the next one is already
// on file, "stopped" when this one was cancelled or not taken up, so that only Renew can file what follows
// it, "unsure" when who may file one couldn't be checked, or null when the broker said no
export async function termChoice(effective, facts, policy, opener) {
  if (!isLaterTerm({ effective }, policy)) return (await mayReplaceTerm(effective, policy, opener)) ? "save" : null;
  if (policy.current !== policy || policy.next) return "taken";
  const access = await mayAddClients();
  if (!access.ok) return "unsure";
  if (!access.may) return (await mayReplaceTerm(effective, policy, opener)) ? "save" : null;
  if (statusIsStopped(policy.status) || mayNotHaveRun(policy)) return "stopped";
  const { premium_amount: premiumAmount, premium_period: premiumPeriod } = termOnFile(policy, facts), premium = formatPremium({ premiumAmount, premiumPeriod });
  const said = premiumAmount == null ? "" : premium === formatPremium(policy) ? ` The premium is unchanged at ${premium}.` : ` Its premium is ${premium}.`;
  return (await window.House.confirm({
    title: "File this as the next term?", confirm: "File the next term", opener,
    body: `This term starts on ${dayText(effective)}, and ${onFileUntil(policy)}. That term stays on file, and the client can compare the two.${said} To correct the dates of the term on file instead, use Edit policy.`,
  })) ? "renew" : null;
}

// Start date, renewal date and premium. → { node, fill(facts), save() } where save()
// shows any mistake beside its field and returns { ok, facts }.
export function factsCard(policy) {
  const file = factsOnFile(policy);
  const field = (key, label, input) => {
    input.id = `policy-${key}`;
    input.value = file[key];
    return labelled(label, input);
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
    choice: (facts, opener) => termChoice(inputs.effective.value, facts, policy, opener),
    save() {
      const res = factsToSave(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])), policy);
      for (const key of Object.keys(inputs)) window.House.message(inputs[key], res.errors[key] || "", { after: inputs[key] });
      if (!res.ok) inputs[Object.keys(res.errors)[0]].focus();
      return res;
    },
  };
}
