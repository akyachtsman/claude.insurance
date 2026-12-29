// desk/views/packet.js — the submission packet for one asset: the broker says what they
// are asking for and who it goes to, sees the page the underwriter will get, and prints
// it, copies it or writes the email. Nothing is saved or sent from here.
import { el, labelled } from "../../dom.js";
import { replaceRoute } from "../../main.js";
import { documentsState, fetchRules, findAsset, getUser, loadClients, loadDirectory, loadRequests, refreshData } from "../../supabase.js";
import { assetState } from "../../keep/logic/coverage-details.js";
import { requestsFor } from "../logic/coverage.js";
import { directoryRows, networkInfo } from "../logic/markets.js";
import { PACKET_LIMITS, askedFor, buildPacket, openAsks, packetEmail, packetText, filesOn, toFind, unanswered } from "../logic/packet.js";
import { documentButton } from "../../keep/views/shell.js";
import { approvalIn } from "../logic/territory.js";
import { underwriterOptions } from "./placements.js";
import { BROKERAGE, copyText, dateOf, dayText, deskPage, emptyState, facts, linked, loadFailed, pill, section, viewState } from "./shell.js";

const lines = (v) => (Array.isArray(v) ? el("div", {}, v.map((t) => el("div", { text: t }))) : v);
const rowsList = (rows) => facts(rows.map(([k, v]) => [k, lines(v)]));

function sheetOf(packet) {
  return el("article", { class: "card d-packet", attrs: { "aria-label": "The packet" } }, [
    el("h2", { text: `Submission: ${packet.title}` }),
    packet.to ? el("p", { text: `For ${packet.to}` }) : null,
    el("p", { class: "card-sub", text: packet.byline }),
    ...packet.parts.map((p) => el("section", {}, [
      el("h3", { text: p.title }),
      (p.items || []).length ? el("ul", { class: "d-bullets" }, p.items.map((t) => el("li", { text: t }))) : null,
      (p.rows || []).length ? rowsList(p.rows) : null,
      p.text ? el("p", { class: "d-packet__text", text: p.text }) : null,
      ...(p.policies || []).map((x) => el("div", { class: "d-packet__policy" }, [el("h4", { text: x.title }), rowsList(x.rows)])),
    ])),
  ]);
}

// The PDF a browser saves is named after the page.
let titleWas = null;
function printAs(name) {
  // Pressed twice before the first print is over, the page's own title is still the one kept.
  if (titleWas === null) {
    titleWas = document.title;
    window.addEventListener("afterprint", () => { document.title = titleWas; titleWas = null; }, { once: true });
  }
  document.title = name;
  window.print();
}

export async function renderPacket(id, params, alive) {
  const [{ ok: clientsOk, clients }, { ok: requestsOk, requests }, settings, directory, tree] =
    await Promise.all([loadClients(), loadRequests(), fetchRules(), loadDirectory(), refreshData()]);
  if (!alive()) return;
  const frame = { active: "", title: "Submission packet", back: { href: `#/desk/asset/${id}`, label: "Asset" } };
  if (!clientsOk || !requestsOk || !tree.ok) { deskPage(frame, [loadFailed(() => renderPacket(id, params, alive))]); return; }
  const found = findAsset(id);
  if (!found || !found.entity) {
    deskPage({ ...frame, title: "Asset not found", back: { href: "#/desk", label: "Coverage" } }, [emptyState({ title: "This asset is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." })]);
    return;
  }
  const { asset, entity } = found;
  const client = clients.find((c) => c.id === entity.owner) || null;
  const suggested = params.get("cover") || askedFor({ asset, entity, missing: toFind({ asset, entity, settings }) }, dayText);
  const people = directoryRows(directory).map((r) => ({ ...r, company: approvalIn(r.company, assetState(asset)) }));
  // `asked` stays null until the broker writes their own, so a gap closed since is not
  // still asked for.
  // Only what the broker wrote here (`mine`) is kept: text carried over from another
  // underwriter may have changed there since.
  let st = viewState(`packet:${id}?${params}`, {});
  if (!st.mine) Object.assign(st, { to: params.get("to") || "", asked: null, start: "", note: "", named: true, premiums: true });
  const user = getUser(), broker = { name: user.name, firm: BROKERAGE, email: user.email };
  const who = () => people.find((r) => r.underwriter.id === st.to) || null;
  // Not a number while empty, or when the year has a digit too many.
  const startAt = () => Date.parse(`${st.start}T00:00:00`);
  const askedNow = () => st.asked ?? suggested;

  const packet = () => buildPacket({
    asset, entity, client, broker, to: who(), asked: askedNow(), note: st.note, named: st.named, premiums: st.premiums,
    start: Number.isNaN(startAt()) ? "" : dateOf(startAt()), prepared: dayText(0),
  }, dayText);
  const sheet = el("div", {}), about = el("div", {});
  const status = el("p", { class: "card-sub", attrs: { role: "status" } });
  const email = el("a", { class: "btn", text: "Write the email" });
  // A link cannot carry a file.
  email.addEventListener("click", () => { status.textContent = "Your email opens with the letter written. Save the packet as a PDF and attach it before you send."; });
  const draw = () => {
    sheet.replaceChildren(sheetOf(packet()));
    status.textContent = "";
    const href = packetEmail({ asset, to: who(), asked: askedNow(), broker });
    email.hidden = !href;
    if (href) email.setAttribute("href", href);
  };
  // Theirs, for the broker's eyes: none of it goes on the packet.
  const drawAbout = () => {
    const to = who();
    about.hidden = !to;
    if (!to) return;
    const { underwriter: u, company: c } = to;
    about.replaceChildren(section(u.name, [
      pill(networkInfo(c).label, networkInfo(c).pill),
      facts([["How to submit", linked(u.submit)], ["Goes through", c.partner], ["Phone", u.phone], ["Email", u.email || "None on file"]]),
      ...(u.needs.length ? [el("h3", { text: "What to attach for them" }), el("ul", { class: "d-bullets" }, u.needs.map((n) => el("li", { text: n })))] : []),
    ], { sub: "From your list. None of this goes in the packet." }));
  };

  const field = (label, control, hint) => {
    control.classList.add("input");
    return labelled(label, control, hint ? el("p", { class: "card-sub", text: hint }) : null);
  };
  // Each control writes to `st`, which is then somebody's draft (`mine`), and can show it again.
  const shows = [];
  const change = (key, value) => { st[key] = value; st.mine = true; draw(); };
  const input = (tag, key, value, attrs) => {
    const node = el(tag, { attrs: { id: `d-packet-${key}`, autocomplete: "off", ...attrs } });
    shows.push(() => { node.value = value(); });
    node.addEventListener("input", () => change(key, node.value));
    return node;
  };
  const check = (key, label) => {
    const box = el("input", { class: "checkbox", attrs: { type: "checkbox" } });
    shows.push(() => { box.checked = st[key]; });
    box.addEventListener("change", () => change(key, box.checked));
    return el("label", { class: "d-check" }, [box, el("span", { text: label })]);
  };
  const pick = el("select", { attrs: { id: "d-packet-to" } }, underwriterOptions({ asset, directory, blank: "Nobody in particular" }));
  // A list that did not load says nothing about who is still on it.
  if (directory.ok && !who()) st.to = "";
  pick.value = who() ? st.to : "";
  pick.addEventListener("change", () => {
    // Opened for one underwriter: the address follows the choice, so the link that led here
    // still opens on its own. What was typed goes along, unless they have a draft already:
    // then that one opens, and this one stays with its underwriter.
    if (params.has("to")) {
      params = new URLSearchParams(params);
      params.set("to", pick.value);
      const theirs = viewState(`packet:${id}?${params}`, {});
      st = theirs.mine ? theirs : Object.assign(theirs, st, { mine: false }); // carried along, not yet written for them
      replaceRoute(`#/desk/packet/${id}?${params}`);
    } else st.mine = true;
    st.to = pick.value;
    shows.forEach((show) => show());
    drawAbout(); draw();
  });

  const print = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Print or save as PDF" });
  print.addEventListener("click", () => printAs(`Submission, ${asset.name}`));
  const copy = el("button", { class: "btn", attrs: { type: "button" }, text: "Copy as text" });
  copy.addEventListener("click", async () => {
    status.textContent = (await copyText(packetText(packet()))) ? "Copied. Paste it into your email." : "Your browser did not allow copying. Print it or save it as a PDF.";
  });
  const files = filesOn(asset);
  const gaps = unanswered(asset);
  const asks = openAsks(requestsFor(asset, entity, requests));

  drawAbout();
  draw();
  deskPage({ ...frame, sub: [asset.name, client && client.name].filter(Boolean).join(" · "), actions: [email, copy, print] }, [
    status,
    el("div", { class: "d-finder" }, [
      el("div", { class: "d-stack d-packet__ask" }, [
        section("What goes in it", el("div", { class: "d-form" }, [
          people.length ? field("Underwriter", pick)
            : el("p", { class: "card-sub", text: directory.ok ? "Your underwriter list is empty, so this is addressed to nobody." : "Your underwriter list could not be loaded. Reload the page to address this to someone." }),
          field("Asking for", input("textarea", "asked", askedNow, { rows: "4", maxlength: String(PACKET_LIMITS.asked) }), "One cover a line, with the limit you want."),
          field("Cover to start", input("input", "start", () => st.start, { type: "date", max: "9999-12-31" })),
          field("Note to the underwriter", input("textarea", "note", () => st.note, { rows: "4", maxlength: String(PACKET_LIMITS.note) })),
          el("div", {}, [check("named", "Name the client"), check("premiums", "Show current premiums"),
            el("p", { class: "card-sub", text: "The asset's name, address and details go as they are on file. Leaving the client's name off does not take it out of those." })]),
        ])),
        asks.length ? section("The client asked for", el("ul", { class: "d-bullets" }, asks.map((r) => el("li", {}, [el("a", { attrs: { href: `#/desk/request/${r.id}` }, text: r.subject })]))), { sub: "In their own words, so not copied into the packet." }) : null,
        about,
        files.length ? section("Documents on file", el("ul", { class: "d-list d-docs" }, files.map(({ doc, line }) => el("li", {}, [
          el("div", {}, [el("b", { text: doc.name }), el("span", { class: "card-sub", text: line })]), documentButton(doc),
        ]))), { sub: "Download the ones to attach. They show policy numbers, and may name a lender." }) : null,
        documentsState() === "failed" ? section("Documents on file", el("p", { text: "The documents couldn't be loaded. Reload the page to try again." })) : null,
        gaps.length ? section("Not on file", el("ul", { class: "d-bullets" }, gaps.map((g) => el("li", { text: g }))), { sub: "Underwriters ask for these. Ask the client, or say so in the note." }) : null,
      ]),
      sheet,
    ]),
  ]);
  shows.forEach((show) => show());
}
