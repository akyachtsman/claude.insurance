// desk/views/pipeline.js — every open request by underwriting stage, with the
// one thing this person can do to it next. The broker gathers and sends; the
// underwriter decides.
import { el } from "../../dom.js";
import { advanceRequest, approveEnhancement, authEpoch, findAsset, getUser, loadClients, loadRequests, refreshData } from "../../supabase.js";
import { DECIDED, ageText, pipelineColumns, stageActions, stageTitle } from "../logic/pipeline.js";
import { deskPage, emptyState, loadFailed, pill } from "./shell.js";

const CONFIRM = {
  declined: { title: "Decline this request?", body: "The client will see it as declined. The desk cannot reopen it.", confirm: "Decline", kind: "danger" },
  approved: { title: "Approve this request?", body: "The client will see it as approved and gets an email if email is set up.", confirm: "Approve", kind: "primary" },
};
const SAID = { broker_review: "Work started.", underwriting: "Sent to underwriters.", approved: "Request approved.", declined: "Request declined." };

export const stagePill = (status) => pill(stageTitle(status), DECIDED[status] ? DECIDED[status].pill : "pill-warning");

// `showStage` is for a page with no stage columns around the card.
export function requestCard(r, { role, clientName, onMoved, showStage = false }) {
  const found = r.assetId ? findAsset(r.assetId) : null;
  const login = authEpoch();
  const card = el("article", { class: "card d-req", attrs: { "data-request": r.id } }, [
    showStage ? stagePill(r.status) : null,
    el("h3", { class: "card-title", text: r.subject }),
    el("p", { class: "card-sub", text: [clientName, found ? found.asset.name : r.context].filter(Boolean).join(" · ") || "Client name not shared yet" }),
    el("p", { class: "d-req__msg", text: r.message }),
    el("p", { class: "card-sub", text: ageText(r.createdInDays) }),
  ]);
  const buttons = stageActions(role, r.status).map(({ to, label }) => {
    const btn = el("button", { class: to === "declined" ? "btn btn-danger" : "btn", attrs: { type: "button" }, text: label });
    btn.addEventListener("click", async () => {
      window.House.message(btn, "");
      if (CONFIRM[to] && !(await window.House.confirm({ ...CONFIRM[to], opener: btn }))) return;
      // Asked by one login, never done as another.
      if (authEpoch() !== login) return;
      const done = window.House.busy(btn, "Saving…");
      const res = await (to === "approved" ? approveEnhancement(r.id, r.status) : advanceRequest(r.id, to, r.status));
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
      window.House.toast(SAID[to]);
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
  const [{ ok, requests }, { clients }] = await Promise.all([loadRequests(), loadClients(), refreshData()]);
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
    active: "pipeline", title: "Pipeline",
    sub: role === "underwriter" ? "Requests waiting for your answer are under “With underwriters”." : "Every open request by underwriting stage, longest waiting first.",
  }, [
    requests.length ? board : emptyState({ title: "No requests yet.", text: "When a client asks for a change to their cover, it starts here." }),
    decided.length ? el("section", { class: "d-decided" }, [
      el("h2", { text: `Decided (${decided.length})` }),
      el("ul", { class: "d-list" }, decided.map((r) => el("li", {}, [
        el("div", {}, [el("b", { text: r.subject }), el("span", { class: "card-sub", text: [names.get(r.owner), ageText(r.createdInDays)].filter(Boolean).join(" · ") })]),
        stagePill(r.status),
      ]))),
    ]) : null,
  ]);
}
