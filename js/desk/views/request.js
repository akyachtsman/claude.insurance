// desk/views/request.js — one request with its messages (#/desk/request/:id): the
// client's words, the replies and files, and the step this person can take next.
import { el } from "../../dom.js";
import { getUser, loadClients, loadRequestMessages, loadRequests, refreshData } from "../../supabase.js";
import { CONVERSATION, messageThread, newestOnly } from "../../keep/views/conversation.js";
import { drawsItself } from "../../live.js";
import { requestCard } from "./pipeline.js";
import { deskPage, emptyState, loadFailed } from "./shell.js";

const BACK = { href: "#/desk/pipeline", label: "Pipeline" };

export async function renderRequest(id, alive) {
  const role = getUser().role;
  const [{ ok, requests }, { clients }, messages] = await Promise.all([loadRequests(), loadClients(), loadRequestMessages(id), refreshData()]);
  if (!alive()) return;
  const frame = { active: "pipeline", title: "Request", back: BACK };
  if (!ok) { deskPage(frame, [loadFailed(() => renderRequest(id, alive))]); return; }
  let request = requests.find((r) => r.id === id);
  if (!request) { deskPage(frame, [emptyState({ title: "This request is not on file.", text: "It may have been removed, or it is not one you can see." })]); return; }

  const client = clients.find((c) => c.id === request.owner);
  const head = el("div");
  const refresh = newestOnly(() => Promise.all([loadRequests(), loadRequestMessages(id)]), ([res, rows]) => {
    if (!alive()) return;
    request = res.requests.find((r) => r.id === id) || request;
    drawHead();
    thread.draw(rows);
  });
  const drawHead = () => head.replaceChildren(requestCard(request, { role, clientName: client && client.name, showStage: true, open: false, onMoved: refresh }));
  drawHead();
  const thread = messageThread(request, messages, refresh);
  deskPage(frame, [head, ...thread.nodes]);
  drawsItself(CONVERSATION, refresh);
}
