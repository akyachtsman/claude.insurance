// desk/views/underwriters.js — the underwriter list, one underwriter's page and
// the market finder. All three read one directory (content/markets.json today,
// a sample of invented people and companies).
import { el } from "../../dom.js";
import { getMarkets } from "../../content.js";
import { findAsset, refreshData } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import {
  NETWORK, RISK_TYPES, TRAITS, US_STATES, companyKind, directoryRows, dollars, filterDirectory, findMarkets,
  findUnderwriter, marketName, networkInfo, traitsFor,
} from "../logic/markets.js";
import { TRAIT_ASKS, answersOf } from "../../keep/logic/underwriting.js";
import { dataTable, deskPage, emptyState, facts, pill, rowLink, searchField, section, selectField, viewState } from "./shell.js";

const typeName = (t) => assetMeta(t).label;
const networkPill = (c) => pill(networkInfo(c).label, networkInfo(c).pill);
const daysText = (d) => (d == null ? "" : `${d} day${d === 1 ? "" : "s"}`);

function sampleNote(directory) {
  return directory.sample ? el("div", { class: "banner d-banner", attrs: { role: "note" }, text: "Sample list. These people and companies are invented; your own list replaces them." }) : null;
}

export async function renderUnderwriters(alive) {
  const directory = await getMarkets();
  if (!alive()) return;
  const rows = directoryRows(directory);
  const st = viewState("underwriters", { query: "", network: "", type: "" });
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const count = el("p", { class: "card-sub" });

  const draw = () => {
    const shown = filterDirectory(rows, st);
    count.textContent = `${shown.length} of ${rows.length} underwriters`;
    results.replaceChildren(shown.length ? dataTable([
      { label: "Underwriter", sort: (r) => r.underwriter.name, cell: (r) => rowLink(`#/desk/underwriter/${r.underwriter.id}`, r.underwriter.name) },
      { label: "Company", sort: (r) => r.company.name, cell: (r) => r.company.name },
      { label: "Network", sort: (r) => networkInfo(r.company).rank, cell: (r) => networkPill(r.company) },
      { label: "Writes", cell: (r) => r.underwriter.writes.map(typeName).join(", ") },
      { label: "Insured value", sort: (r) => r.underwriter.min, cell: (r) => `${dollars(r.underwriter.min)} to ${dollars(r.underwriter.max)}` },
      { label: "Usual answer", sort: (r) => r.underwriter.days, cell: (r) => daysText(r.underwriter.days) },
    ], shown, "Underwriters") : emptyState({
      title: "No underwriters match.", text: "Try a different name, network or asset type.",
      action: { label: "Clear filters", onClick: () => { Object.assign(st, { query: "", network: "", type: "" }); renderUnderwriters(alive); } },
    }));
  };
  const set = (k) => (v) => { st[k] = v; draw(); };

  draw();
  deskPage({ active: "underwriters", title: "Underwriters", sub: "Who you can send work to, what they write, and whether they are in network." }, [
    sampleNote(directory),
    el("div", { class: "toolbar d-toolbar" }, [
      searchField("Search underwriters", st.query, set("query")),
      selectField("Network", [["", "Any"], ...Object.entries(NETWORK).map(([k, n]) => [k, n.label])], st.network, set("network")),
      selectField("Writes", [["", "Any asset"], ...RISK_TYPES.map((t) => [t, typeName(t)])], st.type, set("type")),
    ]),
    count, results,
  ]);
}

export async function renderUnderwriter(id, alive) {
  const directory = await getMarkets();
  if (!alive()) return;
  const back = { href: "#/desk/underwriters", label: "Underwriters" };
  const found = findUnderwriter(directory, id);
  if (!found) {
    deskPage({ active: "underwriters", title: "Underwriter not found", back }, [emptyState({ title: "This underwriter is not on the list.", text: "They may have been taken off it." })]);
    return;
  }
  const { underwriter: u, company: c } = found;
  const net = networkInfo(c);
  const bullets = (items) => el("ul", { class: "d-bullets" }, items.map((t) => el("li", { text: t })));
  const traitText = (keys, side) => keys.map((k) => TRAITS[k] && TRAITS[k][side]).filter(Boolean);
  const avoids = traitText(u.declines || [], "out"), likes = traitText(u.welcomes || [], "good");

  deskPage({ active: "underwriters", title: u.name, sub: `${u.title}, ${c.name}`, back }, [
    sampleNote(directory),
    el("p", { class: "d-lead", text: u.about }),
    el("div", { class: "grid d-two" }, [
      section("In network?", [
        el("p", {}, [networkPill(c)]),
        el("p", { text: net.means }),
        facts([["Since", c.since], ["Partner", c.partner], ["Company type", companyKind(c)], ["Market", marketName(c)],
          ["Financial strength", c.strength], ["States", (c.states || []).join(", ")]]),
      ], { id: "network" }),
      section("Contact", facts([
        ["Email", el("a", { attrs: { href: `mailto:${u.email}` }, text: u.email })], ["Phone", u.phone],
        ["How to submit", u.submit], ["Usual answer", daysText(u.days)],
      ])),
      section("What they write", [
        facts([["Assets", u.writes.map(typeName).join(", ")], ["Insured value", `${dollars(u.min)} to ${dollars(u.max)}`]]),
        likes.length ? el("h3", { text: "Good at" }) : null, likes.length ? bullets(likes) : null,
        avoids.length ? el("h3", { text: "Passes on" }) : null, avoids.length ? bullets(avoids) : null,
      ]),
      section("What to send them", bullets(u.needs || [])),
    ]),
  ]);
}

// What the client has already answered about the asset.
function known(asset) {
  if (!asset) return { state: "", traits: [] };
  const { values, traits } = answersOf(asset);
  return { state: values.state, traits };
}

export async function renderFinder(params, alive) {
  const [directory] = await Promise.all([getMarkets(), refreshData()]);
  if (!alive()) return;
  // Arriving from an asset starts from what its record knows. Each asset, and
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
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const traitBox = el("fieldset", { class: "d-traits" });

  const reasons = (list, cls) => el("ul", { class: `d-why ${cls}` }, list.map((t) => el("li", { text: t })));
  const draw = () => {
    const { matches, ruledOut } = findMarkets(directory, st);
    const unsure = matches.length ? matches[0].unchecked : [];
    results.replaceChildren(
      el("h2", { text: matches.length ? `${matches.length} underwriter${matches.length === 1 ? "" : "s"} to try, best first` : "Nobody on the list fits" }),
      unsure.length ? el("p", { class: "inline-msg", text: `Not checked yet: ${unsure.join(" and ")}. Fill in the form to narrow the list.` }) : el("span", {}),
      matches.length
        ? el("ol", { class: "d-matches" }, matches.map((m) => el("li", { class: "card d-match" }, [
          el("div", { class: "d-match__head" }, [
            el("a", { class: "row-open", attrs: { href: `#/desk/underwriter/${m.underwriter.id}` }, text: m.underwriter.name }), networkPill(m.company),
          ]),
          el("p", { class: "card-sub", text: `${m.company.name}. Usually answers in ${daysText(m.underwriter.days)}.` }),
          reasons([...m.goods, ...(m.company.partner ? [`Goes through ${m.company.partner}`] : [])], "is-good"),
        ])))
        : el("p", { text: "Change an answer, or look at why each one is ruled out below." }),
      ruledOut.length ? el("details", { class: "d-ruled" }, [
        el("summary", { text: `Ruled out (${ruledOut.length})` }),
        el("ul", { class: "d-list" }, ruledOut.map((m) => el("li", {}, [
          el("div", {}, [el("b", { text: `${m.underwriter.name}, ${m.company.name}` }), reasons(m.outs, "is-out")]),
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
  deskPage({
    active: "finder", title: "Market finder",
    sub: found ? `For ${found.asset.name}. Check the details, then pick who to send it to.` : "Describe the asset to see which underwriters are likely to take it.",
    back: found ? { href: `#/desk/asset/${fromAsset}`, label: "Asset" } : null,
  }, [
    sampleNote(directory),
    el("div", { class: "d-finder" }, [
      el("form", { class: "card d-form", on: { submit: (e) => e.preventDefault() } }, [
        selectField("Asset", RISK_TYPES.map((t) => [t, typeName(t)]), st.type, (v) => { st.type = v; drawTraits(); draw(); }),
        selectField("State", [["", "Choose a state"], ...US_STATES], st.state, (v) => { st.state = v; draw(); }),
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "d-value" }, text: "Insured value (US dollars)" }), value]),
        traitBox,
      ]),
      results,
    ]),
  ]);
}
