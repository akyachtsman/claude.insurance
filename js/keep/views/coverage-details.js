// keep/views/coverage-details.js — "Coverage possibilities", the drop-down in the box that
// names an asset: every parameter an asset of a listed kind can be insured for in its state,
// most popular first, and what is on file for each (logic/coverage-details.js decides both).
import { el, labelled } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { getCoveragePanel, getCoverageParameters } from "../../content.js";
import { rereadData, loadChecklists, saveAssetAttrs, viewing } from "../../supabase.js";
import { entityPolicies, hasEnded } from "../logic/analysis.js";
import { isCarriedOver } from "../logic/policies.js";
import { PANEL_STATES, assetState, attrsInState, bandTitle, coverageDetails, isListed, listOf, plainPanel, shownPanel } from "../logic/coverage-details.js";
import { shortDay } from "../logic/format.js";
import { US_STATES, stateName } from "../logic/underwriting.js";
import { expiryBadge, ilink, renderGuard, setButtonBusy, tellIfLeft } from "./shell.js";

// The list for this asset, with the rows its brokerage shows clients (every row with
// `all`, for the broker's own screens): null for an asset that has none, `{ failed: true }`
// when it could not be read, so the rest of the page still opens.
export async function loadCoverageList(asset, { all = false } = {}) {
  if (!isListed(asset)) return null;
  const state = assetState(asset);
  try {
    const [defs, lists, ...panels] = await Promise.all([getCoverageParameters(), loadChecklists(),
      ...(PANEL_STATES.includes(state) ? [state] : PANEL_STATES).map((code) => getCoveragePanel(asset.type, code))]);
    if (!lists.ok) return { state, failed: true };
    const listed = all ? panels : panels.map((p) => shownPanel(p, lists.of(p.state).choices));
    return { state, defs: defs[listOf(asset.type)], panel: listed.length === 1 ? listed[0] : plainPanel(listed), choices: lists.of(state).choices };
  } catch (err) {
    console.warn("coverage list failed to load —", err.message);
    return { state, failed: true };
  }
}

let uid = 0;
// A button that shows and hides `body`, which stays in the page.
function reveal(button, body, open = false) {
  body.id = `cov-${++uid}`;
  body.hidden = !open;
  button.setAttribute("aria-controls", body.id);
  button.setAttribute("aria-expanded", String(open));
  button.append(icon("chevron-down", { size: 18, class: "k-cov__chev" }));
  button.addEventListener("click", () => {
    body.hidden = !body.hidden;
    button.setAttribute("aria-expanded", String(!body.hidden));
  });
}

const said = (cls, shown, spoken) => el("span", { class: `k-cov__v ${cls}` }, spoken
  ? [el("span", { attrs: { "aria-hidden": "true" }, text: shown }), el("span", { class: "visually-hidden", text: spoken })]
  : [el("span", { text: shown })]);
const VALUE = {
  carried: (r) => said("is-on", r.value),
  denied: () => said("is-off", "—", "Not covered"),
  ended: () => said("is-off", "Ended"),
  pending: (r) => said("is-wait", `${r.value}, not started`),
  unclear: (r) => said("is-wait", `${r.value}, to confirm`),
  none: () => said("is-none", "Not on file"),
};
const WHY = {
  denied: "Your policy says this is not covered.",
  recorded: "Your broker recorded that your policy does not cover this.",
  carried: "Your broker recorded for the last term that it does not cover this, and has not confirmed this one yet.",
  unclear: "Your records don't say whether this policy is in force. Ask your broker to confirm.",
};

const ASK = { denied: "Ask my broker about this", ended: "Ask my broker about this", none: "Ask my broker to check", unclear: "Ask my broker to check" };

function rowEl(r, asset) {
  const words = [el("span", { class: "k-cov__name" }, [el("span", { text: r.name }), el("span", { class: "k-cov__official", text: r.official })]), el("span", { class: "k-cov__pays", text: r.pays })];
  const more = [
    WHY[r.status] ? el("p", { text: r.recorded && r.status === "denied" ? (r.from.some((f) => f.recorded && !isCarriedOver(f.policy)) ? WHY.recorded : WHY.carried) : WHY[r.status] }) : null,
    r.note ? el("p", {}, [
      el("span", { text: `${r.note} ` }),
      r.source ? el("a", { attrs: { href: r.source.url, target: "_blank", rel: "noopener" }, text: `Source: ${r.source.name}` }) : null,
    ]) : null,
    ...r.from.map(({ policy, text, recorded }) => el("p", { class: "k-cov__from" }, [
      el("span", { text: "On file: " }), ilink(`#/keep/policy/${policy.id}`, policy.line || "Policy"),
      text.length ? el("span", { text: ` · ${text.join(" · ")}` }) : null,
      recorded && policy.termsCheckedAt ? el("span", { text: ` · Checked by your broker on ${shortDay(policy.termsCheckedAt)}` }) : null,
      isCarriedOver(policy) && !hasEnded(policy) ? el("span", { text: " · Carried over from the last term, not confirmed yet" }) : null,
      expiryBadge(policy),
    ])),
    ASK[r.status] && !viewing() ? el("p", {}, [ilink(`#/keep/request?asset=${asset.id}&row=${r.key}`, ASK[r.status])]) : null,
  ].filter(Boolean);
  const main = [el("span", { class: "k-cov__words" }, words), VALUE[r.status](r)];
  if (!more.length) return el("li", { class: "k-cov__row", attrs: { "data-key": r.key } }, [el("div", { class: "k-cov__main" }, main)]);
  const button = el("button", { class: "k-cov__main", attrs: { type: "button" } }, main);
  const body = el("div", { class: "k-cov__more" }, more);
  reveal(button, body);
  return el("li", { class: "k-cov__row", attrs: { "data-key": r.key } }, [button, body]);
}

function bandEl({ id, rows }, asset) {
  const list = el("ul", { class: "k-cov__list" }, rows.map((r) => rowEl(r, asset)));
  if (id === "top") return el("div", { class: "k-cov__band", attrs: { "data-band": id } }, [el("h3", { class: "k-cov__h", text: bandTitle(id, asset.type) }), list]);
  const on = rows.filter((r) => r.status === "carried").length;
  const button = el("button", { class: "k-cov__h k-cov__open", attrs: { type: "button" } }, [
    el("span", { text: bandTitle(id, asset.type) }), el("span", { class: "k-cov__n", text: `${on} of ${rows.length} on file` }),
  ]);
  reveal(button, list);
  return el("div", { class: "k-cov__band", attrs: { "data-band": id } }, [el("h3", {}, [button]), list]);
}

function summary(c) {
  const rest = [[c.denied, "not covered"], [c.ended, "ended"], [c.pending, "not started"], [c.unclear, "to confirm"], [c.none, "not on file"]]
    .filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(", ");
  return `You carry ${c.carried} of ${c.total}${rest ? ` · ${rest}` : ""}`;
}

// Which state's list to use, asked once and kept with the asset's other answers.
function stateQuestion(asset) {
  const pick = el("select", { class: "input", attrs: { id: "cov-state" } },
    [["", "Choose a state"], ...US_STATES].map(([v, t]) => el("option", { attrs: { value: v }, text: t })));
  const save = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: "Show its list" });
  const line = el("div", { class: "k-cov__askrow" }, [
    labelled(["home", "business", "commercial-space", "other"].includes(asset.type) ? "Which state is it in?" : "Which state is it kept in?", pick), save,
  ]);
  const form = el("form", { class: "k-cov__ask", attrs: { novalidate: "novalidate" } }, [line]);
  const current = renderGuard();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    window.House.message(pick, "");
    if (!pick.value) { window.House.message(pick, "Choose a state from the list.", { after: line }); pick.focus(); return; }
    const done = setButtonBusy(save, "Saving…");
    const res = await saveAssetAttrs(asset.id, (attrs) => attrsInState(attrs, pick.value));
    if (res.ok) await rereadData();
    else tellIfLeft(current, current.epoch, `The state for ${asset.name} was not saved. Please try again.`);
    if (!current()) return;
    if (res.ok) { go(location.hash); return; }
    done();
    window.House.message(pick, "That was not saved. Check your connection and try again.", { after: line });
  });
  return form;
}

const WHAT = { auto: "a car", home: "a home", business: "a business", "commercial-space": "commercial property", "commercial-auto": "a business vehicle", watercraft: "a boat", valuables: "valuables", other: "land" };
// The asset whose list was left open, so it is still open after its state is saved and on
// the way back from a policy.
let openOn = null;
// The button for the middle of the asset's box, and the list it opens under that row.
export function coverageDropdown(asset, entity, { state, defs, panel, failed }) {
  const drop = (count, children) => {
    const button = el("button", { class: "btn", attrs: { type: "button" } }, [
      el("span", { text: "Coverage possibilities" }),
      count ? el("span", { class: "k-covdrop__n" }, [el("span", { class: "visually-hidden", text: ". You carry " }), el("span", { text: count })]) : null,
    ]);
    const body = el("div", { class: "k-cov k-covsec" }, children);
    reveal(button, body, openOn === asset.id);
    button.addEventListener("click", () => { openOn = body.hidden ? null : asset.id; });
    return { control: el("h2", { class: "k-covdrop" }, [button]), list: body };
  };
  if (failed) return drop("", [el("p", { class: "k-cov__sum", text: "This list couldn't be loaded. Reload the page to try again." })]);
  const { bands, counts, other } = coverageDetails(asset, { defs, panel, around: entityPolicies(entity) });
  return drop(`${counts.carried} of ${counts.total}`, [
    state || viewing() ? null : stateQuestion(asset),
    el("p", { class: "k-cov__sum k-cov__carry", text: summary(counts) }),
    el("p", { class: "k-cov__sum" }, [
      el("span", { class: "k-cov__state", text: panel.state ? `${stateName(panel.state)} list` : state ? "Other states" : "General list" }),
      el("span", { text: `What ${WHAT[asset.type]} can be insured for${panel.state ? ` in ${stateName(panel.state)}` : ""}, most popular first` }),
      state ? ilink(`#/keep/shop/${asset.id}`, "Change state") : null,
    ]),
    ...bands.filter((b) => b.rows.length).map((b) => bandEl(b, asset)),
    other.length ? el("div", { class: "k-cov__band k-cov__other" }, [
      el("h3", { class: "k-cov__h", text: "Other items on your policies" }),
      ...other.map(({ policy, text }) => el("p", {}, [ilink(`#/keep/policy/${policy.id}`, policy.line || "Policy"), el("span", { text: `: ${text.join(" · ")}` })])),
    ]) : null,
    el("p", { class: "k-cov__foot", text: "“Not on file” means your records don't show it, not that you don't have it. Your policy decides what is covered. “Commonly called” marks a name we have not checked against a published policy yet." }),
  ]);
}
