// desk/views/documents.js — the files kept under an asset's policies, on the asset's desk
// page: add one, download it, remove it. The client sees each on their Documents page.
import { el } from "../../dom.js";
import { addDocument, authEpoch, clearRemoved, documentsState, ensureData, getUser, removeDocument } from "../../supabase.js";
import { DOC_KINDS, DOC_NAME_MAX, DOC_TYPES, documentProblem, kindLabel, typeOfFile } from "../../keep/logic/docfile.js";
import { isDemoAddress } from "../../keep/logic/auth-link.js";
import { inForce } from "../../keep/logic/analysis.js";
import { policyKind, policyStatusLabel } from "../../keep/logic/policies.js";
import { dialogField, formDialog } from "../../keep/views/dialogs.js";
import { documentButton } from "../../keep/views/shell.js";
import { fileBox } from "./file-box.js";
import { dateOf, dayText, pill, section } from "./shell.js";

const headOf = async (file) => new Uint8Array(await file.slice(0, 12).arrayBuffer().catch(() => new ArrayBuffer(0)));

// A policy by its line, with what tells it apart where the asset has another of that line,
// such as last year's.
function policyName(p, asset) {
  if (asset.policies.filter((q) => q.line === p.line).length < 2) return p.line;
  return [p.line, p.number, p.renewalInDays == null ? "" : `to ${dayText(p.renewalInDays)}`, policyStatusLabel(p)].filter(Boolean).join(" · ");
}

// null where there is nowhere to keep a document yet. `redraw` draws the page again.
export function documentsSection(asset, redraw) {
  const state = documentsState();
  if (state === "off" || !asset.policies.length) return null;
  if (state === "failed") return section("Documents", el("p", { text: "The documents couldn't be loaded. Reload the page to try again." }));
  clearRemoved(asset.policies.map((p) => p.id)); // nobody waits for it
  const demo = isDemoAddress(getUser().email); // read now: a save that fails empties the cache
  const add = el("button", { class: "btn", attrs: { type: "button" } }, [window.House.icon("plus"), el("span", { text: "Add a document" })]);
  add.addEventListener("click", async () => {
    const { added, unsure } = await addDialog(asset, add, demo);
    if ((added || unsure) && await after(redraw, added) && added) window.House.toast("Added. The client can download it now.");
  });
  const rows = asset.policies.flatMap((policy) => policy.documents.map((doc) => ({ doc, on: policyName(policy, asset) })));
  return section("Documents", [
    rows.length ? el("ul", { class: "d-list d-docs" }, rows.map((r) => el("li", {}, [
      el("div", {}, [el("b", { text: r.doc.name }), el("span", { class: "card-sub", text: about(r) })]),
      r.doc.filed ? null : pill("Upload not finished", "pill-warning"),
      el("div", { class: "d-docs__acts" }, [r.doc.filed ? documentButton(r.doc) : null, removeButton(r, redraw)]),
    ]))) : el("p", { text: "No documents yet." }),
    add,
  ], { sub: "Policies, declarations pages and ID cards the client can download." });
}

const about = ({ doc, on }) => [on, doc.name === kindLabel(doc.kind) ? "" : kindLabel(doc.kind), `Added ${dateOf(doc.at)}`].filter(Boolean).join(" · ");
// Draws what is stored now. True when it did.
async function after(redraw, saved = true) {
  try { await ensureData(); await redraw(); return true; } catch (e) {
    console.warn("documents: reload failed —", e && e.message);
    window.House.notice(saved ? { title: "Saved, but this page couldn't refresh", body: "Reload it to see the change. There is no need to do it again." }
      : { title: "This page couldn't refresh", body: "Reload it to see which documents are there now." });
    return false;
  }
}

function removeButton({ doc, on }, redraw) {
  const b = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": `Remove ${doc.name}`, title: `Remove ${doc.name}` } }, [window.House.icon("trash")]);
  b.addEventListener("click", async () => {
    const yes = await window.House.confirm({ title: `Delete ${doc.name}?`, body: `The client loses it from ${on} at once, and the file is deleted. This cannot be undone.`, confirm: "Delete permanently", kind: "delete", opener: b });
    if (!yes) return;
    const res = await removeDocument(doc);
    if (!res.ok && !res.stale) {
      if (await after(redraw, false)) window.House.notice({ title: `${doc.name} may not have been removed`, body: "No clear answer came back. If it is still in the list, try again." });
      return;
    }
    if (await after(redraw) && res.stale) window.House.toast(`${doc.name} was already removed.`);
  });
  return b;
}

function addDialog(asset, opener, demo) {
  const epoch = authEpoch();
  const policy = el("select", {}, asset.policies.map((p) => el("option", { attrs: { value: p.id }, text: policyName(p, asset) })));
  const rank = (p) => (inForce(p) ? 0 : ["ended", "exp"].includes(policyKind(p)) ? 2 : 1); // the one in force first, one that is over last
  policy.value = [...asset.policies].sort((a, b) => rank(a) - rank(b))[0].id;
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
    title: "Add a document", submit: "Add", busy: "Uploading…", opener,
    intro: demo ? "This is the demo login, which anyone can open. Use a made-up document, never a real client's." : "",
    body: [pick.node, asset.policies.length > 1 ? dialogField("Policy", policy) : null, dialogField("What it is", kind), dialogField("Name the client sees", name, { required: true })].filter(Boolean),
    save: async () => {
      const file = pick.file();
      if (!file) return "Choose a file.";
      if (!name.value.trim()) { name.focus(); return "Give the document a name."; }
      pick.hold(true);
      const res = await addDocument({ policyId: policy.value, kind: kind.value, name: name.value.trim(), type, file, epoch });
      pick.hold(false);
      unsure ||= Boolean(res.unsure);
      return res.ok ? "" : res.error;
    },
  }).then((added) => ({ added, unsure }));
}
