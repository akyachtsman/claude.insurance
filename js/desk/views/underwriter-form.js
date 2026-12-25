// desk/views/underwriter-form.js — add an underwriter to the brokerage's own
// list, or change or remove one (#/desk/underwriter/new, /underwriter/:id/edit).
// The company is part of the form: it holds the network status and the states,
// and several underwriters can share it.
import { el } from "../../dom.js";
import { go, previousRoute } from "../../main.js";
import { loadDirectory, removeUnderwriter, saveCompany, saveUnderwriter } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { TRAIT_ASKS } from "../../keep/logic/underwriting.js";
import { COMPANY_KINDS, MARKET_NAMES, NETWORK, RISK_TYPES } from "../logic/markets.js";
import { approvalScopes, companyFrom, companyRow, sameCompany, scoped, traitChoices, traitsForTypes, underwriterRow } from "../logic/directory.js";
import { TERRITORY, approvalIn, panelName } from "../logic/territory.js";
import { deskPage, emptyState, loadFailed, section, selectField } from "./shell.js";

const LIST = "#/desk/underwriters";
const labels = (map) => Object.entries(map).map(([k, v]) => [k, v.label || v]);
const thousands = (n) => (n == null ? "" : Number(n).toLocaleString("en-US"));

let seq = 0;
function textField(label, value, { rows, hint, type = "text", mode, max } = {}) {
  const id = `d-e${++seq}`;
  const attrs = { id, autocomplete: "off", ...(max ? { maxlength: String(max) } : {}), ...(mode ? { inputmode: mode } : {}), ...(hint ? { "aria-describedby": `${id}-hint` } : {}) };
  const input = rows ? el("textarea", { class: "input", attrs: { ...attrs, rows: String(rows) } }) : el("input", { class: "input", attrs: { ...attrs, type } });
  input.value = value ?? "";
  return { input, node: el("div", { class: "field" }, [
    el("label", { class: "label", attrs: { for: id }, text: label }), input,
    hint ? el("p", { class: "card-sub", attrs: { id: `${id}-hint` }, text: hint }) : null,
  ]) };
}
function choiceField(label, options, value, onChange = () => {}) {
  const node = selectField(label, options, value, onChange);
  return { node, input: node.querySelector("select") };
}

// Back when the page before is where this leads, so Back never returns to a
// finished form.
const finishAt = (href) => ((previousRoute() || "").split("?")[0] === href ? history.back() : go(href));

export async function renderUnderwriterForm(id, alive) {
  const saved = await loadDirectory();
  if (!alive()) return;
  const back = { href: id ? `#/desk/underwriter/${id}` : LIST, label: id ? "Underwriter" : "Underwriters" };
  const page = (title, children, sub) => deskPage({ active: "underwriters", title, sub, back }, children);
  if (!saved.ok) return page(id ? "Edit underwriter" : "Add an underwriter", [loadFailed(() => renderUnderwriterForm(id, alive))]);
  if (!saved.shared) return page("Add an underwriter", [emptyState({ title: "Your own list is not set up yet.", text: "Until it is, the desk shows the sample list." })]);
  const u = id ? saved.underwriters.find((x) => x.id === id) : null;
  if (id && !u) return page("Underwriter not found", [emptyState({ title: "This underwriter is not on the list.", text: "They may have been taken off it." })]);

  // ── The company ──
  const companies = saved.companies;
  let company = null; // the one chosen; null is a new one
  const c = {
    name: textField("Company name", "", { max: 120 }),
    kind: choiceField("Company type", labels(COMPANY_KINDS), "insurer"),
    market: choiceField("Market", labels(MARKET_NAMES), "standard"),
    states: textField("States", "", { hint: "Codes or names, with commas: CA, NV, Arizona." }),
    strength: textField("Financial strength", "", { max: 20, hint: "The rating as published, such as A or A-." }),
  };
  // The approval, asked for each state with its own panel and once for the rest.
  const { perState } = saved;
  const scopes = perState ? [...TERRITORY.map((t) => t.code), ""] : [""];
  const routes = scopes.map((code) => {
    const place = code ? ` in ${panelName(code)}` : perState ? " in other states" : "";
    const f = {
      network: choiceField(`In network${place}?`, [["", "Choose an answer"], ...labels(NETWORK)], "", () => showRoute()),
      partner: textField(`Partner you submit through${place}`, "", { max: 120 }),
      since: textField(`Since${place && ","}${place}`, "", { max: 20, hint: "The year your appointment or the partner's contract began." }),
    };
    return { code, f, node: el("div", { class: "d-formgrid" }, Object.values(f).map((x) => x.node)) };
  });
  const routeFields = Object.fromEntries(routes.flatMap(({ code, f }) => Object.entries(f).map(([k, x]) => [scoped(k, code), x])));
  const others = el("p", { class: "card-sub" });
  const showRoute = () => {
    const asked = approvalScopes(c.states.input.value, perState);
    for (const { code, f, node } of routes) {
      node.hidden = !asked.includes(code);
      f.partner.node.hidden = f.network.input.value !== "partner";
      f.since.node.hidden = !["in", "partner"].includes(f.network.input.value);
    }
  };
  c.states.input.addEventListener("input", showRoute);
  const showCompany = (chosen) => {
    company = companies.find((x) => x.id === chosen) || null;
    const v = company || { name: "", network: "", partner: "", since: "", kind: "insurer", market: "standard", states: [], strength: "" };
    const put = (field, value) => { field.input.value = value; window.House.message(field.input, ""); };
    for (const k of Object.keys(c)) put(c[k], k === "states" ? v.states.join(", ") : v[k]);
    for (const { code, f } of routes) for (const k of Object.keys(f)) put(f[k], (code ? approvalIn(v, code) : v)[k]);
    const shared = company ? saved.underwriters.filter((x) => x.company === company.id && x !== u).map((x) => x.name) : [];
    others.textContent = shared.length ? `A change to the company also applies to ${shared.join(", ")}.` : "";
    showRoute();
  };
  const pick = choiceField("Company", [["", "Add a new company"], ...companies.map((x) => [x.id, x.name])], u ? u.company : "", showCompany);
  showCompany(pick.input.value);

  // ── The underwriter ──
  const p = {
    name: textField("Name", u && u.name, { max: 120 }), title: textField("Job title", u && u.title, { max: 120 }),
    email: textField("Email", u && u.email, { type: "email", max: 254 }), phone: textField("Phone", u && u.phone, { type: "tel", max: 40 }),
    about: textField("About them", u && u.about, { rows: 3, max: 1000, hint: "What they like, and how they work." }),
    min: textField("Lowest insured value (US dollars)", u && thousands(u.min), { mode: "numeric" }),
    max: textField("Highest insured value (US dollars)", u && thousands(u.max), { mode: "numeric" }),
    days: textField("Usual answer, in days", u && u.days, { mode: "numeric" }),
    submit: textField("How to submit", u && u.submit, { rows: 2, max: 500 }),
    needs: textField("What to send them", u && u.needs.join("\n"), { rows: 4, hint: "One item on each line." }),
  };
  const writes = RISK_TYPES.map((t) => {
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: t } });
    box.checked = Boolean(u && u.writes.includes(t));
    box.addEventListener("change", () => { window.House.message(writesSet, ""); drawTraits(); });
    return { box, node: el("label", { class: "d-check" }, [box, el("span", { text: assetMeta(t).label })]) };
  });
  const writesSet = el("fieldset", { class: "d-traits d-checks" }, [el("legend", { class: "label", text: "Assets they write" }), ...writes.map((w) => w.node)]);
  const chosen = () => writes.filter((w) => w.box.checked).map((w) => w.box.value);
  // Kept when a type is unticked and ticked again.
  const traits = Object.fromEntries([...(u ? u.welcomes.map((k) => [k, "welcomes"]) : []), ...(u ? u.declines.map((k) => [k, "declines"]) : [])]);
  const traitHost = el("div", { class: "d-formgrid" });
  const traitTitle = el("h3", { text: "What they take and pass on" });
  const drawTraits = () => {
    const keys = traitsForTypes(chosen());
    traitTitle.hidden = !keys.length;
    traitHost.replaceChildren(...keys.map((k) => selectField(TRAIT_ASKS[k], traitChoices(k), traits[k] || "", (v) => { traits[k] = v; })));
  };
  drawTraits();

  // ── Saving ──
  const save = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: id ? "Save changes" : "Add underwriter" });
  const remove = id ? el("button", { class: "btn btn-danger", attrs: { type: "button" }, text: "Remove from the list" }) : null;
  const acts = el("div", { class: "d-formacts" }, [save, el("a", { class: "btn", attrs: { href: back.href }, text: "Cancel" }), remove]);
  const say = (text) => window.House.message(save, text, { after: acts });
  const typed = (fields) => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.input.value]));

  // Shows each mistake beside its field and goes to the first; true when none.
  function check(pairs) {
    const wrong = pairs.flatMap(([fields, res]) => Object.entries(fields).map(([k, f]) => [f.input, (res.errors || {})[k] || ""]));
    for (const [input, text] of wrong) window.House.message(input, text, { after: input });
    const first = wrong.find(([, text]) => text);
    if (first) (first[0] === writesSet ? writes[0].box : first[0]).focus();
    return !first;
  }

  async function submit(e) {
    e.preventDefault();
    say("");
    const companyFields = { ...c, ...routeFields };
    const companyRes = companyRow(typed(companyFields), companies.filter((x) => x !== company), perState);
    const personRes = underwriterRow({ ...typed(p), writes: chosen(), traits });
    if (!check([[companyFields, companyRes], [{ ...p, writes: { input: writesSet } }, personRes]])) return;
    const done = window.House.busy(save, "Saving…");
    const stop = (text) => { done(); say(text); };
    const same = sameCompany(companyRes.row, company);
    if (!same) {
      const res = await saveCompany(companyRes.row, company);
      if (!alive()) return;
      if (!res.ok) {
        stop(res.taken ? "Another broker has just added this company. Reload the page and choose it from the list."
          : res.stale ? "Someone changed this company since you opened the page. Nothing was saved. Reload to see their version."
            : "That was not saved. Check your connection and try again.");
        return;
      }
      // Saving again after a failure below changes this company, not a second one.
      const now = companyFrom(res.row);
      if (company) companies.splice(companies.indexOf(company), 1, now); else companies.push(now);
      company = now;
      if (!pick.input.querySelector(`option[value="${now.id}"]`)) pick.input.append(el("option", { attrs: { value: now.id }, text: now.name }));
      pick.input.value = now.id;
    }
    const res = await saveUnderwriter({ ...personRes.row, company_id: company.id }, u);
    if (!alive()) return;
    if (!res.ok) {
      const kept = same ? "" : " The company was saved.";
      stop((res.stale ? "Someone changed this underwriter since you opened the page. Your changes to them were not saved. Reload to see the latest." : "The underwriter was not saved. Check your connection and try again.") + kept);
      return;
    }
    window.House.toast(id ? "Changes saved." : `${personRes.row.name} is on your list.`);
    finishAt(back.href);
  }

  if (remove) {
    remove.addEventListener("click", async () => {
      const home = companies.find((x) => x.id === u.company);
      const last = saved.underwriters.filter((x) => x.company === u.company).length === 1;
      const body = last && home ? `${home.name} goes too, because nobody else on the list works there. This cannot be undone.` : "This cannot be undone.";
      if (!(await window.House.confirm({ title: `Remove ${u.name}?`, body, confirm: "Remove", kind: "danger", opener: remove }))) return;
      if (!alive()) return;
      say("");
      const done = window.House.busy(remove, "Removing…");
      const res = await removeUnderwriter({ underwriter: u, company: home || {}, last: Boolean(last && home) });
      if (!alive()) return;
      if (!res.ok) { done(); say("They were not removed. Reload the page and try again."); return; }
      window.House.toast(`${u.name} was removed.`);
      go(LIST);
    });
  }

  const grid = (...fields) => el("div", { class: "d-formgrid" }, fields.map((f) => f.node));
  page(id ? `Edit ${u.name}` : "Add an underwriter", [
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [
      section("Company", [pick.node, others, grid(c.name, c.states), ...routes.map((r) => r.node), grid(c.kind, c.market, c.strength)]),
      section("Underwriter", [grid(p.name, p.title, p.email, p.phone), p.about.node]),
      section("What they write", [writesSet, traitTitle, traitHost, grid(p.min, p.max)]),
      section("Sending them work", [grid(p.days), p.submit.node, p.needs.node]),
      acts,
    ]),
  ], id ? "" : "Only your brokerage sees this list.");
}
