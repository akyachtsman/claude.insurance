// keep/views/sharing.js — read-only access to a client's records. For the client:
// "People who can view" on the Account page. For the person they name: the list of
// clients who share with them (#/keep/shared), and what stands in for the records
// when they cannot be opened.
import { el, mount } from "../../dom.js";
import { go } from "../../main.js";
import { icon } from "../../icons.js";
import { addGrant, authEpoch, endGrant, getShared, getUser, loadGrants, openRecords, viewing } from "../../supabase.js";
import { shortDay } from "../logic/format.js";
import { OWN, RELATIONS, grantRow, relationLabel } from "../logic/sharing.js";
import { dialogField, formDialog } from "./dialogs.js";
import { brokerName, detailGroup, loadingText, originBackRow, page, setButtonBusy } from "./shell.js";

// ── The client's side ───────────────────────────────────────────────────────
// Draws itself once the list is read, so the Account page never waits for it.
export function peopleSection() {
  const body = el("div", { class: "k-people" }, [loadingText("Loading…", { class: "k-setnote" })]);
  const epoch = authEpoch();
  const { id, email } = getUser();
  async function draw() {
    const { ok, available, grants } = await loadGrants(id);
    if (!body.isConnected || authEpoch() !== epoch) return;
    if (!ok) return body.replaceChildren(el("p", { class: "k-setnote", text: "This list couldn't be loaded. Reload the page to try again." }));
    if (!available) return body.replaceChildren(el("p", { class: "k-setnote", text: "Sharing isn't available yet." }));
    const open = grants.filter((g) => !g.ended), past = grants.filter((g) => g.ended).reverse();
    const add = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [icon("plus", { size: 18 }), el("span", { text: "Add a person" })]);
    add.addEventListener("click", async () => { if (await addPerson({ me: email, open, epoch, opener: add })) { setButtonBusy(add, "Updating…"); draw(); } });
    body.replaceChildren(...[
      open.length ? el("ul", { class: "k-people__list" }, open.map((g) => personRow(g, draw))) : null,
      add,
      past.length ? el("details", { class: "k-people__past" }, [
        el("summary", { text: `Past access (${past.length})` }),
        el("ul", { class: "k-people__list" }, past.map((g) => el("li", {}, [who(g, `${shortDay(g.since)} to ${shortDay(g.ended)}`)]))),
      ]) : null,
    ].filter(Boolean));
  }
  queueMicrotask(draw);
  return detailGroup("handshake", "People who can view", [
    el("p", { class: "k-setnote", text: `Let a spouse, accountant or adviser see your entities, assets and policies. They can't change anything, and they don't see your documents, your requests or your messages with ${brokerName()}.` }),
    body,
  ]);
}

const who = (g, line) => el("div", { class: "k-people__who" }, [
  el("b", { text: g.name }), el("span", { text: `${relationLabel(g.relation)} · ${g.email}` }), el("span", { text: line }),
]);

function personRow(g, redraw) {
  const remove = el("button", { class: "btn btn-secondary", attrs: { type: "button", "aria-label": `Remove ${g.name}` }, text: "Remove" });
  remove.addEventListener("click", async () => {
    const yes = await window.House.confirm({ title: `Remove ${g.name}?`, body: "They stop seeing your records at once. You can add them again later.", confirm: "Remove", kind: "delete", opener: remove });
    if (!yes) return;
    const done = setButtonBusy(remove, "Removing…");
    const { ok } = await endGrant(g.id);
    if (!ok) {
      done();
      return window.House.notice({ title: `${g.name} can still view`, body: "That wasn't saved. Check your connection and try again.", opener: remove });
    }
    redraw();
  });
  return el("li", {}, [who(g, g.opened ? `Last opened ${shortDay(g.opened)}` : `Added ${shortDay(g.since)}. Not opened yet.`), remove]);
}

function addPerson({ me, open, epoch, opener }) {
  const name = el("input", { attrs: { type: "text", maxlength: "120", autocomplete: "off" } });
  const email = el("input", { attrs: { type: "email", maxlength: "254", autocomplete: "off", autocapitalize: "none", spellcheck: "false" } });
  const relation = el("select", {}, RELATIONS.map(([v, t]) => el("option", { attrs: { value: v }, text: t })));
  // The address is the key to the records, so it is read back as it will be used.
  const check = el("p", { class: "k-people__check", attrs: { role: "status" } });
  email.addEventListener("input", () => {
    const v = email.value.trim().toLowerCase();
    check.textContent = v.includes("@") ? `Whoever signs in as ${v} will see your records. Check it is right.` : "";
  });
  return formDialog({
    title: "Add a person", submit: "Let them view", opener,
    intro: `They sign in with this address. If they have no Harborline login yet, ask ${brokerName()} to set one up for it.`,
    body: [dialogField("Name", name, { required: true }), dialogField("Email address they sign in with", email, { required: true }), check, dialogField("Who they are to you", relation, { required: true })],
    save: async () => {
      const v = grantRow({ name: name.value, email: email.value, relation: relation.value }, { me, open });
      if (!v.ok) { ({ name, email })[v.field].focus(); return v.error; }
      const res = await addGrant(v.row, epoch);
      return res.ok ? "" : res.error;
    },
  });
}

// ── The viewer's side ───────────────────────────────────────────────────────
function openButton(label, owner, now, about) {
  if (now) return el("span", { class: "pill pill-info", text: "Open now" });
  const b = el("button", { class: "btn btn-secondary", attrs: { type: "button", "aria-label": `${label}: ${about}` }, text: label });
  b.addEventListener("click", () => { openRecords(owner); go("#/keep"); });
  return b;
}

export function renderKeepShared() {
  const shared = getShared(), theirs = viewing();
  mount(page("shared", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Shared with you" }),
    el("p", { class: "k-sub", text: "Clients who let you see their insurance. You can read their records but not change them." }),
    shared.length ? el("ul", { class: "k-people__list" }, [
      ...shared.map((s) => el("li", {}, [
        el("div", { class: "k-people__who" }, [
          el("b", { text: s.name }),
          el("span", { text: s.locked ? "Needs two-step sign-in" : `Shared since ${shortDay(s.since)}` }),
        ]),
        openButton("View", s.owner, theirs && theirs.owner === s.owner, s.name),
      ])),
      getUser().isClient ? el("li", {}, [
        el("div", { class: "k-people__who" }, [el("b", { text: "Your own records" }), el("span", { text: getUser().name })]),
        openButton("View", OWN, !theirs, "your own records"),
      ]) : null,
    ]) : el("div", { class: "k-empty", text: "Nobody shares their insurance with you at the moment." }),
  ].filter(Boolean), { read: true }));
}

// The client signs in with a second step, so the person viewing must as well.
export function renderKeepLocked() {
  const { name } = viewing();
  mount(page("shared", [
    el("h1", { class: "k-h1", text: "Turn on two-step sign-in first" }),
    el("p", { class: "k-sub", text: `${name} protects their account with a code from an authenticator app, so you need one too before you can see their records. It takes about two minutes.` }),
    el("div", { class: "k-btn-row" }, [el("a", { class: "btn btn-primary", attrs: { href: "#/keep/security" }, text: "Turn it on" })]),
  ], { read: true }));
}

export function renderKeepNothingShared() {
  mount(page("home", [
    el("h1", { class: "k-h1", text: "Nothing to show yet" }),
    el("p", { class: "k-sub", text: "No client shares their insurance with this login right now. If you expected to see someone’s, ask them to add this address on their Account page:" }),
    el("p", {}, [el("b", { text: getUser().email })]),
    el("p", { class: "k-sub", text: "Here for your own insurance? Start with the person, business or trust you want to protect." }),
    el("div", { class: "k-btn-row" }, [el("a", { class: "btn btn-secondary", attrs: { href: "#/keep/add-entity" } }, [icon("plus", { size: 18 }), el("span", { text: "Add entity" })])]),
  ], { read: true }));
}
