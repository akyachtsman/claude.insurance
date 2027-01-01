// desk/views/outreach-write.js — one message to many clients: pick the message,
// write the shared parts, pick who gets it, send. Each client gets their own copy
// in their account, with their name and the items about what they hold.
import { el, labelled } from "../../dom.js";
import { timeLimit } from "../../wait.js";
import { redirect } from "../../main.js";
import { getBriefings, getOutreachMessages } from "../../content.js";
import { authEpoch, getEntities, getUser, loadClients, loadMessages, refreshData, sendToClient } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { issuesFor } from "../../keep/logic/briefings.js";
import { alsoSays, ownRows, waitsWhile } from "../../live.js";
import { stillSo } from "../../keep/views/shell.js";
import { SUBJECT_MAX, everyoneMessages, fill, personal, recipients, repick, sharedBlanks } from "../logic/messages.js";
import { dateOf, deskPage, loadFailed, noClients, section, selectField, viewState } from "./shell.js";
import { isOld } from "./storms.js";

// `?storm=1` is a message about one weather warning, handed over by Storm watch
// (storms.js): only the clients inside it are listed, and {items} is what each has there.
export async function renderWrite(params, alive) {
  const storm = params.get("storm") ? viewState("storm-letter", {}).letter : null;
  // Reloaded, or read a while ago: ask again who is inside.
  if (params.get("storm") && (!storm || isOld(storm))) { redirect("#/desk/storms"); return; }
  const [library, briefings, { ok: clientsOk, shared, clients }, sent, tree] = await Promise.all([
    getOutreachMessages().catch(() => null), getBriefings().catch(() => null), loadClients(), loadMessages(), refreshData(),
  ]);
  if (!alive()) return;
  const page = {
    active: "outreach", back: { href: "#/desk/outreach", label: "Outreach" },
    title: storm ? `Write to clients inside the ${storm.event}` : "Write to all clients",
    sub: "One message, sent to each client's account with their own name on it.",
  };
  if (!library || !briefings || !clientsOk || !sent.ok || !tree.ok) { deskPage(page, [loadFailed(() => renderWrite(params, alive))]); return; }
  if (!clients.length) {
    deskPage(page, [noClients("Client records", shared, "You can then write to every client from here.")]);
    return;
  }

  const epoch = authEpoch();
  const entities = getEntities();
  const choices = everyoneMessages(library);
  const listed = storm ? clients.filter((c) => storm.only.has(c.id)) : clients;
  const types = [...new Set(entities.flatMap((e) => (e.assets || []).map((a) => a.type)))];
  const [issue] = issuesFor(briefings, []);
  const st = { message: choices.find((m) => m.id === (storm ? "special" : params.get("message"))) || choices[0], type: "", picked: new Set(), had: new Set(), held: new Set(), busy: false };

  const subject = el("input", { class: "input", attrs: { id: "w-subject", type: "text", maxlength: String(SUBJECT_MAX) } });
  const body = el("textarea", { class: "input d-body", attrs: { id: "w-body", rows: "14", maxlength: "3500" } });
  const blanks = el("p", { class: "d-blanks" });
  const unchecked = el("div", { class: "banner d-banner", attrs: { role: "note" }, text: "No broker has checked this update yet. Read it against its sources before you send it." });
  const list = el("div", { class: "d-pick" });
  const preview = el("div", {});
  const status = el("div", { class: "d-sendlog", attrs: { role: "status", "aria-live": "polite" } });
  const label = el("span", { text: "" });
  const send = el("button", { class: "btn btn-primary", attrs: { type: "button" }, on: { click: sendAll } }, [label]);

  const wordsIn = (field, client, assets) => personal(field.value.trim(), client,
    storm ? { mine: storm.only.get(client.id).map((title) => ({ title })) } : issuesFor(briefings, assets)[0]);
  // A name can take a subject past the limit the field holds it to.
  const subjectFor = (client, assets) => wordsIn(subject, client, assets).slice(0, SUBJECT_MAX);
  const who = () => recipients(subjectFor,
    { clients: listed, entities, messages: sent.messages, campaign: st.message.id, type: st.type });
  const wordsFor = (r) => ({ subject: subjectFor(r.client, r.assets), body: wordsIn(body, r.client, r.assets) });

  // Only the first is previewed.
  alsoSays(send, () => who().filter((r) => !r.nameless).map((r) => Object.values(wordsFor(r)).join("\n")).join("\n"));

  function choose() {
    const shared = { broker: getUser().name, issue: issue ? issue.title : "" };
    const words = storm || st.message;
    subject.value = fill(words.subject, shared);
    body.value = fill(words.body, shared);
    unchecked.hidden = st.message.id !== "briefing" || Boolean(issue && issue.reviewedBy);
    pickAll();
  }
  // Everyone who can be written to and has not just had the same message.
  const usual = (rows) => new Set(rows.filter((r) => !r.nameless && !r.sent).map((r) => r.client.id));
  function pickAll() {
    const rows = who();
    st.picked = usual(rows);
    st.had = new Set(rows.filter((r) => r.sent).map((r) => r.client.id));
    st.held = new Set();
    draw();
  }
  function draw() {
    const rows = who();
    repick(rows, st);
    const left = sharedBlanks(`${subject.value}\n${body.value}`);
    blanks.hidden = !left.length;
    blanks.textContent = left.length ? `Fill in before sending: ${left.map((b) => `{${b}}`).join(", ")}` : "";
    list.replaceChildren(...rows.map((r) => {
      const box = el("input", { attrs: { type: "checkbox" }, on: { change: () => { st.held.delete(r.client.id); st.picked[box.checked ? "add" : "delete"](r.client.id); drawPicked(rows); } } });
      box.checked = st.picked.has(r.client.id);
      box.disabled = r.nameless;
      const note = r.nameless ? "No name on file" : r.sent ? `Sent on ${dateOf(r.sent)}` : "";
      return el("label", { class: "d-pick__row" }, [box, el("span", { text: r.client.name }), note ? el("span", { class: "card-sub", text: note }) : null]);
    }), rows.length ? "" : el("p", { class: "card-sub", text: "No client holds one." }));
    drawPicked(rows);
  }
  function drawPicked(rows) {
    const chosen = rows.filter((r) => st.picked.has(r.client.id));
    label.textContent = st.busy ? "Sending…" : `Send to ${chosen.length} client${chosen.length === 1 ? "" : "s"}`;
    send.setAttribute("aria-busy", String(Boolean(st.busy)));
    send.disabled = st.busy || !chosen.length;
    const first = chosen[0] || rows.find((r) => !r.nameless);
    const words = first && wordsFor(first);
    preview.replaceChildren(...(words ? [
      el("p", { class: "card-sub", text: `As ${first.client.name} will see it` }), el("h3", { text: words.subject }), el("p", { class: "d-msg__body", text: words.body }),
    ] : []));
  }

  // → its answer, or null when none came in time
  const inTime = (answer) => new Promise((resolve, reject) => {
    const stop = timeLimit(() => resolve(null));
    answer.then(resolve, reject).finally(stop);
  });
  async function sendAll() {
    const chosen = who().filter((r) => st.picked.has(r.client.id));
    const say = (text) => status.replaceChildren(el("p", { text }));
    if (sharedBlanks(`${subject.value}\n${body.value}`).length) { say("Fill in the blanks first."); return; }
    if (!subject.value.trim() || !body.value.trim()) { say("Write a subject and a message first."); return; }
    if (storm && isOld(storm)) {
      status.replaceChildren(el("p", {}, [el("span", { text: "The warning was read a while ago and may be over. " }), el("a", { attrs: { href: "#/desk/storms" }, text: "Check who is inside it now" })]));
      return;
    }
    const count = `${chosen.length} client${chosen.length === 1 ? "" : "s"}`;
    if (!(await window.House.confirm({
      title: `Send this to ${count}?`, body: "Each will see it the next time they sign in. It cannot be taken back.", confirm: "Send", kind: "primary", opener: send,
    })) || !(await stillSo(send, "nothing was sent"))) return;
    st.busy = true; drawPicked(who());
    // The words are fixed now: typing while it runs must not change what the rest get.
    const campaign = st.message.id;
    const letters = chosen.map((r) => ({ r, words: wordsFor(r) }));
    const refused = [], failed = [], mine = [];
    let unanswered = null;
    let done = 0;
    for (const { r, words } of letters) {
      say(`Sending ${done + refused.length + failed.length + 1} of ${letters.length}…`);
      const answer = sendToClient({ clientId: r.client.id, asset: null, campaign, ...words, epoch });
      const res = await inTime(answer);
      if (!alive()) return;
      // The rest are not tried on a connection that does not answer. This one may have it.
      if (!res) { unanswered = { r, answer }; st.picked.delete(r.client.id); break; }
      if (res.ok) { done += 1; mine.push(res.message.id); sent.messages.push(res.message); st.picked.delete(r.client.id); }
      else if (res.refused) { refused.push(r.client.name); st.picked.delete(r.client.id); }
      else failed.push(r.client.name);
    }
    st.busy = false;
    draw();
    status.replaceChildren(...[
      `Sent to ${done} of ${count}.`,
      refused.length ? `Not sent, because they chose not to get this kind of message: ${refused.join(", ")}.` : "",
      failed.length ? `Could not be sent, and still picked so you can try again: ${failed.join(", ")}.` : "",
      unanswered ? `No answer came for ${unanswered.r.client.name}. They may still have it: reload this page to check before you send it to them again.` : "",
      unanswered && done + refused.length + failed.length + 1 < letters.length ? "The others were not sent, and are still picked." : "",
    ].filter(Boolean).map((text) => el("p", { text })));
    if (done) ownRows("outreach_messages", mine);
    if (!unanswered) return;
    const { r, answer } = unanswered, res = await answer;
    if (!alive()) return;
    if (res.ok) { sent.messages.push(res.message); ownRows("outreach_messages", [...mine, res.message.id]); }
    else if (!res.refused && !st.busy) st.picked.add(r.client.id);
    if (!st.busy) draw();
    status.append(el("p", { text: res.ok ? `${r.client.name} has it after all.` : res.refused ? `${r.client.name} was not sent it: they chose not to get this kind of message.` : `${r.client.name} was not sent it. You can try again.` }));
  }

  subject.addEventListener("input", draw);
  body.addEventListener("input", draw);
  choose();
  deskPage(page, [
    storm ? null : el("div", { class: "toolbar d-toolbar" }, [
      selectField("Message", choices.map((m) => [m.id, m.name]), st.message.id, (id) => { st.message = choices.find((m) => m.id === id); status.replaceChildren(); choose(); }),
      selectField("Clients who hold", [["", "Any asset"], ...types.map((t) => [t, assetMeta(t).label])], "", (t) => { st.type = t; pickAll(); }),
    ]),
    el("div", { class: "grid d-two" }, [
      section("Message", [
        unchecked,
        labelled("Subject", subject),
        labelled("Message", body),
        blanks,
      ], { sub: "Leave {first_name} and {items} as they are: each client gets their own." }),
      el("div", { class: "d-stack" }, [
        section("Who gets it", [list, el("div", { class: "d-req__acts" }, [send]), status],
          { sub: "A client who has turned off this kind of message is not sent it." }),
        section("Preview", [preview]),
      ]),
    ]),
  ]);
  // Ticks that drawing the page again would undo, a letter still without an answer among them.
  waitsWhile(() => { const all = usual(who()); return all.size !== st.picked.size || [...all].some((id) => !st.picked.has(id)); });
}
