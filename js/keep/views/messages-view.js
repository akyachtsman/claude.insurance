// keep/views/messages-view.js — messages the broker starts (#/keep/messages),
// the notice about new ones on the home page, and the client's choice of which
// kinds to get (Account). The conversation about a request is not here.
import { draft, el, mount } from "../../dom.js";
import { noAnswer, timeLimit } from "../../wait.js";
import { icon } from "../../icons.js";
import { authEpoch, getUnread, loadMessages, loadOutreachPrefs, markMessagesRead, saveOutreachPref } from "../../supabase.js";
import { longDay } from "../logic/format.js";
import { brokerName, detailGroup, ilink, originBackRow, page, refocus, renderGuard } from "./shell.js";

function replyHref(m) {
  const q = new URLSearchParams({ message: `About your message "${m.subject}":\n\n` });
  if (m.assetId) q.set("asset", m.assetId);
  return `#/keep/request?${q}`;
}

function messageCard(m) {
  return el("article", { class: "k-upd", attrs: { "data-message": m.id } }, [
    el("p", { class: "k-upd__for" }, [
      m.readAt ? null : el("span", { class: "pill pill-info", text: "New" }),
      el("span", { text: `${m.readAt ? "" : " "}${longDay(m.at)}` }),
      m.assetId && m.assetName ? el("span", {}, [el("span", { text: " · " }), ilink(`#/keep/asset/${encodeURIComponent(m.assetId)}`, m.assetName)]) : null,
    ]),
    el("h2", { class: "k-msg__t", text: m.subject }),
    el("p", { class: "k-msg__body", text: m.body }),
    el("div", { class: "k-btn-row" }, [el("a", { class: "btn", attrs: { href: replyHref(m), "aria-label": `Reply about ${m.subject}` } }, [el("span", { text: "Reply" })])]),
  ]);
}

export async function renderKeepMessages() {
  const current = renderGuard(), byItself = Boolean(draft);
  const { ok, messages } = await loadMessages();
  if (!current()) return;
  mount(page("messages", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Messages" }),
    el("p", { class: "k-sub", text: `What ${brokerName()} has written to you.` }),
    ok ? null : el("div", { class: "k-empty", text: "Your messages couldn't be loaded. Please reload the page." }),
    ok && !messages.length ? el("div", { class: "k-empty", text: "No messages yet." }) : null,
    messages.length ? el("div", { class: "k-list" }, messages.map(messageCard)) : null,
    el("p", { class: "k-note" }, [el("span", { text: "Choose which kinds you get in " }), ilink("#/keep/account", "Account settings"), el("span", { text: "." })]),
  ].filter(Boolean), { read: true }));
  // Opening the page is reading them; one that comes in while it is open is read on the next
  // visit. The "New" marks stay until the next visit.
  if (!byItself) markMessagesRead(messages.filter((m) => !m.readAt).map((m) => m.id));
}

// Above the home page's lists, only while something is unread.
export function newMessages() {
  const unread = getUnread();
  if (!unread.length) return null;
  const n = unread.length;
  return el("a", { class: "k-newmsg", attrs: { href: "#/keep/messages" } }, [
    icon("mail", { size: 20 }),
    el("span", {}, [
      el("b", { text: `${n} new message${n === 1 ? "" : "s"} from ${brokerName()}` }),
      el("span", { text: n === 1 ? unread[0].subject : `Latest: ${unread[0].subject}` }),
    ]),
  ]);
}

const KINDS = [
  ["reviews", "Coverage reviews", "When something you own is missing cover or has too little."],
  ["offers", "Offers", "Optional cover that may suit what you own."],
  ["updates", "Insurance updates", "What is changing in insurance."],
];

function prefSwitch([kind, title, text], prefs, epoch) {
  const label = el("span", { class: "k-switch__label" });
  const btn = el("button", { class: "k-switch", attrs: { type: "button", role: "switch", "aria-label": title } }, [el("span", { class: "k-switch__track" }), label]);
  const note = el("div", { class: "k-setrow__s", attrs: { role: "status" } });
  const show = () => {
    btn.classList.toggle("on", prefs[kind]);
    btn.setAttribute("aria-checked", String(prefs[kind]));
    label.textContent = prefs[kind] ? "On" : "Off";
  };
  let newest = 0; // with no answer in time it can be pressed again, and the last press counts
  btn.addEventListener("click", async () => {
    const want = !prefs[kind], press = ++newest;
    prefs[kind] = want; // it moves at once, and back if it could not be saved
    show();
    btn.disabled = true;
    note.textContent = "Saving…";
    const stop = timeLimit(() => { btn.disabled = false; note.textContent = noAnswer("Saving…"); refocus(btn); });
    const { ok } = await saveOutreachPref(kind, want, epoch);
    stop();
    if (press !== newest) return;
    btn.disabled = false;
    if (!ok) prefs[kind] = !want;
    note.textContent = ok ? "" : "This wasn't saved. Please try again.";
    show();
    refocus(btn);
  });
  show();
  return el("div", { class: "k-setrow" }, [el("div", {}, [el("div", { class: "k-setrow__t", text: title }), el("div", { class: "k-setrow__s", text }), note]), btn]);
}

// The Account page's group. It says so when the choices can't be read: a switch
// shown in the wrong position would be worse than none.
export function outreachSettings() {
  const epoch = authEpoch();
  const box = el("div", {}, [el("p", { class: "k-setnote", text: "Loading…" })]);
  loadOutreachPrefs().then((prefs) => {
    box.replaceChildren(...(prefs ? KINDS.map((k) => prefSwitch(k, prefs, epoch))
      : [el("p", { class: "k-setnote", text: "Your choices couldn't be loaded. Please reload the page." })]));
  });
  return detailGroup("mail", `Messages from ${brokerName()}`, [
    box,
    el("p", { class: "k-setnote", text: "Notices about a policy you already have, such as one that is ending, always reach you." }),
  ]);
}
