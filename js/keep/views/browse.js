// keep/views/browse.js — finding a record in a long list: the filters above a
// table, and the Policies page's year of renewals, whose months filter it too.

import { el, labelled } from "../../dom.js";
import { replaceRoute } from "../../main.js";
import { matchesFilters, readFilters, filterQuery, policyFilters } from "../logic/filters.js";
import { renewalMonths, renewalsCalendar, renewalDate, monthKey } from "../logic/renewals.js";
import { usd } from "../logic/format.js";
import { renews } from "../logic/policies.js";
import { money, sortableTable, saveFile, stillSo } from "./shell.js";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// A sortable table under its filters. The choices are kept in the address of
// this same history entry, so Back from a record returns to the filtered list
// while one more Back still leaves it.
//   filters    from logic/filters.js; one with `hidden` has no select of its own
//   noun       ["policy", "policies"]
//   between    ({ rows, chosen, choose }) → a node between the filters and the
//              table, drawn again on every change
export function filteredTable({ route, params, rows, filters, table, noun, between }) {
  const [one, many] = noun;
  const chosen = readFilters(filters, params);
  const shown = filters.filter((f) => !f.hidden && f.options.length > 1);

  const selects = shown.map((f) => {
    const select = el("select", { class: "input", attrs: { id: `filter-${f.key}` } },
      [["", f.all], ...f.options].map(([value, text]) => el("option", { attrs: { value }, text })));
    select.addEventListener("change", () => choose(f.key, select.value));
    return { f, select, field: labelled(f.label, select) };
  });
  const clear = el("button", { class: "k-filters__clear", attrs: { type: "button" }, text: "Clear filters" });
  const count = el("p", { class: "k-filters__count", attrs: { role: "status" } });
  const middle = el("div", {});
  const none = el("div", { class: "k-empty", text: `No ${many} match your filters.` });

  function draw() {
    let left = 0;
    for (const e of table.entries) {
      const on = matchesFilters(filters, chosen, e.row);
      e.tr.hidden = !on;
      if (on) left += 1;
    }
    for (const { f, select } of selects) select.value = chosen[f.key] || "";
    const any = Object.values(chosen).some(Boolean);
    clear.hidden = !any;
    count.textContent = any ? `${left} of ${plural(rows.length, one, many)}` : plural(rows.length, one, many);
    table.wrap.hidden = !left;
    none.hidden = !!left;
    if (between) middle.replaceChildren(between({ rows, chosen, choose }));
  }
  function choose(key, value) {
    chosen[key] = value;
    draw();
    replaceRoute(`${route}${filterQuery(chosen)}`);
  }
  clear.addEventListener("click", () => {
    for (const k of Object.keys(chosen)) delete chosen[k];
    draw();
    replaceRoute(route);
    (selects[0] ? selects[0].select : count).focus();
  });

  draw();
  return el("div", { class: "k-browse" }, [
    el("div", { class: "k-filters" }, [...selects.map((s) => s.field), clear, count]),
    middle, table.wrap, none,
  ]);
}

// ── A year of renewals ──────────────────────────────────────────────────────

export async function downloadRenewals(rows, name, btn) {
  if (await stillSo(btn, "nothing was downloaded")) saveFile(`${name}.ics`, "text/calendar", renewalsCalendar(rows, new Date()));
}

function renewalStrip({ rows, filters, chosen, choose }) {
  // Every filter but the month itself, so choosing a month doesn't empty the rest.
  const inView = rows.filter((r) => matchesFilters(filters, { ...chosen, month: "" }, r));
  const months = renewalMonths(inView, new Date());
  const due = months.flatMap((m) => m.rows);
  const top = Math.max(...months.map((m) => m.premium), 1);
  const total = months.reduce((s, m) => s + m.premium, 0);

  const tile = (m) => {
    const n = m.rows.length;
    const head = el("span", { class: "k-year__v", text: m.premium ? money(m.premium) : "" });
    const bar = el("span", { class: "k-year__bar" });
    bar.style.height = m.premium ? `${Math.max(6, Math.round((m.premium / top) * 100))}%` : n ? "6%" : "0";
    const inner = [
      el("span", { class: "k-year__plot", attrs: { "aria-hidden": "true" } }, [head, bar]),
      el("span", { class: "k-year__m", attrs: { "aria-hidden": "true" }, text: m.short }),
      el("span", { class: "k-year__n", attrs: { "aria-hidden": "true" }, text: n ? String(n) : "–" }),
    ];
    if (!n) return el("li", {}, [el("div", { class: "k-year__tile" }, [...inner, el("span", { class: "visually-hidden", text: `${m.name} ${m.year}: nothing renews` })])]);
    const on = chosen.month === m.key;
    const label = `${m.name} ${m.year}: ${plural(n, "policy renews", "policies renew")}${m.premium ? `, ${usd(m.premium)} a year` : ""}`;
    const b = el("button", { class: "k-year__tile", attrs: { type: "button", "aria-pressed": String(on), "aria-label": label, title: label, "data-month": m.key } }, inner);
    b.addEventListener("click", () => {
      choose("month", on ? "" : m.key);
      document.querySelector(`[data-month="${m.key}"]`)?.focus();
    });
    return el("li", {}, [b]);
  };

  const calendar = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [window.House.icon("download"), el("span", { text: "Add to calendar" })]);
  calendar.addEventListener("click", () => downloadRenewals(due, "renewals", calendar));

  return el("section", { class: "k-year", attrs: { "aria-labelledby": "year-h" } }, [
    el("div", { class: "k-year__head" }, [
      el("div", {}, [
        el("h2", { attrs: { id: "year-h" }, text: "Renewals in the next 12 months" }),
        el("p", { text: due.length ? `${plural(due.length, "policy", "policies")}, ${total ? `${usd(total)} in annual premium` : "no premium on file"}. Choose a month to see its policies.` : "Nothing renews in this list." }),
      ]),
      due.length ? calendar : null,
    ]),
    el("ol", { class: "k-year__months" }, months.map(tile)),
  ]);
}

// The Policies list: filters, the year ahead, and the table.
export function policyBrowser(columns, rows, params, tableOpts) {
  const now = new Date();
  const monthOf = (r) => (renews(r.policy) ? monthKey(renewalDate(r.policy, now)) : "");
  const filters = [...policyFilters(rows), {
    key: "month", hidden: true, test: (r, v) => monthOf(r) === v,
    options: renewalMonths(rows, now).filter((m) => m.rows.length).map((m) => [m.key, m.name]),
  }];
  const table = sortableTable(columns, rows, tableOpts);
  table.wrap.classList.add("k-atable", "k-ptable");
  return filteredTable({
    route: "#/keep/insurance", params, rows, filters, table, noun: ["policy", "policies"],
    between: (view) => renewalStrip({ ...view, filters }),
  });
}
