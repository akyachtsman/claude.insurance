// desk/views/underwriter-form.js — add an underwriter to the brokerage's own
// list, or change or remove one (#/desk/underwriter/new, /underwriter/:id/edit).
// The company is part of the form: it holds the network status and the states,
// and several underwriters can share it.
import { el, labelled } from "../../dom.js";
import { loadDirectory, removeUnderwriter, saveCompany, saveUnderwriter } from "../../supabase.js";
import { assetMeta } from "../../keep/logic/asset-meta.js";
import { TRAIT_ASKS } from "../../keep/logic/underwriting.js";
import { COMPANY_KINDS, MARKET_NAMES, NETWORK, RISK_TYPES } from "../logic/markets.js";
import { STATE_OPTIONS } from "../logic/policy-form.js";
import { approvalScopes, companyFrom, companyRow, sameCompany, scoped, traitChoices, traitsForTypes, underwriterRow } from "../logic/directory.js";
import { TERRITORY, approvalIn, deskState, panelName, panelShowing, withState } from "../logic/territory.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { cancelLink, choiceField, deskPage, emptyState, leaveTo, loadFailed, section, selectField, textField } from "./shell.js";

const LIST = "#/desk/underwriters";
const labels = (map) => Object.entries(map).map(([k, v]) => [k, v.label || v]);
// A drop-down that takes several states, ours first: a native <select> takes one, or a
// box that needs Ctrl held. A mistake is tied to `input` and shown `after` the drop-down.
function statesField() {
  const title = el("span", { class: "label", attrs: { id: "d-states-label" }, text: "States" });
  const said = el("span", { attrs: { id: "d-states-chosen" } });
  const boxes = STATE_OPTIONS.slice(1).map(([code, name]) => {
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox", value: code } });
    return { box, name, node: el("label", { class: "d-check" }, [box, el("span", { text: name })]) };
  });
  const say = () => {
    const names = boxes.filter((b) => b.box.checked).map((b) => b.name);
    said.textContent = names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ") || "Choose the states";
  };
  const summary = el("summary", { class: "input", attrs: { "aria-labelledby": "d-states-label d-states-chosen" } }, [said]);
  const drop = el("details", { class: "d-states" }, [summary, el("div", { class: "d-states__list", attrs: { role: "group", "aria-labelledby": "d-states-label" } }, boxes.map((b) => b.node))]);
  drop.addEventListener("change", () => { window.House.message(summary, ""); say(); });
  // Leaving it closes it, as it would a <select>. A click on a state's name first moves the
  // focus to the page around it, which is not leaving.
  const leave = (e) => { if (!drop.contains(e.target)) drop.open = false; };
  const escape = (e) => { if (e.key === "Escape") { drop.open = false; summary.focus(); } };
  drop.addEventListener("focusout", (e) => { const to = e.relatedTarget; if (to && !drop.contains(to) && !to.contains(drop)) drop.open = false; });
  drop.addEventListener("toggle", () => {
    const listen = drop.open ? "addEventListener" : "removeEventListener";
    document[listen]("pointerdown", leave);
    document[listen]("keydown", escape);
  });
  say();
  return {
    node: el("div", { class: "field" }, [title, drop]), input: summary, after: drop,
    get value() { return boxes.filter((b) => b.box.checked).map((b) => b.box.value); },
    set value(codes) { for (const { box } of boxes) box.checked = codes.includes(box.value); say(); },
  };
}
const valueOf = (f) => ("value" in f ? f.value : f.input.value);
const thousands = (n) => (n == null ? "" : Number(n).toLocaleString("en-US"));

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
    states: statesField(),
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
    const asked = approvalScopes(c.states.value, perState);
    for (const { code, f, node } of routes) {
      node.hidden = !asked.includes(code);
      f.partner.node.hidden = f.network.input.value !== "partner";
      f.since.node.hidden = !["in", "partner"].includes(f.network.input.value);
    }
  };
  c.states.after.addEventListener("change", showRoute);
  const showCompany = (chosen) => {
    company = companies.find((x) => x.id === chosen) || null;
    const v = company || { name: "", network: "", partner: "", since: "", kind: "insurer", market: "standard", states: [], strength: "" };
    const put = (field, value) => { ("value" in field ? field : field.input).value = value; window.House.message(field.input, ""); };
    for (const k of Object.keys(c)) put(c[k], v[k]);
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
  const acts = el("div", { class: "d-formacts" }, [save, cancelLink(back.href), remove]);
  const say = (text) => window.House.message(save, text, { after: acts });
  const typed = (fields) => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, valueOf(f)]));

  // Shows each mistake beside its field and goes to the first; true when none.
  function check(pairs) {
    const wrong = pairs.flatMap(([fields, res]) => Object.entries(fields).map(([k, f]) => [f.input, (res.errors || {})[k] || "", f]));
    for (const [input, text, f] of wrong) {
      window.House.message(input, text, { after: f.after || input });
      // The house message marks only a native field; clearing it clears this too.
      if (text && f.after) input.setAttribute("aria-invalid", "true");
    }
    const first = wrong.find(([, text]) => text);
    if (first) (first[2].focus || first[0]).focus();
    return !first;
  }

  const newId = crypto.randomUUID(); // kept between presses, so one whose answer got lost is not added twice
  async function submit(e) {
    e.preventDefault();
    say("");
    const companyFields = { ...c, ...routeFields };
    const companyRes = companyRow(typed(companyFields), companies.filter((x) => x !== company), perState);
    const personRes = underwriterRow({ ...typed(p), writes: chosen(), traits });
    if (!check([[companyFields, companyRes], [{ ...p, writes: { input: writesSet, focus: writes[0].box } }, personRes]])) return;
    const done = setButtonBusy(save, "Saving…");
    const stop = (text) => { done(); say(text); };
    const same = sameCompany(companyRes.row, company);
    if (!same) {
      const res = await done.last(saveCompany(companyRes.row, company));
      if (!alive()) return;
      if (!res.ok) {
        stop(res.taken ? "Another broker has just added this company. Reload the page and choose it from the list."
          : res.stale ? "Someone changed this company since you opened the page. Nothing was saved. Reload to see their version."
            : res.error || "That was not saved. Check your connection and try again.");
        return;
      }
      // Saving again after a failure below changes this company, not a second one.
      const now = companyFrom(res.row);
      if (company) companies.splice(companies.indexOf(company), 1, now); else companies.push(now);
      company = now;
      if (!pick.input.querySelector(`option[value="${now.id}"]`)) pick.input.append(el("option", { attrs: { value: now.id }, text: now.name }));
      pick.input.value = now.id;
    }
    const res = await done.last(saveUnderwriter({ ...personRes.row, company_id: company.id }, u, newId));
    if (!alive()) return;
    if (!res.ok) {
      const kept = same ? "" : " The company was saved.";
      stop((res.stale ? "Someone changed this underwriter since you opened the page. Your changes to them were not saved. Reload to see the latest." : res.error ? `The underwriter was not saved. ${res.error}` : "The underwriter was not saved. Check your connection and try again.") + kept);
      return;
    }
    window.House.toast(id ? "Changes saved." : `${personRes.row.name} is on your list.`);
    // A new one is shown where they write, not on whichever state was open last.
    leaveTo(id ? back.href : withState(LIST, panelShowing(company.states, deskState())));
  }

  if (remove) {
    remove.addEventListener("click", async () => {
      const home = companies.find((x) => x.id === u.company);
      const last = saved.underwriters.filter((x) => x.company === u.company).length === 1;
      const body = last && home ? `${home.name} goes too, because nobody else on the list works there. This cannot be undone.` : "This cannot be undone.";
      if (!(await window.House.confirm({ title: `Remove ${u.name}?`, body, confirm: "Remove", kind: "danger", opener: remove }))) return;
      if (!alive()) return;
      say("");
      const done = setButtonBusy(remove, "Removing…");
      const res = await removeUnderwriter({ underwriter: u, company: home || {}, last: Boolean(last && home) });
      if (!alive()) return;
      if (!res.ok) { done(); say("They were not removed. Reload the page and try again."); return; }
      window.House.toast(`${u.name} was removed.`);
      leaveTo(LIST);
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
