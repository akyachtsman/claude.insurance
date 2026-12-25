// desk/views/outreach.js — reaching out to clients: who to contact and about
// what, the message written for each, the message library, the minimum standard,
// and the insurance updates clients see. Nothing here sends anything: the broker
// copies a message into their own email.
import { el } from "../../dom.js";
import { getBriefings, getOutreachMessages } from "../../content.js";
import { fetchRules, getEntities, getUser, loadClients, loadRequests, refreshData } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { issueDate, issuesFor } from "../../keep/logic/briefings.js";
import { standardRows } from "../../keep/logic/standards.js";
import { EXAMPLE, MESSAGE_KINDS, blanksIn, fill, messagesByKind } from "../logic/messages.js";
import { JOB_FILTERS, draftFor, filterJobs, outreachJobs } from "../logic/outreach.js";
import { dataTable, dayText, deskPage, emptyState, facts, loadFailed, pill, rowLink, section, selectField, viewState } from "./shell.js";

const HOME = "#/desk/outreach";
const BACK = { href: HOME, label: "Outreach" };
const GROUP_PILL = { missing: ["Missing cover", "pill-danger"], fix: ["Needs fixing", "pill-warning"], consider: ["Worth offering", "pill-info"] };
const jobPill = (j) => (j.asked ? pill("Client asked") : pill(...GROUP_PILL[j.group]));
const draftHref = (j) => `${HOME}/draft?asset=${encodeURIComponent(j.asset.id)}&about=${encodeURIComponent(j.id)}`;

export function renderOutreach(sub, params, alive) {
  if (sub === "draft") return renderDraft(params, alive);
  if (sub === "messages") return renderMessages(alive);
  if (sub === "standard") return renderStandard(alive);
  if (sub === "updates") return renderUpdates(alive);
  return renderJobs(alive);
}

async function loadJobs() {
  const [library, { ok: clientsOk, clients }, { ok: requestsOk, requests }, settings, tree] = await Promise.all([
    getOutreachMessages().catch((e) => { console.warn("messages failed to load —", e.message); return null; }),
    loadClients(), loadRequests(), fetchRules(), refreshData(),
  ]);
  const messages = new Map(((library && library.campaigns) || []).map((m) => [m.id, m]));
  return {
    ok: Boolean(library) && clientsOk && requestsOk && tree.ok, clients, messages,
    jobs: outreachJobs({ entities: getEntities(), clients, requests, settings }),
  };
}

// ── Who to contact ───────────────────────────────────────────────────────────
async function renderJobs(alive) {
  const d = await loadJobs();
  if (!alive()) return;
  const link = (to, text) => el("a", { class: "btn", attrs: { href: `${HOME}/${to}` } }, [el("span", { text })]);
  const page = {
    active: "outreach", title: "Outreach", sub: "Who to contact, about what, with the message already written.",
    actions: [link("messages", "Message library"), link("standard", "Minimum standard"), link("updates", "Insurance updates")],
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
    el("div", { class: "d-stats", attrs: { role: "group", "aria-label": "Show only" } }, tiles.map((t) => t.btn)),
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
  const job = d.jobs.find((j) => j.asset.id === params.get("asset") && j.id === params.get("about"));
  const message = job && d.messages.get(job.messageId);
  if (!message) {
    deskPage({ ...page, title: "Nothing to send" }, [emptyState({ title: "This no longer needs a message.", text: "The cover may have been fixed, or the asset removed." })]);
    return;
  }
  const user = getUser();
  const draft = draftFor(job, message, { broker: user.name, dateOf: dayText });
  const subject = el("input", { class: "input", attrs: { id: "d-subject", type: "text" } });
  const body = el("textarea", { class: "input d-body", attrs: { id: "d-body", rows: "14" } });
  subject.value = draft.subject;
  body.value = draft.body;
  const status = el("p", { class: "card-sub", attrs: { role: "status", "aria-live": "polite" } });
  const blanks = el("p", { class: "d-blanks" });
  const check = () => {
    const left = blanksIn(`${subject.value}\n${body.value}`);
    blanks.hidden = !left.length;
    blanks.textContent = left.length ? `Fill in before sending: ${left.map((b) => `{${b}}`).join(", ")}` : "";
  };
  for (const f of [subject, body]) f.addEventListener("input", () => { check(); status.textContent = ""; });
  check();
  const copy = (cls, label, field, done) => el("button", { class: cls, attrs: { type: "button" }, on: { click: async () => {
    status.textContent = (await copyText(field.value, field)) ? done : "Your browser did not allow copying. The text is selected: copy it from there.";
  } } }, [el("span", { text: label })]);
  const kind = MESSAGE_KINDS[message.kind];

  deskPage({ ...page, title: job.title, sub: [...new Set([job.client.name, job.entity.name, job.asset.name])].join(" · ") }, [
    job.asked ? el("div", { class: "banner d-banner", attrs: { role: "note" } }, [
      el("span", { text: "The client has already asked about this. " }), el("a", { attrs: { href: "#/desk/pipeline" }, text: "Answer it in the pipeline" }),
    ]) : null,
    el("div", { class: "grid d-two" }, [
      section("Message", [
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-subject" }, text: "Subject" }), subject]),
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-body" }, text: "Message" }), body]),
        blanks,
        el("div", { class: "d-req__acts" }, [copy("btn btn-primary", "Copy message", body, "Message copied."), copy("btn", "Copy subject", subject, "Subject copied.")]),
        status,
      ], { sub: "Read it, change what you need, then copy it into your own email. The desk does not send it or keep a record." }),
      section("Why this client", [
        jobPill(job),
        el("p", { text: job.finding.why }),
        facts([["Kind", kind.label], ["Asset", el("a", { attrs: { href: `#/desk/asset/${encodeURIComponent(job.asset.id)}` }, text: job.asset.name })]]),
        kind.optOut ? el("p", { class: "card-sub", text: "Do not send this to a client who has asked not to get offers or reviews." })
          : el("p", { class: "card-sub", text: "This is about cover the client already has, so it goes to every client. Keep offers out of it." }),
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
  const page = { active: "outreach", title: "Insurance updates", sub: "What clients see in their account now. Each client gets the items about the assets they hold first.", back: BACK };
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
