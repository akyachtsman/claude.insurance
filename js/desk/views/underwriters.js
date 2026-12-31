// desk/views/underwriters.js — the underwriter list, one underwriter's page and
// the market finder. The list and the menu's finder have a panel for each state
// (logic/territory.js); a finder opened from an asset uses the asset's own state.
// All three read one directory: the brokerage's own list, or
// while that is empty the invented sample in content/markets.json.
import { el, labelled } from "../../dom.js";
import { getMarkets } from "../../content.js";
import { fetchRules, findAsset, loadDirectory, loadPlacements, loadRequests, refreshData } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import {
  NETWORK, RISK_TYPES, TRAITS, US_STATES, byApproval, companyKind, directoryRows, filterDirectory, findMarkets, stateName,
  findUnderwriter, marketName, networkInfo, traitsFor, valueRange,
} from "../logic/markets.js";
import { TERRITORY, approvals, inPanel, outside, panelName, writingIn } from "../logic/territory.js";
import { coverageRow } from "../logic/coverage.js";
import { mailLink } from "../logic/leads.js";
import { tally } from "../logic/placements.js";
import { assetState } from "../../keep/logic/coverage-details.js";
import { TRAIT_ASKS, answersOf } from "../../keep/logic/underwriting.js";
import { packetLink, placeButton, startsFrom } from "./placements.js";
import { dataTable, deskPage, emptyState, facts, linked, loadFailed, pill, rowLink, searchField, section, selectField, viewState } from "./shell.js";

const typeName = (t) => assetMeta(t).label;
const networkPill = (c) => pill(networkInfo(c).label, networkInfo(c).pill);
const daysText = (d) => (d == null ? "" : `${d} day${d === 1 ? "" : "s"}`);

function sampleNote(directory) {
  return directory.sample ? el("div", { class: "banner d-banner", attrs: { role: "note" }, text: `Sample list. These people and companies are invented; ${directory.canAdd ? "the first underwriter you add replaces them." : "your own list replaces them."}` }) : null;
}

// Null when the brokerage's list could not be read: the sample in its place
// would look like their own people had gone.
async function readDirectory() {
  const own = await loadDirectory();
  if (!own.ok) return null;
  if (own.underwriters.length) return { ...own, canAdd: true };
  return { ...(await getMarkets()), canAdd: own.shared };
}

export async function renderUnderwriters(alive) {
  const directory = await readDirectory();
  if (!alive()) return;
  if (!directory) return deskPage({ active: "underwriters", title: "Underwriters" }, [loadFailed(() => renderUnderwriters(alive))]);
  const rows = directoryRows(directory);
  const elsewhere = outside(rows);
  const st = viewState("underwriters", { query: "", network: "", type: "" });

  const table = (shown, title) => dataTable([
    { label: "Underwriter", sort: (r) => r.underwriter.name, cell: (r) => rowLink(`#/desk/underwriter/${r.underwriter.id}`, r.underwriter.name) },
    { label: "Company", sort: (r) => r.company.name, cell: (r) => r.company.name },
    { label: "Network", cell: (r) => networkPill(r.company) },
    { label: "Writes", cell: (r) => r.underwriter.writes.map(typeName).join(", ") },
    { label: "Insured value", sort: (r) => r.underwriter.min, cell: (r) => valueRange(r.underwriter) },
    { label: "Usual answer", sort: (r) => r.underwriter.days, cell: (r) => daysText(r.underwriter.days) },
  ], shown, title);
  // Approved is always headed, even with nobody in it: a list that opened on
  // the not approved would read as if they were ready to use.
  const noneApproved = (filtered) => el("p", { class: "d-none", text: filtered ? "None of your approved underwriters match."
    : "None yet. When a company appoints you, open its underwriter, choose Edit and set the network answer to In network." });
  const panel = (code) => {
    const mine = inPanel(rows, code), state = panelName(code);
    const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
    const count = el("p", { class: "card-sub" });
    const draw = () => {
      const shown = filterDirectory(mine, st), filtered = Boolean(st.query.trim() || st.network || st.type);
      count.textContent = `${shown.length} of ${mine.length} underwriters in ${state}`;
      const groups = byApproval(shown).filter((g) => g.rows.length || (g.key === "in" && !st.network));
      const none = () => emptyState(filtered ? {
        title: `No underwriters in ${state} match.`, text: "Try a different name, network or asset type.",
        action: { label: "Clear filters", onClick: () => { Object.assign(st, { query: "", network: "", type: "" }); return renderUnderwriters(alive); } },
      } : { title: `No underwriters in ${state} yet.`, text: `A company appears here when its states include ${state}.` });
      results.replaceChildren(...(shown.length ? groups.map((g) => el("section", { class: "d-group", attrs: { "data-group": g.key } }, [
        el("h2", { text: `${g.title} (${g.rows.length})` }), g.rows.length ? table(g.rows, g.title) : noneApproved(filtered),
      ])) : [none()]), ...others());
    };
    // Somebody marked for no state in the territory would otherwise vanish.
    const others = () => {
      const shown = filterDirectory(elsewhere, st), title = `In neither ${TERRITORY.map((t) => t.name).join(" nor ")}`;
      return shown.length ? [el("details", { class: "d-ruled" }, [el("summary", { text: `${title} (${shown.length})` }), table(shown, title)])] : [];
    };
    const set = (k) => (v) => { st[k] = v; draw(); };
    draw();
    return [
      el("div", { class: "toolbar d-toolbar" }, [
        searchField("Search underwriters", st.query, set("query")),
        selectField("Network", [["", "Any"], ...Object.entries(NETWORK).map(([k, n]) => [k, n.label])], st.network, set("network")),
        selectField("Writes", [["", "Any asset"], ...RISK_TYPES.map((t) => [t, typeName(t)])], st.type, set("type")),
      ]),
      count, results,
    ];
  };

  deskPage({ active: "underwriters", title: "Underwriters", sub: "Who you are approved with, who you could approach, and what each one writes.", states: panel,
    actions: directory.canAdd ? [el("a", { class: "btn btn-primary", attrs: { href: "#/desk/underwriter/new" }, text: "Add an underwriter" })] : [] }, [sampleNote(directory)]);
}

export async function renderUnderwriter(id, alive) {
  const [directory, placed] = await Promise.all([readDirectory(), loadPlacements()]);
  if (!alive()) return;
  const back = { href: "#/desk/underwriters", label: "Underwriters" };
  if (!directory) return deskPage({ active: "underwriters", title: "Underwriter", back }, [loadFailed(() => renderUnderwriter(id, alive))]);
  const found = findUnderwriter(directory, id);
  if (!found) {
    deskPage({ active: "underwriters", title: "Underwriter not found", back }, [emptyState({ title: "This underwriter is not on the list.", text: "They may have been taken off it." })]);
    return;
  }
  const { underwriter: u, company: c } = found;
  const record = tally((placed.placements || []).flatMap((p) => p.lines).filter((l) => l.underwriterId === id));
  const bullets = (items) => el("ul", { class: "d-bullets" }, items.map((t) => el("li", { text: t })));
  const traitText = (keys, side) => keys.map((k) => TRAITS[k] && TRAITS[k][side]).filter(Boolean);
  const avoids = traitText(u.declines || [], "out"), likes = traitText(u.welcomes || [], "good");

  deskPage({ active: "underwriters", title: u.name, sub: [u.title, c.name].filter(Boolean).join(", "), back,
    actions: directory.sample ? [] : [el("a", { class: "btn", attrs: { href: `#/desk/underwriter/${u.id}/edit` }, text: "Edit" })] }, [
    sampleNote(directory),
    u.about ? el("p", { class: "d-lead" }, [linked(u.about)]) : null,
    el("div", { class: "grid d-two" }, [
      section("In network?", [
        ...approvals(c).flatMap(({ name, company }) => [
          name ? el("h3", { text: name }) : null,
          el("p", {}, [networkPill(company)]),
          el("p", { text: networkInfo(company).means }),
          facts([["Since", company.since], ["Partner", company.partner]]),
        ]),
        approvals(c)[0].name ? el("h3", { text: "The company" }) : null,
        facts([["Company type", companyKind(c)], ["Market", marketName(c)],
          ["Financial strength", c.strength], ["States", (c.states || []).join(", ")]]),
      ], { id: "network" }),
      section("Contact", ![u.email, u.phone, u.submit].some(Boolean) && u.days == null ? el("p", { text: "No contact details on file." }) : facts([
        ["Email", mailLink(u.email) ? el("a", { attrs: { href: mailLink(u.email) }, text: u.email }) : u.email], ["Phone", u.phone],
        ["How to submit", linked(u.submit)], ["Usual answer", daysText(u.days)],
      ])),
      section("What they write", [
        facts([["Assets", u.writes.map(typeName).join(", ")], ["Insured value", valueRange(u)]]),
        likes.length ? el("h3", { text: "Good at" }) : null, likes.length ? bullets(likes) : null,
        avoids.length ? el("h3", { text: "Passes on" }) : null, avoids.length ? bullets(avoids) : null,
      ]),
      (u.needs || []).length ? section("What to send them", bullets(u.needs)) : null,
      !placed.ok ? section("Our record with them", el("p", { text: "This could not be loaded. Reload the page to try again." })) : record.sent ? section("Our record with them", facts([["Sent", record.sent], ["Quoted", record.quoted], ["Bound", record.bound], ["Declined", record.declined]])) : null,
    ]),
  ]);
}

// What the client has already answered about the asset, or else what its address says.
function known(asset) {
  if (!asset) return { state: "", traits: [] };
  const { values, traits } = answersOf(asset);
  return { state: values.state || assetState(asset), traits };
}

export async function renderFinder(params, alive) {
  const [directory, placed, { ok: requestsOk, requests }, settings] = await Promise.all([readDirectory(), loadPlacements(), loadRequests(), fetchRules(), refreshData()]);
  if (!alive()) return;
  if (!directory) return deskPage({ active: "finder", title: "Market finder" }, [loadFailed(() => renderFinder(params, alive))]);
  // Arriving from an asset starts from what its record knows, its state included;
  // the menu's blank form takes its state from the panel it is in. Each asset, and
  // the menu's blank form, keeps its own answers, so Back restores them and one
  // asset's page never shows another's. When the client's answers have changed
  // since, the form starts again from the new ones.
  const fromAsset = params && params.get("asset");
  const found = fromAsset ? findAsset(fromAsset) : null;
  const start = {
    type: found ? (RISK_TYPES.includes(found.asset.type) ? found.asset.type : "other") : "home",
    value: found && found.asset.value != null ? String(found.asset.value) : "",
    ...known(found && found.asset),
  };
  const startedFrom = JSON.stringify(start);
  const st = viewState(found ? `finder:${fromAsset}` : "finder", { ...start, startedFrom });
  if (st.startedFrom !== startedFrom) Object.assign(st, start, { startedFrom });
  const placedOk = placed.ok && requestsOk, shows = Boolean(found) && placed.shared && !directory.sample;
  const canPlace = shows && placedOk;
  const from = canPlace ? startsFrom(coverageRow({ ...found, requests, settings })) : {};
  const reasons = (list) => el("ul", { class: "d-why" }, list.map((t) => el("li", { text: t })));
  // The form and its results, for one state's panel or, with no code, for an
  // asset, whose own state can still be corrected here.
  const finder = (code) => {
    if (code) st.state = code;
    const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
    const traitBox = el("fieldset", { class: "d-traits" });

    const placeAgain = (id) => { draw(); results.querySelector(`[data-place="${id}"] :is(a, button)`)?.focus(); };
    const draw = () => {
      // Without a state the list would mix those who write in different ones.
      if (!st.state) {
        results.replaceChildren(emptyState({ title: "Choose the asset's state first.", text: "Who can write it depends on the state it is in." }));
        return;
      }
      // Only who writes there: being ruled out by the state is the other panel's business.
      const { matches, ruledOut } = findMarkets(writingIn(directory, st.state), st);
      const unsure = matches.length ? matches[0].unchecked : [];
      const place = stateName(st.state) || st.state;
      results.replaceChildren(
        el("h2", { text: matches.length ? `${matches.length} underwriter${matches.length === 1 ? "" : "s"} to try in ${place}, best first` : `Nobody on the list fits in ${place}` }),
        unsure.length ? el("p", { class: "inline-msg", text: `Not checked yet: ${unsure.join(" and ")}. Fill in the form to narrow the list.` }) : el("span", {}),
        matches.length && matches.every((m) => networkInfo(m.company) === NETWORK.none)
          ? el("p", { class: "inline-msg", text: "None of these companies has approved you yet. Ask for an appointment first, or go through a wholesaler." }) : el("span", {}),
        shows && !placedOk ? el("p", { class: "inline-msg err", text: "This asset's placements or requests could not be loaded, so nobody can be added from here. Reload the page to try again." }) : el("span", {}),
        matches.length
          ? el("ol", { class: "d-matches" }, matches.map((m) => el("li", { class: "card d-match" }, [
            el("div", { class: "d-match__head" }, [
              el("a", { class: "row-open", attrs: { href: `#/desk/underwriter/${m.underwriter.id}` }, text: m.underwriter.name }), networkPill(m.company),
            ]),
            el("p", { class: "card-sub", text: `${m.company.name}.${m.underwriter.days == null ? "" : ` Usually answers in ${daysText(m.underwriter.days)}.`}` }),
            reasons([...m.goods, ...(m.company.partner ? [`Goes through ${m.company.partner}`] : [])]),
            canPlace ? placeButton({ asset: found.asset, underwriter: m.underwriter, placements: placed.placements, chosen: params.get("placement"), redraw: placeAgain, ...from }) : null,
            found && !directory.sample ? packetLink({ asset: found.asset, underwriter: m.underwriter, placements: canPlace ? placed.placements : [], chosen: params.get("placement") }) : null,
          ])))
          : el("p", { text: ruledOut.length ? "Change an answer, or look at why each one is ruled out below." : "No underwriter on the list writes this kind of asset there." }),
        ruledOut.length ? el("details", { class: "d-ruled" }, [
          el("summary", { text: `Ruled out (${ruledOut.length})` }),
          el("ul", { class: "d-list" }, ruledOut.map((m) => el("li", {}, [
            el("div", {}, [el("b", { text: `${m.underwriter.name}, ${m.company.name}` }), reasons(m.outs)]),
          ]))),
        ]) : el("span", {}),
      );
    };
    const drawTraits = () => {
      const keys = traitsFor(st.type);
      st.traits = st.traits.filter((k) => keys.includes(k));
      traitBox.replaceChildren(el("legend", { class: "label", text: "What makes it easier or harder to place" }),
        ...keys.map((k) => {
          const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: k } });
          box.checked = st.traits.includes(k);
          box.addEventListener("change", () => { st.traits = box.checked ? [...st.traits, k] : st.traits.filter((t) => t !== k); draw(); });
          return el("label", { class: "d-check" }, [box, el("span", { text: TRAIT_ASKS[k] })]);
        }));
    };

    const value = el("input", { class: "input", attrs: { type: "text", inputmode: "numeric", id: "d-value", placeholder: "850,000", autocomplete: "off" } });
    value.value = st.value === "" ? "" : Number(st.value).toLocaleString("en-US");
    value.addEventListener("input", () => {
      const digits = value.value.replace(/[$,\s]/g, "");
      const bad = digits !== "" && !/^\d+(\.\d+)?$/.test(digits);
      window.House.message(value, bad ? "Use numbers only, such as 850,000." : "");
      st.value = bad ? "" : digits;
      draw();
    });

    drawTraits(); draw();
    return el("div", { class: "d-finder" }, [
      el("form", { class: "card d-form", attrs: { "data-kept": "" }, on: { submit: (e) => e.preventDefault() } }, [
        selectField("Asset", RISK_TYPES.map((t) => [t, typeName(t)]), st.type, (v) => { st.type = v; drawTraits(); draw(); }),
        code ? null : selectField("State", [["", "Choose a state"], ...US_STATES], st.state, (v) => { st.state = v; draw(); }),
        labelled("Insured value (US dollars)", value),
        traitBox,
      ]),
      results,
    ]);
  };

  deskPage({
    active: "finder", title: "Market finder",
    sub: found ? `For ${found.asset.name}. Check the details, then pick who to send it to.` : "Describe the asset to see which underwriters are likely to take it.",
    back: found ? { href: `#/desk/asset/${fromAsset}`, label: "Asset" } : null,
    states: found ? null : finder,
  }, [sampleNote(directory), found ? finder() : null]);
}
