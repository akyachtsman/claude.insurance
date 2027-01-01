// desk/views/cover-entry.js — record what one policy covers (#/desk/cover/:policyId):
// one answer for each row of the asset's coverage list. The client's page shows the
// amounts, and a dash for "Not on the policy". A PDF of the policy can fill it in
// (policy-read.js); either way the broker's Save is what records it.
import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { ensureData, findPolicy, refreshData, renewPolicy, rereadData, savePolicyRecord } from "../../supabase.js";
import { loadCoverageList } from "../../keep/views/coverage-details.js";
import { isCarriedOver, policyStatusLabel } from "../../keep/logic/policies.js";
import { bandTitle, officialName } from "../../keep/logic/coverage-details.js";
import { stateName } from "../../keep/logic/underwriting.js";
import { ANSWERS, VALUE_MAX, entryBands, mayMarkRest, termsFrom, typedValue } from "../logic/cover-entry.js";
import { termGap, termOnFile } from "../logic/policy-form.js";
import { needsRenewForm, readRow } from "../logic/policy-read.js";
import { problem } from "./policy-form.js";
import { factsCard, pdfCard } from "./policy-read.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { cancelLink, dateOf, deskPage, emptyState, leaveTo, loadFailed, pill, section } from "./shell.js";

const rowsText = (filled, all) => `${all} ${all === 1 ? "row" : "rows"}${filled ? `, ${filled} answered` : ""}`;

// One row: the answer, and the amount once the answer is yes.
function entryRow({ def, note, shown, answer, value, from }) {
  const id = `cover-${def.key.replace(".", "-")}`;
  const pick = el("select", { class: "input", attrs: { id, "aria-describedby": `${id}-about` } },
    Object.entries(ANSWERS).filter(([k]) => k !== "no" || !def.fact || answer === "no").map(([k, text]) => el("option", { attrs: { value: k }, text })));
  pick.value = answer;
  const amount = el("input", { class: "input", attrs: { type: "text", autocomplete: "off", maxlength: String(VALUE_MAX), "aria-label": `${def.name}: amount or terms`, placeholder: def.value === "deductible" ? "Deductible" : def.example || "Amount, or blank for Included" } });
  amount.value = value;
  const sync = () => { amount.hidden = pick.value !== "yes"; };
  pick.addEventListener("change", () => { sync(); window.House.message(amount, ""); if (pick.value === "yes") amount.focus(); });
  amount.addEventListener("change", () => { amount.value = typedValue(amount.value, def); });
  sync();
  const read = el("div", { class: "d-cover__read" });
  const node = el("li", { class: "d-cover__row", attrs: { "data-key": def.key } }, [
    el("div", {}, [
      el("label", { attrs: { for: id }, text: def.name }), shown ? null : pill("Not shown to clients"),
      el("div", { attrs: { id: `${id}-about` } }, [
        el("p", { class: "card-sub", text: officialName(def) }),
        el("p", { class: "card-sub", text: [def.pays, note].filter(Boolean).join(" ") }),
        from ? el("p", { class: "card-sub d-cover__from", text: `Filled in from the policy text: ${from}` }) : null,
        read,
      ]),
    ]),
    el("div", { class: "d-cover__answer" }, [pick, amount]),
  ]);
  const set = (a, v) => { pick.value = a; amount.value = v; sync(); window.House.message(amount, ""); };
  // Puts in what a PDF says, keeping the answer it replaces one press away.
  // → whether it replaced a different one
  function fill(said) {
    const { answer: a, value: v, from: where, was } = readRow(said, { answer: pick.value, value: amount.value }, def);
    if (a === "no" && ![...pick.options].some((o) => o.value === "no")) return null;
    set(a, v);
    const before = was && (was.answer === "yes" ? was.value || "Included" : ANSWERS.no);
    const back = was ? el("button", { class: "btn", attrs: { type: "button" }, text: `Put back: ${before}` }) : null;
    if (back) back.addEventListener("click", () => { set(was.answer, was.value); read.replaceChildren(); node.dispatchEvent(new Event("change", { bubbles: true })); pick.focus(); });
    read.replaceChildren(el("p", { class: "card-sub d-cover__from", text: where }), ...(back ? [back] : []));
    return Boolean(was);
  }
  return { def, node, pick, amount, from, sync, fill };
}

export async function renderCoverEntry(policyId, alive) {
  // Saving is refused when the dates or the premium changed, so start from what is on file now.
  const { ok } = await refreshData(0);
  await ensureData();
  if (!alive()) return;
  const found = findPolicy(policyId);
  const home = found ? `#/desk/asset/${found.asset.id}` : "#/desk";
  const back = { href: home, label: found ? found.asset.name : "Coverage" };
  const page = (title, sub, children) => deskPage({ active: "", title, sub, back }, children);
  if (!ok) return page("Record cover", "", [loadFailed(() => renderCoverEntry(policyId, alive))]);
  if (!found) return page("Policy not found", "", [emptyState({ title: "This policy is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." })]);
  const { policy, asset } = found;
  const list = await loadCoverageList(asset, { all: true });
  if (!alive()) return;
  const title = `Record cover: ${policy.line || "Policy"}`;
  if (!list) return page(title, asset.name, [emptyState({ title: "There is no coverage list for this kind of asset.", text: "An asset filed under Other has a list only when it is land." })]);
  if (list.failed) return page(title, asset.name, [loadFailed(() => renderCoverEntry(policyId, alive))]);

  const bands = entryBands(asset, policy, list).map(({ band, rows }) => {
    return { band, rows: rows.map(entryRow), count: el("span", { class: "card-sub" }) };
  });
  const rows = bands.flatMap((b) => b.rows);
  // With no row to answer, a renewal is still confirmed: until then the client reads that it was not.
  if (!rows.length && !isCarriedOver(policy)) return page(title, asset.name, [emptyState({ title: "There is nothing to record for this policy.", text: `The ${list.state ? `${stateName(list.state)} ` : ""}list has no row for this kind of policy. The client still sees it under Policies.` })]);
  const filled = rows.filter((r) => r.from).length;

  const recount = () => { for (const b of bands) b.count.textContent = rowsText(b.rows.filter((r) => r.pick.value).length, b.rows.length); };
  recount();

  const facts = factsCard(policy);
  const save = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: rows.length ? "Save cover" : "Confirm for this term" });
  const acts = el("div", { class: "d-formacts d-savebar" }, [save, cancelLink(home)]);
  const say = (text) => window.House.message(save, text, { after: acts });

  let read = null; // what the PDF said, once its answers are used
  let pressed = false; // an earlier press may have saved what has been put back since
  const nextId = crypto.randomUUID(); // the next term's, if that is what this turns out to be
  async function submit(e) {
    e.preventDefault();
    say("");
    if (pdf.unread()) return;
    const answers = Object.fromEntries(rows.map((r) => [r.def.key, { answer: r.pick.value, value: r.amount.value }]));
    const res = termsFrom(list.defs, answers, policy.terms);
    for (const r of rows) window.House.message(r.amount, res.errors[r.def.key] || "", { after: r.amount });
    const dates = facts.save();
    if (!dates.ok) return;
    const first = rows.find((r) => res.errors[r.def.key]);
    if (first) { first.node.closest("details")?.setAttribute("open", ""); first.amount.focus(); return; }
    if (!pressed && rows.length && !Object.keys(res.terms).length && !policy.termsCheckedAt && Object.values(dates.facts).every((v) => v === null)) { say("Nothing is recorded yet. Answer at least one row."); return; }
    const choice = await facts.choice(dates.facts, save);
    if (!choice || !alive()) return;
    if (choice === "taken") { say("These are the dates of a later term than this page is for. The next term is already on file: record its cover from the asset's page."); return; }
    if (choice === "stopped") { say(`These are the dates of a later term, and this one is ${policyStatusLabel(policy).toLowerCase()}. File the new one with Renew on the asset's page.`); return; }
    if (choice === "unsure") { say("Whether you may file a next term couldn't be checked. Nothing was saved. Check your connection and try again."); return; }
    const row = choice === "renew" ? termOnFile(policy, dates.facts) : null, gap = row && (read && needsRenewForm(read, policy) ? "The PDF names another insurer or policy number, which this page can't record. File the next term with Renew on the asset's page, then record its cover." : termGap(row, policy));
    if (gap) { say(gap); return; }
    const done = setButtonBusy(save, "Saving…");
    pressed = true;
    const saved = await done.last(row ? renewPolicy({ policy, id: nextId, row, terms: Object.keys(res.terms).length || policy.termsCheckedAt ? res.terms : null }) : savePolicyRecord(policy, res.terms, dates.facts));
    if (!alive()) return;
    if (!saved.ok) {
      done();
      say(saved.stale || saved.taken ? "This policy has been changed since you opened the page. Nothing was saved. Reload to see the latest."
        : row ? problem(saved) : "That was not saved. Check your connection and try again.");
      return;
    }
    await rereadData();
    if (!alive()) return;
    if (saved.again) {
      window.House.toast("An earlier try was saved, perhaps without your last changes. Check it here.");
      leaveTo(`#/desk/cover/${nextId}`);
      return;
    }
    window.House.toast(!row ? "Saved. The client's page shows it now." : "The next term is on file. The client's page shows both.");
    leaveTo(home);
  }

  // Each row the PDF answers, with its band opened: nothing is filled in out of sight.
  function fillFrom(reading) {
    facts.fill(reading.facts);
    read = reading.facts;
    const said = new Map(reading.rows.map((r) => [r.key, r]));
    let filled = 0, changed = 0;
    for (const band of bands) {
      const hit = band.rows.map((r) => (said.has(r.def.key) ? r.fill(said.get(r.def.key)) : null)).filter((c) => c !== null);
      filled += hit.length;
      changed += hit.filter(Boolean).length;
      if (hit.length) band.node.open = true;
    }
    recount();
    return { filled, changed };
  }

  // What is left in a band after the declarations page has been typed in.
  function markRest(band) {
    const btn = el("button", { class: "btn", attrs: { type: "button" }, text: "Mark the rest as not on the policy" });
    btn.addEventListener("click", async () => {
      const left = band.rows.filter((r) => !r.pick.value && mayMarkRest(r.def));
      if (!left.length) { window.House.toast("Every row here has an answer."); return; }
      const ok = await window.House.confirm({
        title: `Mark ${left.length} ${left.length === 1 ? "row" : "rows"} as not on the policy?`,
        body: `After you save, the client sees a dash for: ${left.map((r) => r.def.name).join(", ")}.`, confirm: "Mark them", opener: btn,
      });
      if (!ok || !alive()) return;
      for (const r of left) { r.pick.value = "no"; r.sync(); }
      recount();
    });
    return btn;
  }
  const bandNode = (band, i) => (band.node = el("details", { class: "card d-cover", attrs: { "data-band": band.band, ...(i === 0 ? { open: "open" } : {}) } }, [
    el("summary", {}, [el("h2", { text: bandTitle(band.band, asset.type) }), band.count, icon("chevron-down", { size: 20 })]),
    el("ul", { class: "d-cover__rows" }, band.rows.map((r) => r.node)),
    band.rows.some((r) => mayMarkRest(r.def)) ? markRest(band) : null,
  ]));

  const typed = [
    ...policy.typed.coverages.map((c) => [c.label, c.limit]), ...policy.typed.deductibles.map(([k, v]) => [`${k} deductible`.replace(/deductible deductible$/i, "deductible"), v]),
    ...policy.typed.endorsements.map((x) => ["Endorsement", x]),
  ];
  const pdf = pdfCard({ policy, keys: () => rows.map((r) => r.def.key), alive, onRead: fillFrom });
  page(title, [asset.name, policy.carrier, list.state ? `${stateName(list.state)} list` : "General list, because this asset has no state on file"].filter(Boolean).join(" · "), [
    el("p", { class: "d-lead", text: rows.length ? `Answer from the declarations page. A row left at “${ANSWERS[""]}” reads “Not on file” to the client, never a dash.`
      : "The list has no row for this kind of policy. Check what is on file against the declarations page, then confirm it for this term." }),
    policy.termsCheckedAt ? el("p", { class: "card-sub", text: `Last checked on ${dateOf(Date.parse(policy.termsCheckedAt))}. Save again to confirm it for this term.` }) : null,
    filled ? el("p", { class: "banner d-banner", text: `${filled} ${filled === 1 ? "row is" : "rows are"} filled in from the policy text. Check them: saving records them as your answer.` }) : null,
    rows.length ? pdf.node : null,
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit, change: recount } }, [facts.node, ...bands.map(bandNode), acts]),
    typed.length ? section("On file as typed", el("ul", { class: "d-bullets" }, typed.map(([k, v]) => el("li", { text: [k, v].filter(Boolean).join(": ") })))) : null,
  ]);
  pdf.take();
}
