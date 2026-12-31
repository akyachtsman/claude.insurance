// desk/views/policy-read.js — two parts of the Record cover form (cover-entry.js):
// "Read from a PDF", which sends the file to be read and hands back suggestions, and the
// policy's dates and premium. The file is never stored, and nothing here saves.
import { el, labelled } from "../../dom.js";
import { SLOW } from "../../wait.js";
import { authEpoch, mayAddClients, readPolicyPdf } from "../../supabase.js";
import { formatPremium, statusIsStopped } from "../../keep/logic/policies.js";
import { helpModelLabel } from "../../keep/logic/help-model.js";
import { mayNotHaveRun, termOnFile } from "../logic/policy-form.js";
import { PERIODS, doubts, factsOnFile, factsToSave, fileProblem, isLaterTerm, madeOutTo, readFacts, refusalText, startsEarly } from "../logic/policy-read.js";
import { fileBox } from "./file-box.js";
import { setButtonBusy, whileBusy } from "../../keep/views/shell.js";
import { dateOf, section } from "./shell.js";

const dayText = (day) => dateOf(Date.parse(`${day}T12:00`));

const asDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

// A PDF read on "Add a policy" also answers the rows of the form that comes next, so it is
// read, and paid for, once. The dates and premium were settled there, and so was what kind
// of document it is.
let handed = null;
export function handOver(policyId, reading, from) {
  handed = { policyId, from, login: authEpoch(), reading: { ...reading, kind: "policy", facts: { ...reading.facts, effective: "", renewal: "", premium: "" } } };
}

const rowsFilled = ({ filled, changed }, from) => [
  `${filled} ${filled === 1 ? "row is" : "rows are"} filled in from ${from}.`,
  changed ? `${changed} ${changed === 1 ? "differs" : "differ"} from the answer that was here.` : "",
  "Check each one against the page: saving records them as your answer. A row the PDF says nothing about was left alone.",
].filter(Boolean).join(" ");

// `keys()` is the coverage rows to ask about, or a sentence on why none can be asked yet. `onRead(reading, from)` fills the form and
// returns { filled, changed }, how many rows, or the sentence to show.
// → { node, take() }: `take` fills in what the page before handed over
export function pdfCard({ policy, keys, alive, onRead }) {
  const read = el("button", { class: "btn btn-primary", attrs: { type: "button", hidden: "" }, text: "Read this PDF" });
  const pick = fileBox({
    id: "policy-pdf", accept: "application/pdf,.pdf", limits: "PDF only, up to 8 MB and about 25 pages", act: read,
    check: async (file) => fileProblem(file, await file.slice(0, 5).text().catch(() => "")),
    onChange: (file) => { read.hidden = !file; if (file) read.focus(); },
  });
  const result = el("div", { attrs: { role: "status" } });

  let newest = 0; // read again with no answer in time: only the last reading fills the form
  read.addEventListener("click", async () => {
    const press = ++newest;
    pick.say(""); // what the last file left to decide stays, unanswerable, until another one is read
    pick.hold(result.inert = true);
    const done = setButtonBusy(read, "Reading… up to 2 minutes", { seconds: SLOW, over: () => pick.hold(result.inert = false) });
    const file = pick.file(), from = file.name, asked = await keys();
    if (!alive() || press !== newest) return;
    if (typeof asked === "string") { pick.hold(result.inert = false); done(); pick.say(asked); return; }
    const res = await asDataUrl(file).then((url) => readPolicyPdf({ policyId: policy.id, keys: asked, pdf: url.slice(url.indexOf(",") + 1) }), () => ({ ok: false, reason: "unreadable" }));
    if (!alive() || press !== newest) return;
    // Past the limit the broker may have taken the file out.
    if (pick.file() !== file) { done(); return; }
    pick.hold(result.inert = false);
    done();
    if (!res.ok) { pick.say(refusalText(res.reason)); return; }
    pick.clear();
    const wrong = doubts(res, policy, asked.length > 0);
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
      pick.focus();
    });
    result.replaceChildren(warning(wrong), el("p", { class: "banner d-banner", text: `Nothing is filled in yet from ${whose(res, from)}.` }), readBy(res), el("div", { class: "d-formacts" }, [yes, no]));
  }
  function use(res, from, wrong = []) {
    const told = onRead(res, from);
    const said = el("p", { class: "banner d-banner", attrs: { tabindex: "-1" }, text: typeof told === "string" ? told : rowsFilled(told, whose(res, from)) });
    result.replaceChildren(...(wrong.length ? [warning(wrong)] : []), said, readBy(res));
    return said;
  }

  const node = section("Read from a PDF", [pick.node, result], {
    sub: "Claude reads the declarations page and fills in the form for you to check. The file goes to Anthropic, which deletes it within 30 days, and is not kept here. For now, use a made-up policy, not a real client's.",
  });
  node.classList.add("d-pdf");
  // Saving with a file chosen and never read: it looks handed in, and nothing came of it.
  // → true when the broker was sent back to it.
  function unread() {
    if (node.hidden || !pick.file()) return false;
    pick.say(read.disabled ? "This PDF is still being read. Save once it has filled in the form."
      : "This PDF has not been read yet. Press “Read this PDF” to fill in the form, or remove it to go on without it.");
    pick.focus();
    return true;
  }
  return { node, unread, take() {
    const mine = handed && handed.policyId === policy.id && handed.login === authEpoch() ? handed : null;
    handed = null;
    if (!mine) return;
    // Filed under another insurer or number than the PDF gives: asked about, like any other.
    const wrong = doubts(mine.reading, policy);
    if (wrong.length) ask(mine.reading, mine.from, wrong); else use(mine.reading, mine.from);
  } };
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
  const access = await whileBusy(opener, "Checking…", mayAddClients);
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
