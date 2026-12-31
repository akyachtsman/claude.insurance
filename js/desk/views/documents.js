// desk/views/documents.js — the files kept under an asset's policies, on the asset's desk
// page: add one, download it, remove it. The client sees each on their Documents page.
import { draft, el } from "../../dom.js";
import { SLOW } from "../../wait.js";
import { go } from "../../main.js";
import { addDocument, authEpoch, clearRemoved, documentsState, getUser, removeDocument } from "../../supabase.js";
import { DOC_KINDS, DOC_NAME_MAX, DOC_TYPES, documentProblem, kindLabel, typeOfFile } from "../../keep/logic/docfile.js";
import { isDemoAddress } from "../../keep/logic/auth-link.js";
import { inForce } from "../../keep/logic/analysis.js";
import { isPastTerm, policyKind, policyStatusLabel, termsOf } from "../../keep/logic/policies.js";
import { isNextTerm } from "../../keep/logic/terms.js";
import { dialogField, formDialog } from "../../keep/views/dialogs.js";
import { documentButton, setButtonBusy } from "../../keep/views/shell.js";
import { fileBox } from "./file-box.js";
import { dateOf, dayText, pill, section } from "./shell.js";

const headOf = async (file) => new Uint8Array(await file.slice(0, 12).arrayBuffer().catch(() => new ArrayBuffer(0)));

// A policy by its line, with what tells it apart where the asset has another of that line,
// such as last year's.
const allTerms = (asset) => asset.policies.flatMap(termsOf);
function policyName(p, asset) {
  if (allTerms(asset).filter((q) => q.line === p.line).length < 2) return p.line;
  const from = p.effectiveInDays == null ? "" : `${dayText(p.effectiveInDays)} `;
  return [p.line, p.number, p.renewalInDays == null ? "" : `${from}to ${dayText(p.renewalInDays)}`, isNextTerm(p) ? "Next term" : policyStatusLabel(p)].filter(Boolean).join(" · ");
}

// null where there is nowhere to keep a document yet. `redraw` draws the page again, from
// what is stored by then.
export function documentsSection(asset, redraw) {
  const state = documentsState();
  if (state === "off" || !asset.policies.length) return null;
  if (state === "failed") return section("Documents", el("p", { text: "The documents couldn't be loaded. Reload the page to try again." }));
  // Its login is public, so the database takes nothing from it (demo_documents.sql).
  const demo = isDemoAddress(getUser().email);
  if (!demo && !draft) clearRemoved(allTerms(asset).map((p) => p.id)); // nobody waits for it
  const add = el("button", { class: "btn", attrs: { type: "button" } }, [window.House.icon("plus"), el("span", { text: "Add a document" })]);
  add.addEventListener("click", async () => {
    const { added, unsure } = await addDialog(asset, add);
    if (added || unsure) { setButtonBusy(add, "Updating…"); await redraw(); }
    if (added) window.House.toast("Added. The client can download it now.");
  });
  const rows = allTerms(asset).flatMap((policy) => policy.documents.map((doc) => ({ doc, on: policyName(policy, asset) })));
  return section("Documents", [
    rows.length ? el("ul", { class: "d-list d-docs" }, rows.map((r) => el("li", {}, [
      el("div", {}, [el("b", { text: r.doc.name }), el("span", { class: "card-sub", text: about(r) })]),
      r.doc.filed ? null : pill("Upload not finished", "pill-warning"),
      el("div", { class: "d-docs__acts" }, [r.doc.filed ? documentButton(r.doc) : null, demo ? null : removeButton(r, redraw)]),
    ]))) : el("p", { text: "No documents yet." }),
    demo ? el("p", { class: "card-sub", text: "This is the shared demo login, so it cannot add or remove documents." }) : add,
  ], { sub: "Policies, declarations pages and ID cards the client can download." });
}

const about = ({ doc, on }) => [on, doc.name === kindLabel(doc.kind) ? "" : kindLabel(doc.kind), `Added ${dateOf(doc.at)}`].filter(Boolean).join(" · ");

function removeButton({ doc, on }, redraw) {
  const b = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": `Remove ${doc.name}`, title: `Remove ${doc.name}` } }, [window.House.icon("trash")]);
  b.addEventListener("click", async () => {
    const yes = await window.House.confirm({ title: `Delete ${doc.name}?`, body: `The client loses it from ${on} at once, and the file is deleted. This cannot be undone.`, confirm: "Delete permanently", kind: "delete", opener: b });
    if (!yes) return;
    setButtonBusy(b, "Removing…");
    const res = await removeDocument(doc);
    await redraw();
    if (res.stale) window.House.toast(`${doc.name} was already removed.`);
    else if (!res.ok) window.House.notice({ title: `${doc.name} may not have been removed`, body: "No clear answer came back. If it is still in the list, try again." });
  });
  return b;
}

function addDialog(asset, opener) {
  const epoch = authEpoch();
  const terms = allTerms(asset);
  const policy = el("select", {}, terms.map((p) => el("option", { attrs: { value: p.id }, text: policyName(p, asset) })));
  const rank = (p) => (isPastTerm(p) ? 3 : inForce(p) ? 0 : ["ended", "exp"].includes(policyKind(p)) ? 2 : 1); // the one in force first, one that is over last
  const [first] = [...terms].sort((a, b) => rank(a) - rank(b));
  // With a renewal on file too, a document is as likely to be the renewal's: nothing is chosen for the broker.
  if (first.next) policy.prepend(el("option", { attrs: { value: "" }, text: "Choose this term or the next one" }));
  policy.value = first.next ? "" : first.id;
  let unsure = false;
  const kind = el("select", {}, Object.entries(DOC_KINDS).map(([k, text]) => el("option", { attrs: { value: k }, text })));
  const name = el("input", { attrs: { type: "text", maxlength: String(DOC_NAME_MAX), autocomplete: "off", value: kindLabel(kind.value) } });
  // The name follows the kind until the broker writes their own.
  let was = name.value;
  kind.addEventListener("change", () => { if (name.value.trim() === was) name.value = kindLabel(kind.value); was = kindLabel(kind.value); });
  let type = "";
  const pick = fileBox({
    id: "document-file", accept: Object.keys(DOC_TYPES).join(","), limits: "PDF, JPEG, PNG or WebP, up to 10 MB",
    check: async (file) => { const head = await headOf(file); type = typeOfFile(head); return documentProblem(file, head); },
  });
  return formDialog({
    title: "Add a document", submit: "Add", busy: "Uploading…", seconds: () => SLOW, opener,
    body: [pick.node, terms.length > 1 ? dialogField("Policy", policy, { required: Boolean(first.next) }) : null, dialogField("What it is", kind), dialogField("Name the client sees", name, { required: true })].filter(Boolean),
    save: async () => {
      const file = pick.file();
      if (!file) { pick.say("Choose a file."); pick.focus(); return true; }
      if (!policy.value) { policy.focus(); return "Choose which policy it belongs to."; }
      if (!name.value.trim()) { name.focus(); return "Give the document a name."; }
      pick.hold(true);
      const res = await addDocument({ policyId: policy.value, kind: kind.value, name: name.value.trim(), type, file, epoch });
      pick.hold(false);
      unsure ||= Boolean(res.unsure);
      // Back closes the form, but not an upload on its way: its result is still said.
      if (!pick.node.isConnected && authEpoch() === epoch) {
        // The same asset open again may show the upload as unfinished.
        if (location.hash === `#/desk/asset/${asset.id}` && !document.querySelector("dialog[open]")) go(location.hash);
        if (res.ok) window.House.toast(`${name.value.trim()} was added. The client can download it now.`);
        else window.House.notice({ title: `${name.value.trim()} ${res.unsure ? "may not have been added" : "was not added"}`, body: res.error });
      }
      return res.ok ? "" : res.error;
    },
  }).then((added) => ({ added, unsure }));
}
