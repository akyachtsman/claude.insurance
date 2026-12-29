// keep/views/assets.js — the Assets domain of the Keep portal.
// The all-assets table, the asset detail page (with its value & depreciation
// schedule), and the add-asset picker flow. Extracted from views/keep.js; hangs
// in the shared chrome from shell.js. Public: renderKeepAssets / renderKeepAsset
// / renderKeepAddAsset.
import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { assetMeta } from "../logic/asset-meta.js";
import { analyzeAsset, entityPolicies } from "../logic/analysis.js";
import { inForceNote, renewalCounts } from "../logic/policies.js";
import { isPending } from "../logic/requests.js";
import { askedAbout, reviewEntities } from "../logic/standards.js";
import { depreciationFor, depreciationMilestones } from "../logic/depreciation.js";
import { fetchRules, findAsset, addAsset, ensureData, getAllAssets, getEntities, loadEnhancementRequests, viewing } from "../../supabase.js";
import { assetFilters } from "../logic/filters.js";
import { assetActions } from "./dialogs.js";
import { filteredTable } from "./browse.js";
import { coverageDropdown, loadCoverageList } from "./coverage-details.js";
import { canAskWhatIf } from "./what-if-view.js";
import { placeLine } from "./place.js";
import { assetStorms } from "./storm-view.js";
import { BROKER_NAME, page, renderGuard, backLink, originBackRow, originHref, money, cic, assetTypeLabel, assetTypeIcon, coveragePill, policiesSection, sortableTable, statTile, setButtonBusy, ilink, field, formError, detailSection, noticePanel } from "./shell.js";

// The table under its filters. Default sort: Entity; a whole row opens the asset.
function assetBrowser(columns, rows, params) {
  const table = sortableTable(columns, rows, { defaultIdx: 3, defaultDir: 1, rowHref: (r) => `#/keep/asset/${r.asset.id}`, rowClass: (r) => (r.entity ? "" : "k-trorphan") });
  table.wrap.classList.add("k-atable");
  return filteredTable({ route: "#/keep/assets", params, rows, filters: assetFilters(rows, assetTypeLabel), table, noun: ["asset", "assets"] });
}

// Assets — every asset across all entities in one table, sorted by clicking the
// column headers (defaults to Entity). Assets whose entity didn't load (true
// orphans) are flagged; the "￿" sort key keeps them last when sorting by
// Entity ascending.
export function renderKeepAssets(params) {
  const rows = getAllAssets();          // [{ asset, entity|null }]
  const orphanCount = rows.filter((r) => !r.entity).length;

  function entityCell(entity) {
    if (!entity) return el("span", { class: "k-orphanbadge", text: "Orphan · no entity" });
    return ilink(`#/keep/entity/${entity.id}`, entity.name);
  }

  const columns = [
    // Leading column: the detailed, frame-less asset-type picture. No `get` → not sortable.
    { label: "", cell: (r) => assetTypeIcon(r.asset) },
    { label: "Asset", get: (r) => r.asset.name, cell: (r) => ilink(`#/keep/asset/${r.asset.id}`, r.asset.name) },
    { label: "Type", get: (r) => assetTypeLabel(r.asset), cell: (r) => el("span", { text: assetTypeLabel(r.asset) }) },
    { label: "Entity", get: (r) => (r.entity ? r.entity.name : "￿"), cell: (r) => entityCell(r.entity) },
    { label: "Value", get: (r) => r.asset.value || 0, cell: (r) => el("span", { text: r.asset.value ? money(r.asset.value) : "—" }) },
    // Summary of the type's actual-cash-value depreciation (full schedule lives
    // on the asset detail page). Non-depreciating types read "Holds value".
    { label: "Depreciation", phone: false, get: (r) => depreciationFor(r.asset).annual, cell: (r) => {
      const d = depreciationFor(r.asset);
      return d.depreciates
        ? el("span", { text: `−${money(d.annual)}/yr` })
        : el("span", { class: "k-dep-hold", text: r.asset.value ? "Holds value" : "—" });
    } },
    { label: "Policies", get: (r) => (r.asset.policies || []).length, cell: (r) => el("span", { text: String((r.asset.policies || []).length) }) },
  ];

  // Summary stats across the whole table.
  const totalValue = rows.reduce((s, r) => s + (r.asset.value || 0), 0);
  const counts = renewalCounts(rows.flatMap((r) => r.asset.policies || []));
  const uninsured = rows.filter((r) => !(r.asset.policies || []).length).length;
  const insuredEntities = new Set(rows.filter((r) => r.entity).map((r) => r.entity.id)).size;

  const view = page("assets", [
    // Credited by the `assets` and `asset` topics. Its siblings `#/keep/list` and
    // `#/keep/grid` already carry this; it was the odd one out.
    originBackRow(),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: "Assets" }),
        el("p", { class: "k-sub", text: `Every asset across your entities — ${rows.length} on file${orphanCount ? ` · ${orphanCount} orphan${orphanCount === 1 ? "" : "s"}` : ""}.` }),
      ]),
      el("a", { class: "btn btn-primary", attrs: { href: "#/keep/add-asset" } }, [icon("plus", { size: 18 }), el("span", { text: "Add asset" })]),
    ]),
    el("div", { class: "k-astats" }, [
      statTile("Assets", String(rows.length), `across ${insuredEntities} ${insuredEntities === 1 ? "entity" : "entities"}`),
      statTile("Total value", money(totalValue) || "$0", "insured value on file"),
      statTile("Active policies", String(counts.active), inForceNote(counts)),
      statTile("Uninsured", String(uninsured), uninsured ? "no policy yet" : "all covered"),
    ]),
    rows.length
      ? assetBrowser(columns, rows, params)
      : el("div", { class: "k-empty", text: viewing() ? "No assets yet." : "No assets yet — use Add asset to add one." }),
  ]);
  mount(view);
}

// Value & depreciation panel for the asset detail page. Depreciating types show
// a milestone actual-cash-value (ACV) schedule; non-depreciating types show a
// short "holds value" note. Returns null when the asset has no value to project.
function depreciationSection(asset) {
  if (!asset || !asset.value) return null;
  const d = depreciationFor(asset);

  if (!d.depreciates) {
    return detailSection("Value & depreciation", "How this asset's insurable value changes over time", [
      el("div", { class: "k-panel" }, [
        el("p", { class: "k-crow__why", text: "This asset type typically holds its value or appreciates, so no actual-cash-value depreciation is applied. Coverage is written on a replacement-cost or agreed-value basis." }),
      ]),
    ]);
  }

  const yearLabel = (y) => (y === 0 ? "Today" : `Year ${y}`);
  const head = el("tr", {}, ["When", "Replacement value", "Actual cash value", "Depreciated"].map((t, i) =>
    el("th", i === 0 ? {} : { class: i === 1 ? "k-depnum k-deprc" : "k-depnum" }, [el("span", { text: t })])));
  const body = depreciationMilestones(d).map((row) => el("tr", {}, [
    el("td", { text: yearLabel(row.year) }),
    el("td", { class: "k-depnum k-deprc", text: money(row.rc) }),
    el("td", { class: "k-depnum k-depacv", text: money(row.acv) }),
    el("td", { class: "k-depnum", text: row.dep ? `−${money(row.dep)}` : "—" }),
  ]));

  return detailSection("Value & depreciation", "Estimated actual cash value (ACV) as this asset ages — replacement cost minus depreciation", [
    el("div", { class: "k-itable-wrap k-deptable" }, [
      el("table", { class: "k-itable" }, [el("thead", {}, [head]), el("tbody", {}, body)]),
    ]),
    el("p", { class: "k-depfoot", text: `Replacement value ${money(asset.value)}. Straight-line over ~${d.life} years to a ${Math.round(d.salvage * 100)}% salvage floor — about ${money(d.annual)}/year. Estimate only; a claim paid on a replacement-cost basis is not reduced by this depreciation.` }),
  ]);
}

export async function renderKeepAsset(params, id) {
  const found = findAsset(id);
  if (!found) return renderKeepAssets(new URLSearchParams()); // unknown asset → the assets list, not entities
  const { entity, asset } = found;
  const current = renderGuard();
  const [settings, requests, list] = await Promise.all([fetchRules(), loadEnhancementRequests(), loadCoverageList(asset)]);
  if (!current()) return;
  const { mustHave, recommended } = analyzeAsset(asset, settings, entityPolicies(entity));
  // What is wrong is the Coverage review's answer for this asset, so the two pages
  // agree; the cover rows below only say what is in place.
  const review = reviewEntities([entity || { assets: [asset] }], settings).items.find((i) => i.asset === asset);
  const open = requests.filter((r) => isPending(r.status));
  // Falls back to the neutral `other` marker for any asset type not in
  // ASSET_META, so the detail page never blanks out.
  const meta = assetMeta(asset.type);

  // `tier` is why the cover is on the list at all: the asset type's core cover,
  // or advice from its value, location and risk.
  const covers = [...mustHave.map((c) => ({ ...c, tier: "Must have" })), ...recommended.map((c) => ({ ...c, tier: "Recommended" }))];
  const findingRow = (f) => {
    const cover = covers.find((c) => c.id === f.id);
    const label = f.group === "missing" ? "Request this cover" : "Ask my broker";
    return coverRow(cover ? cover.icon : "alert", f.title, cover ? `${cover.tier}. ${f.why}` : f.why,
      askedAbout(review, f.id, open)
        ? el("a", { class: "btn", attrs: { href: "#/keep/requests" } }, [icon("check", { size: 16 }), el("span", { text: "Asked · see request" })])
        : el("a", { class: "btn", attrs: { href: `#/keep/request?asset=${encodeURIComponent(asset.id)}&cover=${encodeURIComponent(f.id)}`, "aria-label": `${label}: ${f.title}` }, text: label }));
  };
  const missing = review.findings.filter((f) => f.group === "missing");
  const fixes = review.findings.filter((f) => f.group === "fix");
  const rest = covers.filter((c) => c.status !== "gap");

  const coverage = list ? coverageDropdown(asset, entity, list) : null;
  const sections = [
    el("div", { class: "k-rechead" }, [backLink("#/keep/assets", "assets"), assetActions(asset, entity)]),
    el("div", { class: "k-ahero" }, [
      el("div", { class: "k-ahero__top" }, [
        el("div", { class: "k-ahero__who" }, [
          el("span", { class: `k-cic k-cic--${meta.cic}` }, [icon(meta.icon, { size: 24 })]),
          el("div", {}, [
            el("h1", { text: asset.name }),
            el("div", { class: "k-facts" }, [
              entity ? el("span", {}, [el("span", { text: "Owned by " }), ilink(`#/keep/entity/${entity.id}`, entity.name)]) : null,
              ...asset.facts.map((f) => el("span", { text: f })),
              asset.value ? el("span", {}, [el("span", { text: "Est. " }), el("b", { text: money(asset.value) })]) : null,
            ]),
            placeLine(asset),
          ]),
        ]),
        coverage && coverage.control,
        el("a", { class: "btn k-shop__cta", attrs: { href: `#/keep/shop/${asset.id}` } }, [icon("search", { size: 18 }), el("span", { text: "Shop this asset" })]),
      ]),
      coverage && coverage.list,
    ]),
  ];

  sections.push(assetStorms(asset, entity));

  // What is wrong comes before the records that show it.
  if (missing.length || fixes.length) {
    const bare = mustHave.length && mustHave.every((c) => c.status === "gap");
    const said = [
      missing.length ? `${missing.length} cover${missing.length === 1 ? " is" : "s are"} missing` : "",
      fixes.length ? `${fixes.length} thing${fixes.length === 1 ? " needs" : "s need"} fixing` : "",
    ].filter(Boolean).join(" and ");
    sections.push(noticePanel(bare ? "out" : "gap", bare ? "This asset is not insured" : said,
      viewing() ? `${BROKER_NAME} can say what's available and what it costs.` : `Ask here and ${BROKER_NAME} will tell you what's available and what it costs.`, [...missing, ...fixes].map(findingRow)));
  } else if (review.analyzed) {
    sections.push(noticePanel("ok", "No gaps found", "Every cover this asset should carry is in place."));
  }

  sections.push(el("div", { class: "k-two" }, [
    el("div", {}, [
      policiesSection(asset),
      canAskWhatIf(asset) ? el("p", { class: "k-wilink" }, [
        el("a", { class: "btn btn-secondary", attrs: { href: `#/keep/what-if?asset=${asset.id}` }, text: "What if something happened to it?" }),
      ]) : null,
    ]),
    el("div", {}, [
      rest.length ? detailSection("Coverage check", "What is in place, and what is worth asking about", [
        el("div", { class: "k-panel" }, rest.map((c) => coverRow(c.icon, c.title, `${c.tier}. ${c.why}`, coveragePill(c.status)))),
      ]) : null,
      depreciationSection(asset),
    ]),
  ]));

  sections.push(el("div", { class: "k-disc" }, [
    el("span", { text: "This is educational guidance, " }),
    el("b", { text: "not a quote, price or bound policy" }),
    el("span", { text: ". Your licensed broker confirms what's available and what it costs." }),
  ]));

  mount(page("assets", sections));
}

// One cover: what it is, why it matters, and its status or the button that asks for it.
function coverRow(iconName, title, why, action) {
  return el("div", { class: "k-crow" }, [
    el("span", { class: "k-crow__ic" }, [icon(iconName, { size: 22 })]),
    el("div", { class: "k-crow__main" }, [el("h3", { class: "k-crow__name", text: title }), el("p", { class: "k-crow__why", text: why })]),
    action,
  ]);
}

// The cover an asset being added should carry, redrawn as its value and owner are
// chosen. A policy that follows the person, such as an umbrella, already counts.
function coverPreview(type, settings) {
  const summary = el("p", { class: "k-sub", attrs: { role: "status" } });
  const list = el("div", { class: "k-panel" });
  const node = el("section", { class: "k-preview", attrs: { "aria-labelledby": "cover-preview" } }, [
    el("h2", { attrs: { id: "cover-preview" }, text: "Cover it should carry" }), summary, list,
  ]);
  function update(value, entity) {
    const { mustHave, recommended } = analyzeAsset({ type, value, policies: [], held: [], attrs: {} }, settings, entityPolicies(entity));
    const covers = [...mustHave, ...recommended];
    const count = (status) => covers.filter((c) => c.status === status).length;
    node.hidden = !covers.length;
    const words = [[count("gap"), "to arrange"], [count("suggested"), "worth asking about"], [count("in-place"), "already in place"]]
      .filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(", ");
    if (summary.textContent !== words) summary.textContent = words;
    list.replaceChildren(...covers.map((c) => coverRow(c.icon, c.title, c.why, coveragePill(c.status, "To arrange"))));
  }
  return { node, update };
}

// Asset choices grouped by section. `type` is the underlying category that
// drives icon + coverage analysis (home/auto/watercraft/valuables/commercial-*/
// other); `label` is the specific kind stored on the asset and shown in lists.
// `entity: true` diverts to the add-entity flow (a business is an entity).
const ASSET_GROUPS = [
  { title: "Property", items: [
    { type: "home", label: "Home", sub: "Single-family you own & live in", icon: "home" },
    { type: "home", label: "Condo", sub: "Condominium unit", icon: "home" },
    { type: "home", label: "Townhouse", sub: "Attached home you own", icon: "home" },
    { type: "home", label: "Rental property", sub: "You rent it to others", icon: "commercial-property" },
    { type: "home", label: "Vacation / second home", sub: "A home you don't live in full-time", icon: "home" },
    { type: "home", label: "Mobile / manufactured home", sub: "Manufactured housing", icon: "home" },
    { type: "other", label: "Land / vacant lot", sub: "Undeveloped land you own", icon: "shield" },
    { type: "commercial-space", label: "Commercial property", sub: "Office, retail or space you own", icon: "commercial-property" },
  ] },
  { title: "Vehicles", items: [
    { type: "auto", label: "Car, truck or SUV", sub: "Personal vehicle", icon: "auto" },
    { type: "auto", label: "Motorcycle", sub: "Motorcycle or scooter", icon: "auto" },
    { type: "auto", label: "RV / motorhome", sub: "Recreational vehicle", icon: "auto" },
    { type: "auto", label: "ATV / off-road", sub: "ATV, UTV or dirt bike", icon: "auto" },
    { type: "watercraft", label: "Boat / watercraft", sub: "Boat, yacht or jet ski", icon: "boat" },
    { type: "commercial-auto", label: "Commercial vehicle", sub: "Van or truck used for business", icon: "commercial-auto" },
  ] },
  { title: "Valuables & belongings", items: [
    { type: "valuables", label: "Jewelry & watches", sub: "Rings, watches, fine jewelry", icon: "gem" },
    { type: "valuables", label: "Fine art", sub: "Paintings, sculpture", icon: "gem" },
    { type: "valuables", label: "Collectibles", sub: "Wine, coins, memorabilia", icon: "gem" },
    { type: "valuables", label: "Firearms", sub: "Guns & related equipment", icon: "gem" },
    { type: "valuables", label: "Electronics & equipment", sub: "High-value gear", icon: "gem" },
    { type: "commercial-space", label: "Commercial equipment", sub: "Tools, machinery, inventory", icon: "briefcase" },
  ] },
  { title: "Business", folded: true, items: [
    { type: "business", label: "Restaurant", sub: "Full-service or fast casual", icon: "briefcase" },
    { type: "business", label: "Café / coffee shop", sub: "Coffee, bakery, quick-serve", icon: "briefcase" },
    { type: "business", label: "Bar / nightclub", sub: "Tavern, brewery, lounge", icon: "briefcase" },
    { type: "business", label: "Hotel / hospitality", sub: "Hotel, motel, B&B", icon: "briefcase" },
    { type: "business", label: "Retail store", sub: "Shop, boutique, showroom", icon: "briefcase" },
    { type: "business", label: "Grocery / convenience", sub: "Market, deli, convenience", icon: "briefcase" },
    { type: "business", label: "E-commerce / online", sub: "Online store or marketplace", icon: "briefcase" },
    { type: "business", label: "Salon / spa / barber", sub: "Beauty & personal care", icon: "briefcase" },
    { type: "business", label: "Gym / fitness", sub: "Studio, gym, wellness", icon: "briefcase" },
    { type: "business", label: "Auto service", sub: "Repair, body, detailing", icon: "briefcase" },
    { type: "business", label: "Medical / dental practice", sub: "Clinic, dental, therapy", icon: "briefcase" },
    { type: "business", label: "Professional services", sub: "Law, accounting, consulting", icon: "briefcase" },
    { type: "business", label: "Real estate / property mgmt", sub: "Brokerage, landlord, PM", icon: "briefcase" },
    { type: "business", label: "Construction / contractor", sub: "GC, remodeler, developer", icon: "briefcase" },
    { type: "business", label: "Trades", sub: "Electrical, plumbing, HVAC", icon: "briefcase" },
    { type: "business", label: "Manufacturing", sub: "Production or fabrication", icon: "briefcase" },
    { type: "business", label: "Warehouse / distribution", sub: "Storage, wholesale, 3PL", icon: "briefcase" },
    { type: "business", label: "Transportation / logistics", sub: "Trucking, delivery, rideshare", icon: "briefcase" },
    { type: "business", label: "Farm / agriculture", sub: "Farm, ranch, vineyard", icon: "briefcase" },
    { type: "business", label: "Childcare / education", sub: "Daycare, school, tutoring", icon: "briefcase" },
    { type: "business", label: "Nonprofit / charity", sub: "Charitable or member org", icon: "briefcase" },
    { type: "business", label: "Other business", sub: "Any other operating business", icon: "briefcase" },
  ] },
  { title: "Other", items: [
    { type: "other", label: "Other asset", sub: "Anything else of value", icon: "shield" },
  ] },
];

// Progress header with a working Back control (onBack is a callback).
function kProgress(stepNum, totalSteps, onBack) {
  const back = el("button", { class: "link-action", attrs: { type: "button" } }, [icon("arrow-right", { size: 18, class: "icon-flip" }), el("span", { text: "Back" })]);
  back.addEventListener("click", onBack);
  return el("div", { class: "k-progress" }, [
    el("div", { class: "k-progress__top" }, [back, el("span", { class: "k-progress__text", text: `Step ${stepNum} of ${totalSteps}` })]),
    el("div", { class: "k-track" }, [el("i", { attrs: { style: `width:${Math.round((stepNum / totalSteps) * 100)}%` } })]),
  ]);
}

// Add asset: step 1 pick a type, step 2 name it + pick the entity, then write.
export async function renderKeepAddAsset(preselectEntityId) {
  const entities = getEntities();
  // An asset has to belong to an entity, so with none there is nothing to pick.
  // The entity <select> only gets a placeholder when length > 1, so at zero it
  // rendered EMPTY and submitting showed "Choose which entity this belongs to."
  // for a control that offered no choice — an error the user could not act on.
  // A freshly invited client with no entities yet lands here from the Add menu.
  if (!entities.length) { go("#/keep/add-entity"); return; }
  const current = renderGuard();
  const settings = await fetchRules();
  if (!current()) return;
  // When launched from an entity's page (#/keep/add-asset/:id) the new asset
  // should belong to that entity, not silently default to the first one.
  const preselect = entities.some((e) => e.id === preselectEntityId) ? preselectEntityId : null;
  const state = { step: 1, type: null, label: null };

  function chooseType(c) {
    if (c.entity) { go("#/keep/add-entity"); return; }
    state.type = c.type; state.label = c.label; state.step = 2; render();
  }

  function choiceBtn(c) {
    const btn = el("button", { class: "k-choice", attrs: { type: "button" } }, [
      el("span", { class: "k-cic" }, [icon(c.icon, { size: 26 })]),
      el("span", { class: "k-choice__label" }, [el("span", { text: c.label }), el("small", { text: c.sub })]),
    ]);
    btn.addEventListener("click", () => chooseType(c));
    return btn;
  }

  // A group of types. `folded` groups start as one button: Business alone has 22
  // types, more than all the others together. Searching looks inside it.
  function choiceGroup(g) {
    const choices = g.items.map((c) => ({ btn: choiceBtn(c), hay: `${g.title} ${c.label} ${c.sub}`.toLowerCase() }));
    const list = el("div", { class: "k-choices" }, choices.map((c) => c.btn));
    const opener = g.folded ? el("button", { class: "btn btn--block k-choicegroup__open", attrs: { type: "button", "aria-expanded": "false" } }, [
      el("span", { text: `Choose from ${g.items.length} kinds of ${g.title.toLowerCase()}` }), icon("arrow-right", { size: 18, class: "k-chev" }),
    ]) : null;
    let open = !g.folded;
    const box = el("section", { class: "k-choicegroup" }, [el("h2", { text: g.title }), opener, list]);
    function show(q) {
      let hits = 0;
      for (const c of choices) { c.btn.hidden = !!q && !c.hay.includes(q); if (!c.btn.hidden) hits += 1; }
      box.hidden = !hits;
      list.hidden = !q && !open;
      if (opener) {
        opener.hidden = !!q;
        opener.classList.toggle("is-open", open);
        opener.setAttribute("aria-expanded", String(open));
      }
      return hits;
    }
    if (opener) opener.addEventListener("click", () => { open = !open; show(""); });
    show("");
    return { box, show };
  }

  function stepOne() {
    const groups = ASSET_GROUPS.map(choiceGroup);
    const none = el("p", { class: "k-docs-empty", attrs: { role: "status" } });
    const search = el("input", { class: "k-docsearch", attrs: { type: "search", placeholder: "Search, for example “condo” or “bakery”", "aria-label": "Search asset types" } });
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      const hits = groups.reduce((n, g) => n + g.show(q), 0);
      none.textContent = hits ? "" : "Nothing matches. Try another word, or choose “Other asset”.";
      if (!hits) groups[groups.length - 1].show("");
    });
    return page("assets", [
      kProgress(1, 2, () => go(originHref("#/keep"))),
      el("h1", { class: "k-h1", text: "What would you like to add?" }),
      el("p", { class: "k-sub", text: "Pick a type and we'll ask only what's needed, then analyze the coverage it should carry." }),
      search, none,
      ...groups.map((g) => g.box),
      // A business/LLC is the legal entity that holds assets; the operating
      // business itself (restaurant, shop…) is one of those assets.
      el("p", { class: "k-choicenote" }, [
        el("span", { text: "A business or LLC is a legal " }),
        el("a", { attrs: { href: "#/keep/add-entity" }, text: "entity" }),
        el("span", { text: " — create it first, then add its operating business and assets to it." }),
      ]),
    ]);
  }

  function stepTwo() {
    const lower = state.label.toLowerCase();
    const nameInput = el("input", { attrs: { type: "text", placeholder: "e.g. 123 Marina Way" } });
    const valueInput = el("input", { attrs: { type: "number", min: "0", placeholder: "Estimated value (optional)" } });
    // With no entity context and more than one entity to choose from, force an
    // explicit pick instead of silently defaulting to the first entity ("Me") —
    // otherwise assets quietly land on the wrong entity.
    const needsPick = !preselect && entities.length > 1;
    const entSelect = el("select", {}, [
      needsPick ? el("option", { attrs: { value: "", disabled: "disabled", selected: "selected" }, text: "Select an entity…" }) : null,
      ...entities.map((e) => el("option", { attrs: { value: e.id }, text: e.name })),
    ].filter(Boolean));
    if (preselect) entSelect.value = preselect;
    const error = formError();
    const submit = el("button", { class: "btn btn-primary btn--block", attrs: { type: "submit" } }, [el("span", { text: `Add ${lower}` }), icon("arrow-right", { size: 20 })]);

    async function create() {
      const name = nameInput.value.trim();
      if (!name) { error.textContent = "Give this asset a name."; return; }
      if (!entSelect.value) { error.textContent = "Choose which entity this belongs to."; return; }
      const done = setButtonBusy(submit, "Adding…");
      const res = await addAsset({
        entityId: entSelect.value, type: state.type, name,
        meta: state.label, value: valueInput.value ? Number(valueInput.value) : null,
      });
      if (!res.ok) {
        error.textContent = res.error || "Could not add the asset.";
        done();
        return;
      }
      await ensureData();
      go(`#/keep/asset/${res.id}`);
    }

    const form = el("form", {}, [
      el("h1", { class: "k-h1", text: `Add a ${lower}` }),
      el("p", { class: "k-sub", text: "Just the basics for now — your broker fills in the policy details." }),
      field("Name", nameInput),
      field("Estimated value", valueInput),
      entities.length > 1 ? field("Belongs to", entSelect) : null,
      submit, error,
    ]);
    form.addEventListener("submit", (e) => { e.preventDefault(); create(); });
    const preview = coverPreview(state.type, settings);
    const update = () => preview.update(Number(valueInput.value) || 0, entities.find((e) => e.id === entSelect.value));
    valueInput.addEventListener("input", update);
    entSelect.addEventListener("change", update);
    update();
    return page("assets", [kProgress(2, 2, () => { state.step = 1; render(); }), form, preview.node], { read: true });
  }

  function render() { mount(state.step === 1 ? stepOne() : stepTwo()); }
  render();
}

