// desk/views/leads.js — what visitors sent from the public questionnaire
// (#/desk/leads), and one of them (#/desk/lead/:id). The database decides who reads
// one: the demo login gets invented samples only (.main/SECURITY.md, Leads).
import { el } from "../../dom.js";
import { getCoverage, getQuestionnaire } from "../../content.js";
import { authEpoch, loadLeads, setLeadStatus } from "../../supabase.js";
import { LEAD_STATUS, filterLeads, leadActions, leadAnswers, leadCovers, leadFor, mailLink, phoneLink, statusOf } from "../logic/leads.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { dataTable, dateOf, deskPage, emptyState, facts, loadFailed, pill, rowLink, searchField, section, selectField, viewState } from "./shell.js";

const FRAME = { active: "leads", title: "Leads", sub: "What visitors to the website asked a broker to go through with them, newest first." };
const statusPill = (lead) => pill(statusOf(lead).label, statusOf(lead).pill);
const reach = (text, href) => (href ? el("a", { attrs: { href }, text }) : text);
const sampleNote = () => el("div", { class: "banner d-banner", attrs: { role: "note" }, text: "Sample leads. These people are invented: this login is public, so it is never shown a real one." });
const none = (takes) => (takes
  ? emptyState({ title: "No leads yet.", text: "When a visitor finishes the questionnaire and sends it, it appears here and you get an email." })
  : emptyState({ title: "Leads are not switched on.", text: "This brokerage is not the one that receives leads from the website." }));

export async function renderLeads(alive) {
  const [{ ok, leads, takes }, coverage] = await Promise.all([loadLeads(), getCoverage()]);
  if (!alive()) return;
  if (!ok) { deskPage(FRAME, [loadFailed(() => renderLeads(alive))]); return; }
  if (!leads.length) { deskPage(FRAME, [none(takes)]); return; }
  const st = viewState("leads", { query: "", status: "" });
  const count = (status) => leads.filter((l) => l.status === status).length;
  const essentials = (l) => leadCovers(l, coverage).filter((c) => c.essential).length;
  const results = el("div", { class: "d-results", attrs: { "aria-live": "polite" } });
  const draw = () => {
    const shown = filterLeads(leads, st);
    results.replaceChildren(shown.length ? dataTable([
      { label: "Name", sort: (l) => l.name, cell: (l) => rowLink(`#/desk/lead/${l.id}`, l.name) },
      { label: "Status", sort: (l) => Object.keys(LEAD_STATUS).indexOf(l.status), cell: statusPill },
      { label: "Sent", sort: (l) => l.at, cell: (l) => dateOf(l.at) },
      { label: "For", sort: leadFor, cell: leadFor },
      { label: "Cover", sort: (l) => essentials(l), cell: (l) => `${essentials(l)} essential` },
      { label: "Reach them", cell: (l) => l.email || l.phone },
    ], shown, "Leads") : emptyState({ title: "No leads match.", action: { label: "Clear filters", onClick: () => { Object.assign(st, { query: "", status: "" }); return renderLeads(alive); } } }));
  };
  const set = (k) => (v) => { st[k] = v; draw(); };
  draw();
  deskPage(FRAME, [
    leads[0].sample ? sampleNote() : null,
    el("div", { class: "toolbar d-toolbar" }, [
      searchField("Search leads", st.query, set("query")),
      selectField("Status", [["", `Any (${leads.length})`], ...Object.entries(LEAD_STATUS).map(([k, s]) => [k, `${s.label} (${count(k)})`])], st.status, set("status")),
    ]),
    results,
  ]);
}

export async function renderLead(id, alive) {
  const [{ ok, leads }, coverage, questionnaire] = await Promise.all([loadLeads(id), getCoverage(), getQuestionnaire()]);
  if (!alive()) return;
  const frame = { active: "leads", title: "Lead", back: { href: "#/desk/leads", label: "Leads" } };
  if (!ok) { deskPage(frame, [loadFailed(() => renderLead(id, alive))]); return; }
  const lead = id && leads[0]; // with no id, every lead was read
  if (!lead) { deskPage(frame, [emptyState({ title: "This lead is not on file.", text: "It may not be one you can see." })]); return; }

  const login = authEpoch();
  const buttons = leadActions(lead.status).map(({ to, label }) => {
    const btn = el("button", { class: "btn", attrs: { type: "button" }, text: label });
    btn.addEventListener("click", async () => {
      // Asked by one login, never done as another.
      if (authEpoch() !== login) return;
      window.House.message(btn, "");
      const done = setButtonBusy(btn, "Saving…");
      const res = await setLeadStatus(lead.id, to, lead.status);
      if (!res.ok && !res.stale) { done(); window.House.message(btn, "That was not saved. Reload the page and try again."); return; }
      window.House.toast(res.stale ? "Someone else has already changed this lead. Showing where it is now." : `Now: ${LEAD_STATUS[to].label}.`);
      renderLead(id, alive);
    });
    return btn;
  });
  if (!lead.clientId && !lead.sample) buttons.push(el("a", { class: "btn btn-primary", attrs: { href: `#/desk/client/new?lead=${lead.id}` } }, [el("span", { text: "Invite as client" })]));
  const covers = leadCovers(lead, coverage);
  const answers = leadAnswers(lead, questionnaire);
  deskPage({ ...frame, title: lead.name, actions: buttons }, [
    lead.sample ? sampleNote() : null,
    el("div", { class: "grid d-two" }, [
      el("div", { class: "d-panel" }, [
        section("Contact", facts([
          ["Status", statusPill(lead)],
          ["Email", lead.email && reach(lead.email, mailLink(lead.email))],
          ["Phone", lead.phone && reach(lead.phone, phoneLink(lead.phone))],
          ["Asking about", leadFor(lead)],
          ["Sent", dateOf(lead.at)],
          ["Client record", lead.clientId && el("a", { attrs: { href: `#/desk/client/${lead.clientId}` }, text: "Open the client" })],
        ])),
        section("What they answered", answers.length ? facts(answers) : el("p", { text: "No answers came with this lead." })),
      ]),
      section("Cover to talk about", covers.length
        ? el("ul", { class: "d-list d-list--tight" }, covers.map((c) => el("li", {}, [el("span", { text: c.title }), pill(c.essential ? "Essential" : "Recommended")])))
        : el("p", { text: "Their answers flagged nothing." })),
    ]),
  ]);
}
