// desk/views/outreach.js — reaching out to clients: who to contact and about
// what, the message written for each, the message library, the minimum standard,
// and the insurance updates clients see. Writing to many clients at once is
// outreach-write.js. A message is sent into the client's account, where they read
// it when they next sign in; nothing is emailed.
import { el } from "../../dom.js";
import { getBriefings, getOutreachMessages } from "../../content.js";
import { authEpoch, fetchRules, getEntities, getUser, loadClients, loadDecisions, loadMessages, loadRequests, refreshData, saveDecisions, sendToClient } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { issueDate, issuesFor } from "../../keep/logic/briefings.js";
import { standardRows } from "../../keep/logic/standards.js";
import { EXAMPLE, MESSAGE_KINDS, blanksIn, fill, messagesByKind } from "../logic/messages.js";
import { JOB_FILTERS, draftFor, filterJobs, outreachJobs, ownSubject, settleRows } from "../logic/outreach.js";
import { renderWrite } from "./outreach-write.js";
import { dataTable, dateOf, dayText, deskPage, emptyState, facts, loadFailed, pill, rowLink, section, selectField, viewState } from "./shell.js";

const HOME = "#/desk/outreach";
const BACK = { href: HOME, label: "Outreach" };
const GROUP_PILL = { missing: ["Missing cover", "pill-danger"], fix: ["Needs fixing", "pill-warning"], consider: ["Worth offering", "pill-info"] };
const SETTLED = { declined: "Client declined", dismissed: "Not needed" };
const jobPill = (j) => (j.state === "settled" ? pill(SETTLED[j.decision.decision])
  : j.state === "asked" ? pill("Client asked")
    : j.state === "sent" ? pill(j.sent.readAt ? "Sent, read" : "Sent, not read", j.sent.readAt ? "pill-success" : "") : pill(...GROUP_PILL[j.group]));
const draftHref = (j) => `${HOME}/draft?asset=${encodeURIComponent(j.asset.id)}&about=${encodeURIComponent(j.id)}${j.decision ? "&settled=1" : ""}`;

export function renderOutreach(sub, params, alive) {
  if (sub === "draft") return renderDraft(params, alive);
  if (sub === "messages") return renderMessages(alive);
  if (sub === "write") return renderWrite(params, alive);
  if (sub === "standard") return renderStandard(alive);
  if (sub === "updates") return renderUpdates(alive);
  return renderJobs(alive);
}

const DRAFT = () => ({ broker: getUser().name, dateOf: dayText });

async function loadJobs() {
  const [library, { ok: clientsOk, clients }, { ok: requestsOk, requests }, settings, tree, sent, settled] = await Promise.all([
    getOutreachMessages().catch((e) => { console.warn("messages failed to load —", e.message); return null; }),
    loadClients(), loadRequests(), fetchRules(), refreshData(), loadMessages(), loadDecisions(),
  ]);
  const messages = new Map(((library && library.campaigns) || []).map((m) => [m.id, m]));
  return {
    ok: Boolean(library) && clientsOk && requestsOk && tree.ok && sent.ok && settled.ok, clients, messages, sent: sent.messages,
    jobs: outreachJobs({
      entities: getEntities(), clients, requests, settings, messages: sent.messages, decisions: settled.decisions,
      subjectOf: (job) => { const m = messages.get(job.messageId); return m ? ownSubject(job, m, DRAFT()) : ""; },
    }),
  };
}

// ── Who to contact ───────────────────────────────────────────────────────────
async function renderJobs(alive) {
  const d = await loadJobs();
  if (!alive()) return;
  const link = (to, text) => el("a", { class: "btn", attrs: { href: `${HOME}/${to}` } }, [el("span", { text })]);
  const page = {
    active: "outreach", title: "Outreach", sub: "Who to contact, about what, with the message already written.",
    actions: [link("write", "Write to all clients"), link("messages", "Message library"), link("standard", "Minimum standard"), link("updates", "Insurance updates")],
  };
  if (!d.ok) { deskPage(page, [loadFailed(() => renderJobs(alive))]); return; }
  if (!d.clients.length) {
    deskPage(page, [emptyState({
      title: "Client records are not shared with the desk yet.",
      text: "Once the brokerage is given access, every client who needs a message is listed here. The messages, the standard and the updates are ready to read now.",
    })]);
    return;
  }
  const st = viewState("outreach", { filter: "", clientId: "" });
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const count = el("p", { class: "card-sub" });
  const tiles = JOB_FILTERS.map((f) => {
    const btn = el("button", { class: "card d-stat", attrs: { type: "button" }, on: { click: () => { st.filter = st.filter === f.key ? "" : f.key; draw(); } } }, [
      el("b", { class: "d-stat__n", text: String(d.jobs.filter(f.test).length) }), el("span", { class: "card-title", text: f.label }),
    ]);
    return { key: f.key, btn };
  });

  function draw() {
    for (const t of tiles) t.btn.setAttribute("aria-pressed", String(st.filter === t.key));
    const shown = filterJobs(d.jobs, st);
    count.textContent = `${shown.length} of ${d.jobs.length} messages to consider, most urgent first`;
    results.replaceChildren(shown.length ? dataTable([
      { label: "About", sort: (j) => j.title, cell: (j) => rowLink(draftHref(j), j.title) },
      { label: "Client", sort: (j) => j.client.name, cell: (j) => j.client.name },
      { label: "Asset", sort: (j) => j.asset.name, cell: (j) => el("div", {}, [el("div", { text: j.asset.name }), el("div", { class: "card-sub", text: assetMeta(j.asset.type).label })]) },
      { label: "Why", cell: jobPill },
      { label: "Message", sort: (j) => d.messages.get(j.messageId)?.name, cell: (j) => d.messages.get(j.messageId)?.name || "" },
    ], shown, "Clients to contact") : d.jobs.length
      ? emptyState({ title: "Nothing matches.", text: "Try a different filter or client.", action: { label: "Clear filters", onClick: () => { Object.assign(st, { filter: "", clientId: "" }); renderJobs(alive); } } })
      : emptyState({ title: "No one needs a message.", text: "Every client asset meets the minimum standard." }));
  }
  draw();
  deskPage(page, [
    el("div", { class: "d-stats d-stats--six", attrs: { role: "group", "aria-label": "Show only" } }, tiles.map((t) => t.btn)),
    el("div", { class: "toolbar d-toolbar" }, [
      selectField("Client", [["", "All clients"], ...d.clients.map((c) => [c.id, c.name])], st.clientId, (v) => { st.clientId = v; draw(); }),
    ]),
    count, results,
  ]);
}

// ── One message, ready to copy ───────────────────────────────────────────────
async function copyText(text, field) {
  try { await navigator.clipboard.writeText(text); return true; } catch { field.focus(); field.select(); return false; }
}

async function renderDraft(params, alive) {
  const d = await loadJobs();
  if (!alive()) return;
  const page = { active: "outreach", back: BACK };
  if (!d.ok) { deskPage({ ...page, title: "Message" }, [loadFailed(() => renderDraft(params, alive))]); return; }
  // A line can be half settled: the client turned down one of the covers it stands
  // for. Just after settling or reopening, only the other half may be left.
  const same = d.jobs.filter((j) => j.asset.id === params.get("asset") && j.id === params.get("about"));
  const job = same.find((j) => Boolean(j.decision) === params.has("settled")) || same[0];
  const message = job && d.messages.get(job.messageId);
  if (!message) {
    deskPage({ ...page, title: "Nothing to send" }, [emptyState({ title: "This no longer needs a message.", text: "The cover may have been fixed, or the asset removed." })]);
    return;
  }
  const epoch = authEpoch();
  const draft = draftFor(job, message, DRAFT());
  const subject = el("input", { class: "input", attrs: { id: "d-subject", type: "text", maxlength: "200" } });
  const body = el("textarea", { class: "input d-body", attrs: { id: "d-body", rows: "14", maxlength: "4000" } });
  subject.value = draft.subject;
  body.value = draft.body;
  const fixed = Boolean(ownSubject(job, message, DRAFT())) && !blanksIn(draft.subject).length;
  subject.readOnly = fixed;
  const status = el("p", { class: "card-sub", attrs: { role: "status", "aria-live": "polite" } });
  const blanks = el("p", { class: "d-blanks" });
  const missing = () => blanksIn(`${subject.value}\n${body.value}`);
  const check = () => {
    const left = missing();
    blanks.hidden = !left.length;
    blanks.textContent = left.length ? `Fill in before sending: ${left.map((b) => `{${b}}`).join(", ")}` : "";
  };
  for (const f of [subject, body]) f.addEventListener("input", () => { check(); status.textContent = ""; });
  check();
  const button = (cls, label, onClick) => el("button", { class: cls, attrs: { type: "button" }, on: { click: onClick } }, [el("span", { text: label })]);
  const copy = (label, field, done) => button("btn", label, async () => {
    status.textContent = (await copyText(field.value, field)) ? done : "Your browser did not allow copying. The text is selected: copy it from there.";
  });
  const kind = MESSAGE_KINDS[message.kind];

  const send = button("btn btn-primary", "Send to their account", async () => {
    const words = { subject: subject.value.trim(), body: body.value.trim() };
    if (missing().length) { status.textContent = "Fill in the blanks first."; return; }
    if (!words.subject || !words.body) { status.textContent = "Write a subject and a message first."; return; }
    if (!(await window.House.confirm({
      title: `Send this to ${job.client.name}?`, body: "They will see it the next time they sign in. It cannot be taken back.", confirm: "Send", kind: "primary", opener: send,
    }))) return;
    send.disabled = true;
    status.textContent = "Sending…";
    const res = await sendToClient({ clientId: job.client.id, asset: job.asset, campaign: message.id, ...words, epoch });
    if (!alive()) return;
    if (res.ok) return renderDraft(params, alive);
    send.disabled = false;
    status.textContent = res.refused ? `Not sent. ${job.client.name} has chosen not to get this kind of message.` : res.error;
  });

  // Settling a line records it for good; raising it again adds to the record.
  const settleStatus = el("p", { class: "card-sub", attrs: { role: "status", "aria-live": "polite" } });
  const settle = async (btn, decision, reason) => {
    btn.disabled = true;
    const res = await saveDecisions(settleRows(job, decision, reason), epoch);
    if (!alive()) return;
    if (res.ok) return renderDraft(params, alive);
    btn.disabled = false;
    settleStatus.textContent = res.error;
  };
  const reason = el("input", { class: "input", attrs: { id: "d-reason", type: "text", maxlength: "1000" } });
  const dismiss = button("btn", "Not needed", () => {
    if (!reason.value.trim()) { settleStatus.textContent = "Say why first. The client can read it."; reason.focus(); return; }
    settle(dismiss, "dismissed", reason.value);
  });
  const reopen = button("btn", "Raise it again", () => settle(reopen, "reopened", ""));

  const before = d.sent.filter((m) => m.clientId === job.client.id && m.assetId === job.asset.id);
  deskPage({ ...page, title: job.title, sub: [...new Set([job.client.name, job.entity.name, job.asset.name])].join(" · ") }, [
    job.asked ? el("div", { class: "banner d-banner", attrs: { role: "note" } }, [
      el("span", { text: "The client has already asked about this. " }), el("a", { attrs: { href: "#/desk/pipeline" }, text: "Answer it in the pipeline" }),
    ]) : null,
    job.sent ? el("div", { class: "banner d-banner", attrs: { role: "note" }, text: `Sent on ${dateOf(job.sent.at)}. ${job.sent.readAt ? "The client has read it." : "The client has not read it yet."}` }) : null,
    el("div", { class: "grid d-two" }, [
      section("Message", [
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-subject" }, text: "Subject" }), subject,
          fixed ? el("p", { class: "card-sub", text: "This stays as it is, so the list knows what you wrote about." }) : null]),
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-body" }, text: "Message" }), body]),
        blanks,
        el("div", { class: "d-req__acts" }, [send, copy("Copy message", body, "Message copied."), copy("Copy subject", subject, "Subject copied.")]),
        status,
      ], { sub: "Read it and change what you need. It goes to the client's account and is not emailed: to email it, copy it into your own email." }),
      el("div", { class: "d-stack" }, [
        section("Why this client", [
          jobPill(job),
          el("p", { text: job.finding.why }),
          facts([["Kind", kind.label], ["Asset", el("a", { attrs: { href: `#/desk/asset/${encodeURIComponent(job.asset.id)}` }, text: job.asset.name })]]),
          kind.optOut ? el("p", { class: "card-sub", text: "A client who has turned off this kind of message is not sent it. If you email it, leave them out yourself." })
            : el("p", { class: "card-sub", text: "This is about cover the client already has, so it goes to every client. Keep offers out of it." }),
        ]),
        job.decision ? section(SETTLED[job.decision.decision], [
          el("p", { text: `${job.decision.decision === "declined" ? "The client chose to keep things as they are" : "Marked as not needed"} on ${dateOf(job.decision.at)}.${job.decision.reason ? ` Reason: ${job.decision.reason}` : ""}` }),
          el("div", { class: "d-req__acts" }, [reopen]), settleStatus,
        ], { sub: "It stays settled for a year, then comes back to the list." }) : section("Not needed for this client?", [
          el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-reason" }, text: "Reason" }), reason]),
          el("div", { class: "d-req__acts" }, [dismiss]), settleStatus,
        ], { sub: "This takes it off the list. The client sees the reason in their coverage review." }),
        before.length ? section("Sent about this asset", before.map((m) => el("details", { class: "d-ruled d-msg" }, [
          el("summary", { text: `${dateOf(m.at)}: ${m.subject}` }),
          el("p", { class: "d-msg__body", text: m.body }),
        ]))) : null,
      ]),
    ]),
  ]);
}

// ── The message library ──────────────────────────────────────────────────────
async function renderMessages(alive) {
  const library = await getOutreachMessages().catch((e) => { console.warn("messages failed to load —", e.message); return null; });
  if (!alive()) return;
  const page = { active: "outreach", title: "Message library", sub: "Every message the desk can write, shown with made-up details.", back: BACK };
  if (!library) { deskPage(page, [loadFailed(() => renderMessages(alive))]); return; }
  const example = { ...EXAMPLE, broker: getUser().name };
  deskPage(page, messagesByKind(library).map((g) => section(g.label, g.messages.map((m) => el("details", { class: "d-ruled d-msg" }, [
    el("summary", { text: m.name }),
    facts([["Who gets it", m.who], ["When", m.starts], ["Subject", fill(m.subject, example)]]),
    el("p", { class: "d-msg__body", text: fill(m.body, example) }),
  ])), { sub: g.optOut ? "Leave out a client who has asked not to get these." : "These go to every client, because they are about cover the client already has." })));
}

// ── The minimum standard ─────────────────────────────────────────────────────
async function renderStandard(alive) {
  const settings = await fetchRules();
  if (!alive()) return;
  deskPage({ active: "outreach", title: "Minimum standard", sub: "What every client asset is checked against, here and in the client's own coverage review.", back: BACK }, [
    dataTable([
      { label: "Asset", cell: (r) => assetMeta(r.type).label }, { label: "Cover it should carry", cell: (r) => r.carries }, { label: "Limits", cell: (r) => r.limits },
    ], standardRows(settings), "Minimum standard"),
    el("p", { class: "card-sub", text: "The dollar minimums are starting figures and have not been confirmed by a broker. They cannot be changed on this page yet." }),
  ]);
}

// ── What clients read in their account ───────────────────────────────────────
async function renderUpdates(alive) {
  const data = await getBriefings().catch((e) => { console.warn("updates failed to load —", e.message); return null; });
  if (!alive()) return;
  const page = {
    active: "outreach", title: "Insurance updates", sub: "What clients see in their account now. Each client gets the items about the assets they hold first.", back: BACK,
    actions: [el("a", { class: "btn", attrs: { href: `${HOME}/write?message=briefing` } }, [el("span", { text: "Tell clients about it" })])],
  };
  if (!data) { deskPage(page, [loadFailed(() => renderUpdates(alive))]); return; }
  deskPage(page, issuesFor(data, []).map((issue) => section(issue.title, [
    issue.reviewedBy ? null : el("div", { class: "banner d-banner", attrs: { role: "note" }, text: "No broker has checked this update yet. Please read it against its sources." }),
    ...issue.items.map((i) => el("article", { class: "d-update" }, [
      el("p", { class: "card-sub", text: i.types.length ? i.types.map((t) => assetMeta(t).label).join(", ") : "Every client" }),
      el("h3", { text: i.title }), el("p", { text: i.body }),
      el("p", {}, [el("b", { text: "What clients can do: " }), el("span", { text: i.action })]),
      el("ul", { class: "d-bullets" }, i.sources.map((s) => el("li", {}, [el("a", { attrs: { href: s.url, target: "_blank", rel: "noopener noreferrer" }, text: s.name })]))),
    ])),
  ], { sub: issueDate(issue.date) })));
}
