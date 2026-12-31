// desk/views/renewals.js — "Renewals" (#/desk/renewals): the newest term of each policy
// against the one before it, and the ones that rose more than a percentage the broker sets.
import { el } from "../../dom.js";
import { getCoverageParameters } from "../../content.js";
import { getEntities, loadClients, refreshData } from "../../supabase.js";
import { listOf } from "../../keep/logic/coverage-details.js";
import { policyRows, policyStatusLabel, statusIsEnded } from "../../keep/logic/policies.js";
import { compareTerms, percentText, renewalRows, risePercent, rosePast } from "../../keep/logic/terms.js";
import { dollars } from "../logic/markets.js";
import { dataTable, dayText, deskPage, emptyState, loadFailed, pill, rowLink, selectField, textField, viewState } from "./shell.js";

const KEY = "desk.rise", FIRST = "10";
const stored = () => { try { return localStorage.getItem(KEY) ?? FIRST; } catch { return FIRST; } };
const store = (v) => { try { localStorage.setItem(KEY, v); } catch { /* storage is off: it holds until the page is left */ } };

export async function renderRenewals(alive) {
  const page = { active: "renewals", title: "Renewals", sub: "Each policy's newest term against the one before it." };
  const [{ ok, clients }, tree, defs] = await Promise.all([loadClients(), refreshData(), getCoverageParameters().catch(() => null)]);
  if (!alive()) return;
  if (!ok || !tree.ok || !defs) { deskPage(page, [loadFailed(() => renderRenewals(alive))]); return; }
  const nameOf = new Map(clients.map((c) => [c.id, c.name]));
  const all = renewalRows(policyRows(getEntities())).map((r) => {
    const { covers, denied } = compareTerms(r.was, r.now, r.asset.type, defs[listOf(r.asset.type)] || []);
    const n = (kind) => covers.filter((c) => c.kind === kind).length;
    return { ...r, client: nameOf.get(r.entity.owner) || "", dropped: n("dropped"), less: n("less"), changed: n("changed"), denied: denied.length };
  });
  if (!all.length) {
    deskPage(page, [emptyState({ title: "No renewals yet.", text: "File a policy's next term with Renew, on its asset's page. It is then compared here with the term before it." })]);
    return;
  }

  const st = viewState("renewals", { show: "rose", percent: stored() });
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const count = el("p", { class: "card-sub" });
  const percent = textField("Rose more than (%)", st.percent, { mode: "decimal", max: 5 });
  percent.input.addEventListener("input", () => { st.percent = percent.input.value; draw(); });

  function draw() {
    const limit = risePercent(st.percent);
    window.House.message(percent.input, limit === null ? "Type a percentage, such as 10." : "", { after: percent.input });
    if (limit === null) return;
    store(st.percent);
    const rose = all.filter((r) => rosePast(r, limit)), shown = st.show === "rose" ? rose : all;
    const unknown = all.filter((r) => !r.premium).length;
    count.textContent = `${rose.length} of ${all.length} ${all.length === 1 ? "renewal" : "renewals"} rose more than ${limit}%.${unknown ? ` ${unknown} can't be compared, because a premium is not on file.` : ""}`;
    results.replaceChildren(shown.length ? table(shown, limit) : emptyState({ title: `No renewal rose more than ${limit}%.`, text: "Choose All renewals to see the rest." }));
  }
  draw();
  deskPage(page, [
    el("div", { class: "toolbar d-toolbar", attrs: { "data-kept": "" } }, [
      percent.node, selectField("Show", [["rose", "Those that rose past it"], ["all", "All renewals"]], st.show, (v) => { st.show = v; draw(); }),
    ]),
    count, results,
  ]);
}

const lost = (r) => [r.dropped ? `${r.dropped} dropped` : "", r.less ? `${r.less} reduced` : ""].filter(Boolean).join(", ");
function table(rows, limit) {
  return dataTable([
    { label: "Policy", sort: (r) => r.now.line, cell: (r) => el("div", {}, [rowLink(`#/desk/asset/${r.asset.id}`, r.now.line || "Policy"), el("div", { class: "card-sub", text: r.asset.name })]) },
    { label: "Client", sort: (r) => r.client, cell: (r) => r.client },
    { label: "Change", sort: (r) => (r.premium ? r.premium.pct : null), cell: (r) => (r.premium ? pill(percentText(r.premium) || "From $0", rosePast(r, limit) ? "pill-danger" : r.premium.diff < 0 ? "pill-success" : "") : "Not known") },
    { label: "Last premium", sort: (r) => r.premium && r.premium.was, cell: (r) => (r.premium ? `${dollars(r.premium.was)} / yr` : "") },
    { label: "New premium", sort: (r) => r.premium && r.premium.now, cell: (r) => (r.premium ? `${dollars(r.premium.now)} / yr` : "") },
    { label: "Term starts", sort: (r) => r.now.effectiveInDays, cell: (r) => [dayText(r.now.effectiveInDays), statusIsEnded(r.now.status) ? policyStatusLabel(r.now) : ""].filter(Boolean).join(" · ") },
    { label: "Cover", sort: (r) => r.dropped * 100 + r.less, cell: (r) => (lost(r) ? pill(lost(r), "pill-warning") : r.changed ? pill(`${r.changed} changed`, "") : r.denied ? pill(`${r.denied} not covered`, "") : r.now.termsCheckedAt ? "No loss" : "No loss on file") },
    { label: "Insurer", sort: (r) => r.now.carrier, cell: (r) => (r.was.carrier && r.was.carrier !== r.now.carrier ? `${r.now.carrier}, was ${r.was.carrier}` : r.now.carrier || "") },
  ], rows, "Renewals");
}
