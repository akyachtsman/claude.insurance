// keep/views/conversation.js — one request, and what the client and the broker
// have written to each other on it (#/keep/conversation/:id). Also the two requests
// that start from a policy: a claim, and proof of insurance. The Broker desk shows the
// same messages (`messageThread`) in its own frame (js/desk/views/request.js).

import { el, mount } from "../../dom.js";
import { LIMIT, SLOW } from "../../wait.js";
import { icon } from "../../icons.js";
import {
  addEnhancementRequest, authEpoch, getEntities, getUser, recordsFailed,
  loadQuotes, loadRequestMessages, loadRequests, notifyEnhancement, sendMessage, watchRequests, viewing,
} from "../../supabase.js";
import {
  CONTEXT_MAX, FILE_TYPES, MESSAGE_MAX, REQUEST_KINDS, certificateRequest, claimRequest, stageInfo, statusDisplay, validateFile,
} from "../logic/requests.js";
import { isDemoAddress } from "../logic/auth-link.js";
import { policyRows } from "../logic/policies.js";
import { termOn } from "../logic/terms.js";
import { dialogField, formDialog } from "./dialogs.js";
import { backLink, failedBox, formError, openFile, page, renderGuard, requestStepper, saved, setButtonBusy, tellIfLeft } from "./shell.js";
import { quoteLinks } from "./quotes-view.js";

const ROLE = { client: "Client", broker: "Broker", underwriter: "Underwriter" };
const sentAt = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Redraws whenever a request or message changes, while this page and login last.
let stop = null;
export function keepLive(redraw) {
  if (stop) stop();
  const here = location.hash, epoch = authEpoch();
  const unwatch = watchRequests(() => { if (location.hash === here && authEpoch() === epoch) redraw(); });
  const leave = () => { if (location.hash !== here && stop === end) end(); };
  const end = () => { unwatch(); window.removeEventListener("hashchange", leave); stop = null; };
  window.addEventListener("hashchange", leave);
  stop = end;
}

// `read`, then `draw` what it answered. Two reads can finish in either order, so an
// answer that a later read has overtaken is dropped.
export function newestOnly(read, draw) {
  let turn = 0;
  return async () => {
    const mine = ++turn;
    const got = await read();
    if (mine === turn) draw(got);
  };
}

export async function renderKeepConversation(id) {
  const current = renderGuard();
  const [{ ok, requests }, first, { sets }] = await Promise.all([loadRequests(), loadRequestMessages(id), loadQuotes()]);
  if (!current()) return;
  if (!ok) {
    mount(page("requests", [backLink("#/keep/requests", "my requests"), el("h1", { class: "k-h1", text: "Request" }), failedBox("This request", () => renderKeepConversation(id))], { read: true }));
    return;
  }
  let request = requests.find((r) => r.id === id);
  if (!request) {
    mount(page("requests", [backLink("#/keep/requests", "my requests"), el("h1", { class: "k-h1", text: "Request not found" })], { read: true }));
    return;
  }

  const head = el("div"), quotes = el("div");
  const showQuotes = (all) => quotes.replaceChildren(quoteLinks(all.filter((s) => s.requestId === id)) || "");
  const refresh = newestOnly(() => Promise.all([loadRequests(), loadRequestMessages(id), loadQuotes()]), ([{ requests: rs }, ms, qs]) => {
    if (!current()) return;
    request = rs.find((r) => r.id === id) || request;
    head.replaceChildren(summary(request));
    if (qs.ok) showQuotes(qs.sets);
    thread.draw(ms);
  });
  head.append(summary(request));
  showQuotes(sets);
  const thread = messageThread(request, first, refresh);
  mount(page("requests", [backLink("#/keep/requests", "my requests"), head, quotes, ...thread.nodes], { read: true }));
  keepLive(refresh);
}

// The messages on a request, oldest first, and the box to write the next one.
// `draw` shows a newer list and leaves what is being typed alone; one that could not be
// read leaves the messages already here.
export function messageThread(request, messages, onSent) {
  const list = el("ol", { class: "k-msgs", attrs: { "aria-label": "Messages" } });
  const said = el("p", { class: "visually-hidden", attrs: { role: "status" } });
  let shown = 0, read = null;
  function draw(rows) {
    if (rows) read = rows;
    const entries = [{ mine: getUser()?.role === "client", role: "client", body: request.message, at: null }, ...(read || [])];
    list.replaceChildren(...entries.map(bubble));
    if (!rows) list.append(el("li", { class: "k-msgs__note", text: `${read ? "Newer messages" : "The replies"} couldn't be loaded. Reload the page to try again.` }));
    const last = entries[entries.length - 1];
    if (shown && entries.length > shown && !last.mine) said.textContent = `New message from the ${last.role}`;
    shown = entries.length;
  }
  draw(messages);
  return { nodes: [list, said, composer(request.id, onSent)], draw };
}

// The request itself: what it is and where it has got to.
function summary(r) {
  const st = statusDisplay(r.status, r.kind);
  return el("div", { class: "k-reqcard" }, [
    el("div", {}, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: r.subject }),
        el("p", { class: "k-sub", text: [REQUEST_KINDS[r.kind].name, r.context].filter(Boolean).join(" · ") }),
      ]),
      el("span", { class: `k-pill ${st.cls}` }, [icon(st.icon, { size: 15 }), el("span", { text: st.label })]),
    ]),
    requestStepper(r.status, r.kind),
    el("p", { class: "k-reqcard__stage", text: stageInfo(r.status, r.kind).wait }),
  ]);
}

function bubble(m) {
  const body = [el("p", { class: "k-msg__who" }, [
    el("strong", { text: m.mine ? "You" : ROLE[m.role] }),
    m.at ? el("time", { attrs: { datetime: m.at }, text: sentAt(m.at) }) : null,
  ])];
  if (m.body) body.push(el("p", { class: "k-msg__body", text: m.body }));
  if (m.filePath) {
    const open = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [window.House.icon("download"), el("span", { text: m.fileName })]);
    open.addEventListener("click", () => openFile(m, open));
    body.push(open);
  }
  return el("li", { class: `k-msg${m.mine ? " is-mine" : ""}` }, body);
}

function composer(requestId, done) {
  const epoch = authEpoch();
  // Anyone can sign in to the demo, so the database keeps no file from it.
  const demo = isDemoAddress(getUser().email);
  const text = el("textarea", { class: "input", attrs: { id: "msg-text", rows: "3", maxlength: String(MESSAGE_MAX) } });
  const picker = el("input", { class: "visually-hidden", attrs: { type: "file", id: "msg-file", accept: FILE_TYPES.join(",") } });
  const chosen = el("span", { class: "k-compose__file" });
  const clear = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Remove the file", title: "Remove the file", hidden: "" } }, [window.House.icon("x")]);
  const error = formError();
  const send = el("button", { class: "btn btn-primary", attrs: { type: "submit" } }, [el("span", { text: "Send" })]);
  // Held here while it is chosen: a browser may answer `picker.files` with a new object the
  // next time, and sendMessage knows a file it has already uploaded by its object.
  let file = null;
  const showFile = () => {
    file = picker.files[0] || null;
    chosen.textContent = file ? file.name : "";
    clear.hidden = !file;
  };
  picker.addEventListener("change", () => {
    const v = picker.files[0] ? validateFile(picker.files[0]) : { ok: true };
    error.textContent = v.ok ? "" : v.error;
    if (!v.ok) picker.value = "";
    showFile();
  });
  clear.addEventListener("click", () => { picker.value = ""; showFile(); picker.focus(); });

  const form = el("form", { class: "k-compose", attrs: { novalidate: "novalidate" } }, [
    el("label", { class: "label", attrs: { for: "msg-text" }, text: "Write a message" }),
    text,
    el("div", { class: "k-compose__row" }, [
      ...(demo ? [el("span", { class: "k-hint", text: "The demo can't take files." })]
        : [picker, el("label", { class: "btn btn-secondary", attrs: { for: "msg-file" }, text: "Attach a PDF or photo" }), chosen, clear]), send,
    ]),
    error,
  ]);
  let newest = 0;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (send.disabled) return;
    error.textContent = "";
    if (!text.value.trim() && !file) { error.textContent = demo ? "Write a message." : "Write a message or attach a file."; text.focus(); return; }
    const press = ++newest;
    const ready = setButtonBusy(send, "Sending…", { seconds: file ? SLOW : LIMIT });
    // What is being sent can't be changed until it has gone, or has failed.
    const hold = (on) => { text.readOnly = on; picker.disabled = on; clear.disabled = on; };
    hold(true);
    const res = await sendMessage(requestId, { body: text.value, file, epoch });
    // Sent again since, with no answer in time: that press has the form, this one only the list.
    if (press !== newest) { if (res.ok) await done(); return; }
    hold(false);
    ready();
    if (!res.ok) { error.textContent = res.error; return; }
    text.value = "";
    picker.value = "";
    showFile();
    await done();
    text.focus();
  });
  return form;
}

const policies = () => policyRows(getEntities());

// ── Requests that start from a policy ───────────────────────────────────────
function policySelect(policyId) {
  const select = el("select", {}, policies().map(({ policy, asset }) =>
    el("option", { attrs: { value: policy.id }, text: `${policy.line}, ${asset.name}` })));
  if (policyId) select.value = policyId;
  return select;
}

// `epoch` is the login the dialog was opened under (addEnhancementRequest). `day` files it
// under the term the policy was in then.
async function startRequest(built, policyId, epoch, day) {
  if (!built.ok) return built.error;
  const row = policies().find((r) => r.policy.id === policyId);
  const from = location.hash, here = () => location.hash === from && authEpoch() === epoch;
  const res = await addEnhancementRequest({ ...built.request, policyId: row && day ? termOn(row.policy, day).id : policyId, assetId: row?.asset.id, entityId: row?.entity.id,
    context: row ? `${row.policy.line} · ${row.asset.name}`.slice(0, CONTEXT_MAX) : null, epoch });
  if (!res.ok) {
    tellIfLeft(here, epoch, `Your request was not sent. ${res.error || "Please try again."}`);
    return res.error || "Your request couldn't be sent. Please try again.";
  }
  await notifyEnhancement(res.id, "requested");
  saved(here, epoch, `#/keep/conversation/${res.id}`, "Sent to your broker.");
  return "";
}
const lineOf = (policyId) => policies().find((r) => r.policy.id === policyId)?.policy.line;

export function openClaim(policyId, opener) {
  const epoch = authEpoch();
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  const policy = policySelect(policyId);
  const date = el("input", { attrs: { type: "date", max: today } });
  const what = el("textarea", { attrs: { rows: "5", maxlength: "3900" } });
  formDialog({
    title: "Report a claim", opener, submit: "Send to your broker",
    intro: `If anyone is hurt or in danger, call 911 first.${isDemoAddress(getUser().email) ? "" : " You can add photos and papers on the next page."}`,
    body: [dialogField("Policy", policy, { required: true }), dialogField("Day it happened", date, { required: true }), dialogField("What happened", what, { required: true })],
    save: () => startRequest(claimRequest({ policyLine: lineOf(policy.value), date: date.value, today, what: what.value }), policy.value, epoch, date.value),
  });
}

export function openCertificate(policyId, opener) {
  const epoch = authEpoch();
  const policy = policySelect(policyId);
  const holder = el("input", { attrs: { type: "text", maxlength: "150", placeholder: "First Bank" } });
  const address = el("input", { attrs: { type: "text", maxlength: "300" } });
  const note = el("textarea", { attrs: { rows: "3", maxlength: "2000" } });
  formDialog({
    title: "Get proof of insurance", opener, submit: "Send to your broker",
    intro: "A lender, a landlord or a customer may ask for a certificate or an ID card. Your broker prepares it and sends the file here.",
    body: [dialogField("Policy", policy, { required: true }), dialogField("Who needs it", holder, { required: true }), dialogField("Their address", address), dialogField("Anything it must say", note)],
    save: () => startRequest(certificateRequest({ holder: holder.value, address: address.value, note: note.value }), policy.value, epoch),
  });
}

// The buttons for both, for the policy page and the list of requests.
export function claimAndProofButtons(policyId) {
  if (viewing() || getUser()?.role !== "client") return [];
  if (recordsFailed()) return [el("p", { class: "k-note", text: "Your policies couldn't be loaded, so a claim or a proof of insurance can't be started here. Reload the page to try again." })];
  if (!policies().length) return [];
  const button = (text, open) => {
    const b = el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text });
    b.addEventListener("click", () => open(policyId, b));
    return b;
  };
  return [button("Report a claim", openClaim), button("Get proof of insurance", openCertificate)];
}
