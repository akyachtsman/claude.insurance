// keep/views/schedule.js — the summary of insurance: every policy on one page
// to print, save as a PDF or open as a spreadsheet, for an accountant or lender.

import { el, labelled, mount } from "../../dom.js";
import { replaceRoute } from "../../main.js";
import { getEntities, getHolder } from "../../supabase.js";
import { usd } from "../logic/format.js";
import { formatPremium, policyRows, policyStatusLabel } from "../logic/policies.js";
import { scheduleGroups, scheduleCsv, limitLines } from "../logic/schedule.js";
import { brokerName, backLink, dateFromDays, endDate, isDemo, page, saveFile, startDate, stillSo } from "./shell.js";

const COLUMNS = ["Insured item", "Coverage", "Carrier and number", "Term", "Limits", "Premium"];

function policyRow({ policy, asset }, premiums) {
  const cells = [
    [asset.name],
    [policy.line, policyStatusLabel(policy)],
    [policy.carrier || "Carrier not on file", policy.number ? `No. ${policy.number}` : "Number not on file"],
    [`${startDate(policy)} to`, endDate(policy)],
    limitLines(policy).map((l) => `${l.label}: ${l.limit}`),
    ...(premiums ? [[formatPremium(policy)]] : []),
  ];
  return el("tr", {}, cells.map((lines, i) =>
    el("td", { attrs: { "data-label": COLUMNS[i] } }, (lines.length ? lines : ["—"]).map((t) => el("div", { text: t })))));
}

function groupTable(group, premiums) {
  return el("section", { class: "k-sched__group" }, [
    el("h2", { text: group.entity.name }),
    el("table", { class: "k-sched__table" }, [
      el("thead", {}, [el("tr", {}, COLUMNS.slice(0, premiums ? 6 : 5).map((c) => el("th", { attrs: { scope: "col" }, text: c })))]),
      el("tbody", {}, group.rows.map((r) => policyRow(r, premiums))),
    ]),
    premiums && group.premium
      ? el("p", { class: "k-sched__total", text: `Annual premium, policies in force: ${usd(group.premium)}` }) : null,
  ]);
}

export function renderKeepSummary(params) {
  const rows = policyRows(getEntities());
  const names = new Map(rows.map((r) => [r.entity.id, r.entity.name]));
  const wanted = params.get("entity") || "";

  const entity = el("select", { class: "input", attrs: { id: "sched-entity" } }, [
    el("option", { attrs: { value: "" }, text: "All entities" }),
    ...[...names].map(([id, name]) => el("option", { attrs: { value: id }, text: name })),
  ]);
  entity.value = names.has(wanted) ? wanted : "";
  const premiums = el("input", { attrs: { type: "checkbox" } });
  premiums.checked = params.get("premiums") !== "no";

  const print = el("button", { class: "btn btn-primary", attrs: { type: "button" } }, [el("span", { text: "Print or save as PDF" })]);
  print.addEventListener("click", async () => { if (await stillSo(print, "nothing was printed")) window.print(); });
  const csv = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [window.House.icon("download"), el("span", { text: "Download spreadsheet" })]);
  csv.addEventListener("click", async () => { if (await stillSo(csv, "nothing was downloaded")) saveFile("summary-of-insurance.csv", "text/csv", scheduleCsv(scheduleGroups(rows, entity.value), {
    premiums: premiums.checked,
    text: (p) => ({ status: policyStatusLabel(p), from: p.effectiveInDays == null ? "" : startDate(p), to: p.renewalInDays == null ? "" : endDate(p) }),
  })); });

  const sheet = el("div", { class: "k-sched__sheet" });
  function draw() {
    const groups = scheduleGroups(rows, entity.value);
    const total = groups.reduce((s, g) => s + g.premium, 0);
    sheet.replaceChildren(...[
      el("h1", { class: "k-h1", text: "Summary of insurance" }),
      el("p", { class: "k-sub", text: `${getHolder()} · prepared ${dateFromDays(0)}${isDemo() ? ` by ${brokerName()}` : ""}` }),
      ...groups.map((g) => groupTable(g, premiums.checked)),
      premiums.checked && groups.length > 1 && total ? el("p", { class: "k-sched__total k-sched__total--all", text: `Total annual premium, policies in force: ${usd(total)}` }) : null,
      el("p", { class: "k-sched__note", text: "This is a summary of the records on file on the date above. It is not a policy or a certificate of insurance, and it does not change any coverage. The policies themselves decide what is covered." }),
    ].filter(Boolean));
  }
  function changed() {
    draw();
    const q = new URLSearchParams([...(entity.value ? [["entity", entity.value]] : []), ...(premiums.checked ? [] : [["premiums", "no"]])]).toString();
    replaceRoute(`#/keep/summary${q ? `?${q}` : ""}`);
  }
  entity.addEventListener("change", changed);
  premiums.addEventListener("change", changed);
  draw();

  mount(page("insurance", [
    backLink("#/keep/insurance", "policies"),
    rows.length ? el("div", { class: "k-sched__bar", attrs: { "data-kept": "" } }, [
      labelled("Entity", entity),
      el("label", { class: "k-check" }, [premiums, el("span", { text: "Show premiums" })]),
      el("div", { class: "k-sched__acts" }, [csv, print]),
    ]) : null,
    rows.length ? sheet : el("div", { class: "k-empty", text: "No policies yet. Your broker adds them, and they are listed here to print." }),
  ]));
}
