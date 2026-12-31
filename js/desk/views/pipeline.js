// desk/views/pipeline.js — every open request by underwriting stage, with the
// one thing this person can do to it next. The broker gathers, sends and records the
// answer; an underwriter with a login here gives it.
import { el } from "../../dom.js";
import { advanceRequest, authEpoch, findAsset, getUser, loadClients, loadPlacements, loadRequests, refreshData } from "../../supabase.js";
import { DECIDED, ageText, kindName, pipelineColumns, stageActions, stageTitle } from "../logic/pipeline.js";
import { pipelineViews } from "./placements.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { deskPage, emptyState, loadFailed, pill } from "./shell.js";

const CONFIRM = {
  declined: { title: "Decline this request?", body: "The client gets an email and will see it as declined. The desk cannot reopen it.", confirm: "Decline", kind: "danger" },
  approved: { title: "Approve this request?", body: "The client gets an email and will see it as approved.", confirm: "Approve", kind: "primary" },
};
// The same two steps on a claim or proof of insurance.
const CONFIRM_KIND = {
  claim: { approved: { title: "Mark this claim settled?", body: "The client gets an email and will see it as settled. The desk cannot reopen it.", confirm: "Mark settled", kind: "primary" } },
  certificate: { approved: { title: "Mark this ready?", body: "Send the file in the messages first: the client's email says it is there. The desk cannot reopen it.", confirm: "Mark ready", kind: "primary" } },
};
const CLOSE = { title: "Close this request?", body: "The client gets an email and will see it as closed. The desk cannot reopen it.", confirm: "Close it", kind: "danger" };
// The broker passes on what the underwriter said.
const ANSWER = {
  approved: { title: "Did the underwriter approve it?", body: "The client gets an email and will see it as approved. The desk cannot reopen it.", confirm: "Mark approved", kind: "primary" },
  declined: { title: "Did the underwriter decline it?", body: "The client gets an email and will see it as declined. The desk cannot reopen it.", confirm: "Mark declined", kind: "danger" },
};
const confirmFor = (to, { kind, status }, role) => {
  const own = CONFIRM_KIND[kind];
  if (!own && role === "broker" && status === "underwriting") return ANSWER[to];
  return own ? (to === "declined" ? CLOSE : own[to]) : CONFIRM[to];
};
const saidFor = (to, kind) => (CONFIRM_KIND[kind] && to !== "broker_review" ? `Now: ${stageTitle(to, kind)}.` : SAID[to]);
const SAID = { broker_review: "Work started.", underwriting: "Sent to underwriters.", approved: "Request approved.", declined: "Request declined." };

export const stagePill = (status, kind) => pill(stageTitle(status, kind), DECIDED[status] ? DECIDED[status].pill : "pill-warning");

// `showStage` is for a page with no stage columns around the card; `open: false` for
// the request's own page, whose messages start with the client's words, and which links a
// broker to the client and the asset. An underwriter can open neither.
export function requestCard(r, { role, clientName, onMoved, showStage = false, open = true }) {
  const found = r.assetId ? findAsset(r.assetId) : null;
  const login = authEpoch();
  const page = (href, text) => (open || role !== "broker" ? el("span", { text }) : el("a", { attrs: { href }, text }));
  const about = [kindName(r.kind) && el("span", { text: kindName(r.kind) }), clientName && page(`#/desk/client/${r.owner}`, clientName), found ? page(`#/desk/asset/${found.asset.id}`, found.asset.name) : r.context && el("span", { text: r.context })].filter(Boolean);
  const card = el("article", { class: "card d-req", attrs: { "data-request": r.id } }, [
    showStage ? stagePill(r.status, r.kind) : null,
    el(open ? "h3" : "h2", { class: "card-title" }, [open ? el("a", { attrs: { href: `#/desk/request/${r.id}` }, text: r.subject }) : el("span", { text: r.subject })]),
    el("p", { class: "card-sub" }, about.length ? about.flatMap((a, i) => [i ? el("span", { text: " · " }) : null, a]) : el("span", { text: "Client name not shared yet" })),
    open ? el("p", { class: "d-req__msg", text: r.message }) : null,
    el("p", { class: "card-sub", text: ageText(r.createdInDays) }),
  ]);
  const buttons = stageActions(role, r.status, r.kind).map(({ to, label }) => {
    const btn = el("button", { class: to === "declined" ? "btn btn-danger" : "btn", attrs: { type: "button" }, text: label });
    btn.addEventListener("click", async () => {
      window.House.message(btn, "");
      const ask = confirmFor(to, r, role);
      if (ask && !(await window.House.confirm({ ...ask, opener: btn }))) return;
      // Asked by one login, never done as another.
      if (authEpoch() !== login) return;
      const done = setButtonBusy(btn, "Saving…");
      const res = await advanceRequest(r.id, to, r.status);
      if (res.stale) {
        window.House.toast("Someone else has already moved this request. Showing where it is now.");
        onMoved();
        return;
      }
      if (!res.ok) {
        done();
        window.House.message(btn, "That was not saved. Reload the page and try again.", { after: acts });
        return;
      }
      window.House.toast(saidFor(to, r.kind));
      onMoved();
    });
    return btn;
  });
  const acts = el("div", { class: "d-req__acts" }, buttons);
  if (buttons.length) card.append(acts);
  return card;
}

// Two quick moves redraw the page twice; only the later read may land.
let drawing = 0;
export async function renderPipeline(alive) {
  const turn = ++drawing;
  const role = getUser().role;
  const [{ ok, requests }, { clients }, { shared }] = await Promise.all([loadRequests(), loadClients(), loadPlacements(), refreshData()]);
  if (!alive() || turn !== drawing) return;
  if (!ok) { deskPage({ active: "pipeline", title: "Pipeline" }, [loadFailed(() => renderPipeline(alive))]); return; }
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const { open, decided } = pipelineColumns(requests);
  const again = () => renderPipeline(alive);
  const cardOf = (r) => requestCard(r, { role, clientName: names.get(r.owner), onMoved: again });

  const board = el("div", { class: "d-board" }, open.map((col) =>
    el("section", { class: "d-col", attrs: { "data-stage": col.key } }, [
      el("div", { class: "d-col__head" }, [el("h2", { text: col.title }), el("span", { class: "tag", text: String(col.items.length) })]),
      el("p", { class: "card-sub", text: col.hint }),
      ...(col.items.length ? col.items.map(cardOf) : [el("p", { class: "d-col__none", text: "Nothing here." })]),
    ])));

  deskPage({
    active: "pipeline", title: "Pipeline", actions: shared ? [pipelineViews("pipeline")] : [],
    sub: role === "underwriter" ? "Requests waiting for your answer are under “With underwriters”." : "Every open request by underwriting stage, longest waiting first.",
  }, [
    requests.length ? board : emptyState({ title: "No requests yet.", text: "When a client asks for a change to their cover, it starts here." }),
    decided.length ? el("section", { class: "d-decided" }, [
      el("h2", { text: `Decided (${decided.length})` }),
      el("ul", { class: "d-list" }, decided.map((r) => el("li", {}, [
        el("div", {}, [el("a", { attrs: { href: `#/desk/request/${r.id}` }, text: r.subject }), el("span", { class: "card-sub", text: [names.get(r.owner), ageText(r.createdInDays)].filter(Boolean).join(" · ") })]),
        stagePill(r.status, r.kind),
      ]))),
    ]) : null,
  ]);
}
