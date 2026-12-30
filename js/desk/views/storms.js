// desk/views/storms.js — Storm watch: which client properties are inside a National
// Weather Service warning now, what each client's policies say about it, and a message
// ready to send. The working out is keep/logic/alerts.js.
import { el } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { getEntities, loadClients, refreshData } from "../../supabase.js";
import { stormWatch } from "../../weather.js";
import { KIND_ICON, byEvent, costLines, endOrder, stormMessage, untilText } from "../../keep/logic/alerts.js";
import { floodText, placeOf, takesAddress } from "../../keep/logic/place.js";
import { whileBusy } from "../../keep/views/shell.js";
import { dataTable, deskPage, emptyState, loadFailed, rowLink, section, viewState } from "./shell.js";

const people = (n) => `${n} client${n === 1 ? "" : "s"}`;
const clientsIn = (rows) => [...new Set(rows.map((r) => r.client.id))];

// A message must not go out about a warning that has since ended, so warnings read this
// long ago are read again first.
const OLD = 30 * 60000;
export const isOld = (letter) => Date.now() - letter.at > OLD || letter.rows.some((r) => r.hit.over <= Date.now());

export async function renderStorms(alive) {
  const [{ ok, clients }, tree] = await Promise.all([loadClients(), refreshData()]);
  if (!alive()) return;
  const page = { active: "storms", title: "Storm watch", sub: "Client properties inside a hurricane, flood or wildfire warning from the National Weather Service now." };
  const retry = () => renderStorms(alive);
  if (!ok || !tree.ok) { deskPage(page, [loadFailed(retry)]); return; }

  const byId = new Map(clients.map((c) => [c.id, c]));
  const rows = getEntities().filter((e) => byId.has(e.owner))
    .flatMap((entity) => entity.assets.filter(takesAddress).map((asset) => ({ asset, entity, client: byId.get(entity.owner), place: placeOf(asset) })));
  const placed = rows.filter((r) => r.place), without = rows.filter((r) => !r.place);
  const watch = await stormWatch(placed.map((r) => r.asset));
  if (!alive()) return;

  const parts = [];
  if (!watch.ok) parts.push(emptyState({ title: "The National Weather Service could not be reached.", text: "This does not mean there are no warnings.", action: { label: "Try again", onClick: retry } }));
  else {
    const groups = byEvent(placed, watch.hits);
    parts.push(...groups.map((g) => eventSection({ ...g, at: watch.at }, retry)));
    if (watch.unchecked) parts.push(el("p", { class: "banner d-banner", text: `${watch.unchecked} propert${watch.unchecked === 1 ? "y" : "ies"} could not be fully checked. Open this page again in a few minutes.` }));
    else if (!groups.length && placed.length) parts.push(emptyState({ title: "No warnings over any client property.", text: `${placed.length} propert${placed.length === 1 ? "y" : "ies"} checked just now.` }));
  }
  if (!placed.length) parts.splice(0, parts.length, emptyState({ title: "No property has an address yet.", text: "Clients add one on the property's page. It is then watched here." }));
  if (without.length) parts.push(el("details", { class: "d-ruled" }, [
    el("summary", { text: `${without.length} without an address, so not watched` }),
    dataTable([
      { label: "Asset", sort: (r) => r.asset.name, cell: (r) => rowLink(`#/desk/asset/${r.asset.id}`, r.asset.name) },
      { label: "Client", sort: (r) => r.client.name, cell: (r) => r.client.name },
    ], without, "Properties without an address"),
  ]));
  deskPage(page, parts);
}

function eventSection(group, retry) {
  const count = clientsIn(group.rows).length;
  const write = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: `Write to ${people(count)}` });
  write.addEventListener("click", () => {
    if (isOld(group)) { whileBusy(write, "Checking again…", retry); return; }
    const only = new Map();
    for (const r of group.rows) only.set(r.client.id, [...(only.get(r.client.id) || []), r.asset.name]);
    viewState("storm-letter", {}).letter = { ...stormMessage(group), event: group.event, only, at: group.at, rows: group.rows };
    go("#/desk/outreach/write?storm=1");
  });
  const box = section(group.event, [
    dataTable([
      { label: "Property", sort: (r) => r.asset.name, cell: (r) => el("div", {}, [rowLink(`#/desk/asset/${r.asset.id}`, r.asset.name), el("div", { class: "card-sub", text: r.place.address })]) },
      { label: "Client", sort: (r) => r.client.name, cell: (r) => r.client.name },
      { label: "Until", sort: (r) => endOrder(r.hit.ends), cell: (r) => untilText(r.hit.ends) || "No end yet" },
      { label: "Flood zone", sort: (r) => floodText(r.place.flood), cell: (r) => floodText(r.place.flood).replace(/^Flood zone /, "") },
      { label: "Their policies", cell: (r) => {
        const lines = costLines(group.kind, r.asset, r.entity);
        return lines.length ? el("div", {}, lines.map((l) =>
          el("div", { class: l.ok ? "" : "d-storm__missing" }, [el("b", { text: `${l.label}: ` }), el("span", { text: l.text })]))) : "See its page: only homes are summed up here";
      } },
    ], group.rows, group.event),
  ]);
  box.classList.add("d-storm");
  box.querySelector("h2").replaceWith(el("div", { class: "d-storm__h" }, [
    icon(KIND_ICON[group.kind], { size: 22 }), el("h2", { text: group.event }), write,
  ]));
  return box;
}

// One line on the coverage board while a warning covers a client, or could and wasn't
// checked. Filled in later, so the board never waits for the weather.
export function stormLine(rows, alive) {
  const box = el("div", {});
  const placed = rows.filter((r) => r.client && placeOf(r.asset));
  if (placed.length) stormWatch(placed.map((r) => r.asset)).then(({ ok, hits, unchecked }) => {
    const groups = byEvent(placed, hits);
    if (!alive() || (!groups.length && ok && !unchecked)) return;
    const inside = clientsIn(groups.flatMap((g) => g.rows)).length;
    const said = [groups.length ? `${groups.map((g) => g.event).join(", ")}: ${people(inside)} inside.` : "",
      !ok ? "Storm warnings couldn't be checked just now." : unchecked ? `${unchecked} propert${unchecked === 1 ? "y" : "ies"} couldn't be fully checked for storm warnings.` : ""].filter(Boolean).join(" ");
    box.replaceChildren(el("p", { class: "banner d-banner d-storm__line" }, [
      icon("alert", { size: 18 }), el("span", { text: `${said} ` }),
      el("a", { attrs: { href: "#/desk/storms" }, text: "Open storm watch" }),
    ]));
  });
  return box;
}
