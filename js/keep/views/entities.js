// keep/views/entities.js — the Entities domain of the Keep portal.
// The three entity views (Rows list, Cards grid, Relationships map) and the
// entity detail page, plus the entity table/tile builders and the drag-and-drop
// card-reorder subsystem. Hangs in the shared chrome from shell.js. Public: renderKeepEntityList/Grid/Entities/Entity.
import { el, mount } from "../../dom.js";
import { icon } from "../../icons.js";
import { assetStatus, entityPolicies, entitySummary } from "../logic/analysis.js";
import { assetMeta } from "../logic/asset-meta.js";
import { reviewEntities } from "../logic/standards.js";
import { parsePct } from "../logic/ownership.js";
import { entityCategory, entitySubtype, entityIndustry, isIndividual } from "../logic/entity-display.js";
import { relationshipMap, relToolbar } from "./relmap-view.js";
import { fetchRules, getEntities, getEntity, getMapData, getOwners, ownersKnown, viewing } from "../../supabase.js";
import { entityActions, ownedWith } from "./dialogs.js";
import { canHaveOwners, editOwners } from "./owners.js";
import {
  renderGuard,
  money, page, backLink, originBackRow, sortableTable, statTile,
  entityAvatar, primaryEntity, saveCardOrder, loadCardOrder,
} from "./shell.js";

// Segmented switch across the three views of the same entities: a Rows list, a
// Cards grid and the relationships Map. Each is a route, so these are links.
function entitiesToggle(active) {
  const seg = (label, iconName, href, key) => el("a", {
    class: `k-seg__btn${active === key ? " is-on" : ""}`,
    attrs: active === key ? { href, "aria-current": "page" } : { href },
  }, [icon(iconName, { size: 16 }), el("span", { text: label })]);
  return el("nav", { class: "k-seg", attrs: { "aria-label": "Entities view" } }, [
    seg("Rows", "clipboard", "#/keep/list", "rows"),
    seg("Cards", "book", "#/keep/grid", "cards"),
    seg("Map", "swap", "#/keep/entities", "map"),
  ]);
}

// The top of every Entities view (Rows, Cards, Map): back row, heading with the
// Add button, and the view switcher, so the three cannot drift.
function entitiesHead(active) {
  return [
    originBackRow(),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: "Entities" }),
        el("p", { class: "k-sub", text: viewing() ? "The people, businesses and trusts that own the assets." : "You, your businesses, and your trusts — the owners of the assets in your account." }),
      ]),
      addEntityLink(),
    ]),
    entitiesToggle(active),
  ];
}

function addEntityLink() {
  return el("a", { class: "btn btn-primary", attrs: { href: "#/keep/add-entity" } }, [icon("plus", { size: 18 }), el("span", { text: "Add entity" })]);
}

// Total insured/estimated value across an entity's assets.
function entityValue(entity) {
  return entity.assets.reduce((t, a) => t + (a.value || 0), 0);
}
// A sortable table: click a column header to sort by it (Entity,
// Type, Subtype, Assets, Gaps or Value); click again to flip direction. Type is
// the broad category (Individual/Business/Trust); Subtype is the specific kind.
function entityTable(entities, settings) {
  const rows = entities.map((e) => ({ e, sum: entitySummary(e, settings), val: entityValue(e) }));
  const columns = [
    { label: "Entity", get: (r) => r.e.name, cell: (r) => el("a", { class: "k-etcell k-ilink", attrs: { href: `#/keep/entity/${r.e.id}` } }, [
      entityAvatar(r.e), el("span", { class: "k-etcell__name", text: r.e.name }),
    ]) },
    { label: "Type", get: (r) => entityCategory(r.e), cell: (r) => el("span", { class: "k-et", text: entityCategory(r.e) }) },
    { label: "Subtype", phone: false, get: (r) => entitySubtype(r.e), cell: (r) => el("span", { class: "k-etsub", text: entitySubtype(r.e) }) },
    { label: "Assets", get: (r) => r.e.assets.length, cell: (r) => el("span", { text: String(r.e.assets.length) }) },
    { label: "Gaps", get: (r) => r.sum.gaps, cell: (r) => el("span", { text: String(r.sum.gaps) }) },
    { label: "Value", get: (r) => r.val, cell: (r) => el("span", { text: r.val ? money(r.val) : "—" }) },
  ];
  return el("div", { class: "k-enttable" }, [sortableTable(columns, rows, {
    defaultIdx: 0, defaultDir: 1, rowHref: (r) => `#/keep/entity/${r.e.id}`,
  }).wrap]);
}

// Option B — a uniform tile per entity in a responsive grid: who it is on top,
// its three figures below, so a long name has the tile's whole width.
function entityTile(entity, settings) {
  const sum = entitySummary(entity, settings);
  const val = entityValue(entity);
  const subtype = entitySubtype(entity);
  const stat = (v, l) => el("div", { class: "k-etile__stat" }, [el("b", { text: String(v) }), el("span", { text: l })]);
  return el("a", { class: "k-etile", attrs: { href: `#/keep/entity/${entity.id}`, draggable: "true", "data-id": entity.id } }, [
    el("div", { class: "k-etile__who" }, [
      entityAvatar(entity),
      el("div", { class: "k-etile__body" }, [
        el("div", { class: "k-etile__name", text: entity.name }),
        el("div", { class: "k-etile__sub", text: [entityCategory(entity), subtype !== "—" ? subtype : null].filter(Boolean).join(" · ") }),
      ]),
    ]),
    el("div", { class: "k-etile__stats" }, [
      stat(sum.assets, sum.assets === 1 ? "Asset" : "Assets"),
      stat(sum.gaps, sum.gaps === 1 ? "Gap" : "Gaps"),
      stat(val ? money(val) : "—", "Value"),
    ]),
  ]);
}

// Order entities for the Cards grid: the saved drag order first, then any
// entity not in the saved order (new ones) appended in name order.
function orderedForCards(entities) {
  const order = loadCardOrder();
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...entities].sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id) : Infinity;
    const rb = rank.has(b.id) ? rank.get(b.id) : Infinity;
    return ra - rb || a.name.localeCompare(b.name);
  });
}

// Which tile the dragged card should be inserted before, given the cursor — the
// nearest tile whose center is after the cursor in reading order (null = end).
function tileBefore(container, x, y) {
  let best = null, bestDist = Infinity;
  for (const t of container.querySelectorAll(".k-etile:not(.k-etile--drag)")) {
    const r = t.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const after = (y < cy - r.height / 2) || (Math.abs(y - cy) <= r.height / 2 && x < cx);
    if (!after) continue;
    const d = Math.hypot(x - cx, y - cy);
    if (d < bestDist) { bestDist = d; best = t; }
  }
  return best;
}

// FLIP: run `mutate()` (which reorders tiles) then animate every tile from its
// old box to its new one so the grid glides into place instead of snapping.
function flipReorder(grid, mutate) {
  const before = new Map([...grid.querySelectorAll(".k-etile")].map((t) => [t, t.getBoundingClientRect()]));
  mutate();
  for (const t of grid.querySelectorAll(".k-etile")) {
    const a = before.get(t); if (!a) continue;
    const b = t.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    t.style.transition = "none";
    t.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      t.style.transition = "transform .2s ease";
      t.style.transform = "";
    });
    setTimeout(() => { t.style.transition = ""; t.style.transform = ""; }, 240);
  }
}

// Drag-to-reorder within a card strip (HTML5 DnD). A drop-bar shows where the
// card will land (no reflow while dragging); the reorder animates on drop.
// `saveRoot` is the element whose full tile order is persisted (defaults to the
// strip itself; for type-grouped strips it's the wrapper spanning all groups).
function enableCardDrag(grid, saveRoot) {
  const root = saveRoot || grid;
  let dragEl = null;
  const bar = el("div", { class: "k-dropbar", attrs: { "aria-hidden": "true" } });
  bar.hidden = true;
  grid.appendChild(bar);

  function showBar(before) {
    const g = grid.getBoundingClientRect();
    let r, x;
    if (before) { r = before.getBoundingClientRect(); x = r.left - g.left - 8; }
    else {
      const tiles = grid.querySelectorAll(".k-etile");
      const last = tiles[tiles.length - 1];
      if (!last) { bar.hidden = true; return; }
      r = last.getBoundingClientRect(); x = r.right - g.left + 4;
    }
    bar.style.transform = `translate(${x}px, ${r.top - g.top}px)`;
    bar.style.height = `${r.height}px`;
    bar.hidden = false;
  }

  grid.addEventListener("dragstart", (e) => {
    const tile = e.target.closest(".k-etile");
    if (!tile) return;
    dragEl = tile;
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", tile.dataset.id); } catch (_) { /* Safari */ }
    requestAnimationFrame(() => { if (dragEl === tile) tile.classList.add("k-etile--drag"); }); // a fast drop comes first
  });
  grid.addEventListener("dragover", (e) => {
    if (!dragEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    showBar(tileBefore(grid, e.clientX, e.clientY));   // only move the indicator
  });
  grid.addEventListener("drop", (e) => {
    if (!dragEl) return;
    e.preventDefault();
    const before = tileBefore(grid, e.clientX, e.clientY);
    const el2 = dragEl;
    flipReorder(grid, () => {
      if (before) grid.insertBefore(el2, before); else grid.appendChild(el2);
      grid.appendChild(bar);   // keep the (absolute) bar out of the tile order
    });
    bar.hidden = true;
    el2.classList.remove("k-etile--drag");
    dragEl = null;
    saveCardOrder([...root.querySelectorAll(".k-etile")].map((t) => t.dataset.id));
  });
  grid.addEventListener("dragend", () => {
    bar.hidden = true;
    if (dragEl) { dragEl.classList.remove("k-etile--drag"); dragEl = null; }
  });
}

// Cards are grouped into type rows in a fixed order: Individuals, then
// Businesses, then Trusts.
const CARD_GROUPS = [
  { title: "Individuals", match: isIndividual },
  { title: "Businesses", match: (e) => e.kind === "business" },
  { title: "Trusts", match: (e) => e.kind === "trust" },
];

async function renderEntityCollection(layout) {
  const current = renderGuard();
  const settings = await fetchRules();
  if (!current()) return;
  const entities = getEntities();
  let body;
  if (layout === "cards") {
    const ordered = orderedForCards(entities);
    const groupsWrap = el("div", { class: "k-etgroups" });
    for (const g of CARD_GROUPS) {
      const items = ordered.filter(g.match);
      if (!items.length) continue;                 // hide empty type rows
      const strip = el("div", { class: "k-etstrip" }, items.map((e) => entityTile(e, settings)));
      enableCardDrag(strip, groupsWrap);            // reorder within the row; persist the full order
      groupsWrap.appendChild(el("section", { class: "k-etgroup" }, [
        el("div", { class: "k-etgroup__h" }, [el("h2", { text: g.title }), el("span", { class: "k-etgroup__count", text: String(items.length) })]),
        strip,
      ]));
    }
    body = el("div", {}, [
      el("p", { class: "k-relcaption k-relcaption--top", text: "Drag cards to rearrange them. Your order is saved on this device." }),
      groupsWrap,
    ]);
  } else {
    body = entityTable(entities, settings);
  }

  // Summary stats across all entities (same treatment as the Assets table).
  const businesses = entities.filter((e) => entityCategory(e) === "Business").length;
  const individuals = entities.filter((e) => entityCategory(e) === "Individual").length;
  const trusts = entities.filter((e) => entityCategory(e) === "Trust").length;
  const totalAssets = entities.reduce((s, e) => s + e.assets.length, 0);
  const totalGaps = entities.reduce((s, e) => s + entitySummary(e, settings).gaps, 0);
  const totalValue = entities.reduce((s, e) => s + entityValue(e), 0);
  const mix = [entities.some((e) => e.kind === "personal") ? (viewing() ? "the client" : "you") : null,
    businesses ? `${businesses} ${businesses === 1 ? "business" : "businesses"}` : null,
    individuals ? `${individuals} individual${individuals === 1 ? "" : "s"}` : null,
    trusts ? `${trusts} trust${trusts === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  const stats = el("div", { class: "k-astats" }, [
    statTile("Entities", String(entities.length), mix || "in your account"),
    statTile("Assets", String(totalAssets), "across your entities"),
    statTile("Coverage gaps", String(totalGaps), totalGaps ? "review recommended" : "none open"),
    statTile("Total value", money(totalValue) || "$0", "insured value on file"),
  ]);

  const view = page("list", [
    ...entitiesHead(layout),
    entities.length ? el("div", {}, [stats, body]) : el("div", { class: "k-empty", text: viewing() ? "No entities yet." : "No entities yet. Add the person, business or trust you want to protect." }),
  ]);
  mount(view);
}

export function renderKeepEntityList() { return renderEntityCollection("rows"); }
export function renderKeepEntityGrid() { return renderEntityCollection("cards"); }

export function renderKeepEntities() {
  // Redraw only the chart on a control change; the toolbar keeps its own state.
  const host = el("div", { class: "k-relhost" });
  const drawMap = () => { host.textContent = ""; host.appendChild(relationshipMap()); };
  const edit = !viewing() && getEntities().some(canHaveOwners) && el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Edit owners" });
  if (edit) edit.addEventListener("click", () => editOwners({ opener: edit }));
  const tools = relToolbar(drawMap, host, edit);
  drawMap();
  const view = page("list", [
    ...entitiesHead("map"),
    tools,
    host,
    ownersKnown() ? null : el("p", { class: "k-relcaption", attrs: { role: "status" }, text: "The owners couldn't be loaded, so no lines are drawn. Please reload the page." }),
    el("p", { class: "k-relcaption", text: "Each arrow points from an owner to what it owns; the bar on an entity shows its ownership split, coloured by owner type (blue people, red businesses, grey trusts). Use the controls above to re-orient, regroup, focus on one entity, declutter, or mark each entity's coverage gaps or next renewal. Drag anywhere to move the map; tap an entity you manage to open it." }),
  ]);
  mount(view);
}

export async function renderKeepEntity(id) {
  // No id (the Entities tab lands here) → open the client's own "Me" entity.
  const entity = getEntity(id) || primaryEntity();
  if (!entity) return renderKeepEntityList();
  const current = renderGuard();
  const settings = await fetchRules();
  if (!current()) return;
  const sum = entitySummary(entity, settings);
  const value = entityValue(entity);
  const subtype = entitySubtype(entity);

  // Entities this one owns — the out-edges of the ownership graph, each with its
  // stake — so the page shows the holdings, not just what this entity is made of.
  const map = getMapData();
  const owned = map.edges
    .filter((e) => e.from === entity.id && Number.isFinite(parsePct(e.stake)))
    .map((e) => ({ ent: getEntity(e.to), name: (map.nodes.find((n) => n.id === e.to) || {}).name, pct: parsePct(e.stake), stake: e.stake }))
    .filter((o) => o.ent || o.name)
    .sort((a, b) => b.pct - a.pct);

  // Overview band: identity on the left, the headline insured value on the right,
  // the primary action at the end. The at-a-glance figure leads the page. Every
  // type shows its detailed line icon (the entity name sits right beside it).
  const bandAvatar = entityAvatar(entity);
  const band = el("div", { class: "k-eband" }, [
    bandAvatar,
    el("div", { class: "k-eband__who" }, [
      el("div", { class: "k-eband__name" }, [
        el("h1", { text: entity.name }),
        el("span", { class: "k-et", text: entityCategory(entity) }),
      ]),
      (() => {
        const line = [subtype !== "—" ? subtype : null, entityIndustry(entity)].filter(Boolean).join(" · ");
        return line ? el("div", { class: "k-eband__sub", text: line }) : null;
      })(),
    ]),
    el("div", { class: "k-eband__hero" }, [
      el("div", { class: "k-eband__herok", text: "Insured value" }),
      el("div", { class: "k-eband__herov", text: value ? money(value) : "—" }),
    ]),
  ]);

  // Inline metric row (no boxes) — the secondary figures read as one scannable line.
  const metric = (k, v, warn) => el("div", { class: "k-emetric" }, [
    el("div", { class: "k-emetric__k", text: k }),
    el("div", { class: `k-emetric__v${warn ? " k-emetric__v--warn" : ""}`, text: v }),
  ]);
  const metrics = el("div", { class: "k-emetrics" }, [
    metric("Assets", String(sum.assets)),
    metric("Coverage in place", String(sum.inPlace)),
    metric("Coverage gaps", String(sum.gaps), sum.gaps > 0),
    metric("Entities owned", String(owned.length)),
  ]);

  // Entities owned — kept nested INSIDE the entity frame (divided by a rule), so the
  // entity and what it owns stay one connected card, exactly as before.
  const ownedBlock = owned.length ? el("div", { class: "k-eowned" }, [
    el("h2", { class: "k-lbl", text: "Entities owned" }),
    el("div", { class: "k-owned" }, owned.map((o) => {
      const e = o.ent;
      const kids = [
        e ? entityAvatar(e) : null,
        el("span", { class: "k-ownrow__name", text: o.name || (e && e.name) || "Entity" }),
        el("span", { class: "k-ownrow__pct", text: `${o.stake || `${o.pct}%`} owned` }),
      ];
      return e
        ? el("a", { class: "k-ownrow k-ilink", attrs: { href: `#/keep/entity/${e.id}` } }, kids)
        : el("div", { class: "k-ownrow" }, kids);
    })),
  ]) : null;
  // Who owns this one, with the control to change it.
  const editOwnersButton = !viewing() && canHaveOwners(entity) && el("button", { class: "btn btn-secondary", attrs: { type: "button" }, text: "Edit owners" });
  if (editOwnersButton) editOwnersButton.addEventListener("click", () => editOwners({ entityId: entity.id, opener: editOwnersButton }));
  const owners = canHaveOwners(entity) ? getOwners(entity.id).map((r) => ({ ...r, ent: getEntity(r.from) })).filter((r) => r.ent) : [];
  const ownersBlock = canHaveOwners(entity) ? el("div", { class: "k-eowned k-eowners" }, [
    el("div", { class: "k-eowners__head" }, [el("h2", { class: "k-lbl", text: "Owned by" }), editOwnersButton]),
    owners.length
      ? el("div", { class: "k-owned" }, owners.map((r) => el("a", { class: "k-ownrow k-ilink", attrs: { href: `#/keep/entity/${r.ent.id}` } }, [
        entityAvatar(r.ent), el("span", { class: "k-ownrow__name", text: r.ent.name }),
        el("span", { class: "k-ownrow__pct", text: [r.role, r.stake].filter(Boolean).join(" · ") }),
      ])))
      : el("p", { class: "k-eowners__none", text: ownersKnown() ? "No owners recorded yet." : "The owners couldn't be loaded. Please reload the page." }),
  ]) : null;
  // The whole entity frame: identity, metrics, owners, entities owned.
  const entityFrame = el("section", { class: "k-epanel" }, [band, metrics, ownersBlock, ownedBlock]);

  // The assets frame, beside the entity frame: what needs attention first, each
  // row's status in the same colours the home page gives it.
  const rank = (st) => (st.label === "Not insured" ? 0 : ["gap", "rec", "ok"].indexOf(st.cls) + 1);
  const TONE = { rec: "", ok: " k-exp--ok" };
  const { items } = reviewEntities([entity], settings);
  const statusOf = (a) => {
    const st = assetStatus(a, settings, entityPolicies(entity));
    const fixes = items.find((i) => i.asset === a).findings.filter((f) => f.group === "fix").length;
    // Cover that is in place but ending, or too low, is not "Protected".
    return fixes && st.cls !== "gap" ? { cls: "gap", icon: "alert", label: `${fixes} to fix` } : st;
  };
  const assets = entity.assets.map((a) => ({ a, st: statusOf(a) })).sort((x, y) => rank(x.st) - rank(y.st));
  const assetRow = ({ a, st }) => el("a", { class: "k-att", attrs: { href: `#/keep/asset/${a.id}` } }, [
    el("span", { class: "k-att__ic" }, [icon(assetMeta(a.type).icon, { size: 20 })]),
    el("span", { class: "k-att__main" }, [
      el("span", { class: "k-att__t", text: a.name }),
      // addAsset writes value: null when the optional estimated-value field is
      // left blank, which rendered "Home · " with a separator and nothing after.
      el("span", { class: "k-att__s", text: a.value != null ? `${a.meta} · ${money(a.value)}` : a.meta }),
    ]),
    el("span", { class: `k-exp${st.cls === "gap" ? (st.label === "Not insured" ? " k-exp--exp" : " k-exp--warn") : TONE[st.cls]}` }, [
      icon(st.icon, { size: 14 }), el("span", { text: st.label }),
    ]),
  ]);
  // Listed under their partner, and counted there only.
  const joint = ownedWith(entity.id);
  const assetsFrame = el("section", { class: "k-ecol k-eassetframe" }, [
    el("div", { class: "k-ecol__h" }, [
      el("div", { class: "k-ecol__ht" }, [el("h2", { class: "k-lbl", text: "Assets in this entity" }), entity.assets.length ? el("span", { class: "k-ecol__cnt", text: String(entity.assets.length) }) : null]),
      el("a", { class: "btn btn-primary", attrs: { href: `#/keep/add-asset/${entity.id}` } }, [icon("plus", { size: 18 }), el("span", { text: "Add asset" })]),
    ]),
    entity.assets.length
      ? el("div", { class: "k-report__list" }, assets.map(assetRow))
      : joint.length ? null : el("p", { class: "k-setnote", text: viewing() ? "No assets yet." : "No assets yet. Add a home, vehicle or valuable to check its cover." }),
  ]);

  if (joint.length) assetsFrame.append(
    el("div", { class: "k-ecol__h k-joint__h" }, [el("div", { class: "k-ecol__ht" }, [el("h2", { class: "k-lbl", text: "Owned together" }), el("span", { class: "k-ecol__cnt", text: String(joint.length) })])]),
    el("div", { class: "k-report__list" }, joint.map((a) => el("a", { class: "k-att", attrs: { href: `#/keep/asset/${a.id}` } }, [
      el("span", { class: "k-att__ic" }, [icon(assetMeta(a.type).icon, { size: 20 })]),
      el("span", { class: "k-att__main" }, [el("span", { class: "k-att__t", text: a.name }), el("span", { class: "k-att__s", text: `Listed under ${getEntity(a._entityId).name}` })]),
    ]))),
  );

  const view = page("list", [
    el("div", { class: "k-rechead" }, [backLink("#/keep/list", "entities"), entityActions(entity)]),
    el("div", { class: "k-esplit" }, [entityFrame, assetsFrame]),
  ]);
  mount(view);
}
