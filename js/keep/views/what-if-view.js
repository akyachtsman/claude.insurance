// keep/views/what-if-view.js — "What if this happened?": pick an asset and an
// event, move the size of the loss, and see who pays. The working out is
// logic/what-if.js; nothing here is saved or sent.

import { el, mount } from "../../dom.js";
import { replaceRoute } from "../../main.js";
import { getAllAssets, viewing } from "../../supabase.js";
import { awaitingRenewal } from "../logic/analysis.js";
import { eventsFor, lossRange, whatIf } from "../logic/what-if.js";
import { backLink, endDate, page } from "./shell.js";

const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const ROUTE = "#/keep/what-if";

export const canAskWhatIf = (asset) => eventsFor(asset).length > 0;

export function renderKeepWhatIf(params) {
  const rows = getAllAssets().filter((r) => r.entity && canAskWhatIf(r.asset));
  if (!rows.length) {
    mount(page("insurance", [
      backLink("#/keep", "home"),
      el("h1", { class: "k-h1", text: "What if this happened?" }),
      el("div", { class: "k-empty" }, [
        el("p", { text: "Add a home, a vehicle or a business first, and see here what your policies would pay." }),
        el("a", { class: "btn btn-primary", attrs: { href: "#/keep/add-asset" }, text: "Add asset" }),
      ]),
    ], { read: true }));
    return;
  }

  const wanted = params.get("asset");
  let row = rows.find((r) => r.asset.id === wanted) || rows.find((r) => (r.asset.policies || []).length) || rows[0];
  let event = eventsFor(row.asset).find((e) => e.id === params.get("event")) || eventsFor(row.asset)[0];
  let loss = 0;

  const groups = new Map();
  for (const r of rows) groups.set(r.entity, [...(groups.get(r.entity) || []), r.asset]);
  const pick = el("select", { class: "input", attrs: { id: "wi-asset" } }, [...groups].map(([entity, assets]) =>
    el("optgroup", { attrs: { label: entity.name } }, assets.map((a) => el("option", { attrs: { value: a.id }, text: a.name })))));
  pick.value = row.asset.id;

  const events = el("div", { class: "k-wi__events" });
  const amount = el("output", { class: "k-wi__amount", attrs: { for: "wi-loss" } });
  const slider = el("input", { class: "k-wi__slider", attrs: { type: "range", id: "wi-loss" } });
  const result = el("div", { class: "k-wi__result" });
  // Read out once a choice is made, not at every step of a drag.
  const said = el("p", { class: "visually-hidden", attrs: { role: "status" } });
  const say = () => { said.textContent = `${usd(loss)}: ${result.querySelector("h2").textContent}`; };

  function drawEvents() {
    events.replaceChildren(...eventsFor(row.asset).map((e) => {
      const input = el("input", { attrs: { type: "radio", name: "wi-event", value: e.id } });
      input.checked = e.id === event.id;
      input.addEventListener("change", () => { event = e; start(); });
      return el("label", { class: "k-wi__event" }, [input, el("span", { text: e.label })]);
    }));
  }
  // A new event or asset starts again from a loss that suits it.
  function start() {
    const range = lossRange(row.asset, event);
    Object.assign(slider, { min: String(range.step), max: String(range.max), step: String(range.step) });
    slider.value = String(range.start);
    replaceRoute(`${ROUTE}?${new URLSearchParams({ asset: row.asset.id, event: event.id })}`);
    draw();
    say();
  }
  function draw() {
    loss = Number(slider.value);
    amount.textContent = usd(loss);
    slider.setAttribute("aria-valuetext", usd(loss));
    result.replaceChildren(...outcome({ ...row, event, loss }));
  }
  pick.addEventListener("change", () => {
    row = rows.find((r) => r.asset.id === pick.value);
    event = eventsFor(row.asset).find((e) => e.id === event.id) || eventsFor(row.asset)[0];
    drawEvents();
    start();
  });
  slider.addEventListener("input", draw);
  slider.addEventListener("change", say);
  drawEvents();
  start();

  mount(page("insurance", [
    backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: "What if this happened?" }),
    el("p", { class: "k-sub", text: "Pick something that could go wrong and see what your policies would pay, from the limits and deductibles on file." }),
    el("div", { class: "k-wi" }, [
      el("section", { class: "k-wi__panel", attrs: { "aria-label": "What happens" } }, [
        el("div", { class: "field" }, [el("label", { class: "label", attrs: { for: "wi-asset" }, text: "What it happens to" }), pick]),
        el("fieldset", { class: "k-wi__set" }, [el("legend", { class: "label", text: "What happens" }), events]),
        el("div", { class: "field" }, [
          el("div", { class: "k-wi__cost" }, [el("label", { class: "label", attrs: { for: "wi-loss" }, text: "What it costs" }), amount]),
          slider,
        ]),
      ]),
      el("section", { class: "k-wi__panel", attrs: { "aria-label": "Who pays" } }, [result, said]),
    ]),
    el("p", { class: "k-wi__note", text: "This is an illustration, not a claim decision. The wording of the policy, its exclusions and the facts of the loss decide what is paid." }),
  ]));
}

function outcome({ asset, entity, event, loss }) {
  const r = whatIf({ asset, entity, event, loss });
  const link = (p) => el("a", { class: "k-ilink", attrs: { href: `#/keep/policy/${p.id}` }, text: [p.line, p.carrier].filter(Boolean).join(", ") });

  const ask = `What if: ${event.label.toLowerCase()} (${asset.name}). `
    + (r.you == null ? "Can you tell me what my policy would pay for this?" : `On a ${usd(loss)} loss I could be left paying ${usd(r.you)}. What would close that?`);
  // The result is redrawn after page() has taken out a viewer's closed links.
  const askLink = viewing() ? null : el("a", { class: "btn btn-primary", text: "Ask your broker about this",
    attrs: { href: r.policy ? `#/keep/request/${r.policy.id}?${new URLSearchParams({ message: ask })}` : `#/keep/request?${new URLSearchParams({ asset: asset.id, message: ask })}` } });

  const unconfirmed = [r.policy, r.umbrella].filter((p) => p && awaitingRenewal(p)).map((p) => `your ${p.line} policy`);
  const caveat = unconfirmed.length ? el("p", { text: `This counts ${unconfirmed.join(" and ")} as renewed. The renewal date has come and the new dates are not on file, so confirm it with your broker.` }) : null;

  if (r.policy && r.you == null) {
    return [el("h2", { class: "k-wi__h", text: r.pays != null ? "What your umbrella policy would pay isn't on file" : r.limitText ? "A policy covers this, but the amount isn't on file" : "A policy may cover this, but it isn't on file" }), el("p", {}, [link(r.pays != null ? r.umbrella : r.policy)]), el("p", { text: r.note }), caveat, askLink].filter(Boolean);
  }

  const share = (n) => Math.round((n / loss) * 1000) / 10;
  const parts = [
    ["policy", r.policy ? r.policy.line : "Your policies", r.pays],
    ["umbrella", "Umbrella policy", r.umbrellaPays],
    ["you", "You", r.you],
  ].filter(([key, , n]) => n > 0 || key === "you" || (key === "policy" && r.policy));

  // Owing only the deductible is the policy working, not a shortfall.
  const onlyDeductible = r.pays > 0 && r.deductible && r.you === r.deductible.amount;
  const headline = !r.policy ? "Nothing on file would pay for this"
    : r.you === 0 ? (r.deductible || event.liability || event.statutory ? "Your policies would pay all of it" : "Your policies would pay it, less any deductible")
      : onlyDeductible ? `You would pay the ${usd(r.you)} deductible`
        : `You would be left paying ${usd(r.you)}`;
  const facts = [];
  if (r.policy) {
    facts.push(["Policy", link(r.policy)]);
    if (r.limitText) facts.push(["Limit on file", r.limitText]);
    if (r.deductible || (!event.liability && !event.statutory)) facts.push(["Deductible", r.deductible ? r.deductible.text : "None on file"]);
    if (r.umbrella) facts.push(["Umbrella", link(r.umbrella)]);
  }
  return [
    el("h2", { class: `k-wi__h${r.you > 0 && !onlyDeductible ? " is-short" : ""}`, text: headline }),
    el("div", { class: "k-wi__bar", attrs: { "aria-hidden": "true" } }, parts.filter(([, , n]) => n > 0).map(([key, , n]) => {
      const seg = el("span", { class: `k-wi__seg k-wi__seg--${key}` });
      seg.style.flexGrow = String(share(n));
      return seg;
    })),
    el("table", { class: "k-wi__split" }, [
      el("caption", { class: "visually-hidden", text: `Who pays a ${usd(loss)} loss` }),
      el("tbody", {}, parts.map(([key, label, n]) => el("tr", {}, [
        el("th", { attrs: { scope: "row" } }, [el("span", { class: `k-wi__dot k-wi__seg--${key}`, attrs: { "aria-hidden": "true" } }), el("span", { text: label })]),
        el("td", { text: usd(n) }), el("td", { text: `${Math.round(share(n))}%` }),
      ]))),
    ]),
    facts.length ? el("dl", { class: "k-wi__facts" }, facts.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, [typeof v === "string" ? el("span", { text: v }) : v])])) : null,
    !r.policy && r.ended ? el("p", {}, [el("span", { text: "Your " }), link(r.ended), el("span", { text: ` policy is no longer in force (${endDate(r.ended)}).` })]) : null,
    !r.policy && r.refused ? el("p", {}, [el("span", { text: "Your " }), link(r.refused), el("span", { text: " policy lists this cover as not carried." })]) : null,
    r.note ? el("p", { text: r.note }) : null,
    caveat,
    r.you > 0 && !onlyDeductible ? askLink : null,
  ].filter(Boolean);
}
