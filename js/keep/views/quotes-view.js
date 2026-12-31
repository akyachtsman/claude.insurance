// keep/views/quotes-view.js — the quotes a broker shows the client, side by side
// (#/keep/quotes/:id, a placement's id; without one, every set), the choice of one,
// and the links to them on the home page, an asset and a request.
import { el, mount } from "../../dom.js";
import { icon } from "../../icons.js";
import { authEpoch, chooseQuote, loadQuotes } from "../../supabase.js";
import { daysFromToday, isoDay } from "../logic/days.js";
import { quotedPremium } from "../logic/format.js";
import { canChoose, compareRows, lowestOf, quoteFor, setNotice, underWay, yearlyNote } from "../logic/quotes.js";
import { backLink, brokerName, dateFromDays, failedBox, ilink, noticePanel, page, renderGuard, saved, setButtonBusy } from "./shell.js";

const hrefOf = (set) => `#/keep/quotes/${encodeURIComponent(set.id)}`;
const dayOf = (iso) => dateFromDays(daysFromToday(iso));
const chosenDay = (q) => dayOf(isoDay(new Date(q.chosenAt)));

function askHref(set) {
  if (set.requestId) return `#/keep/conversation/${encodeURIComponent(set.requestId)}`;
  return `#/keep/request?${new URLSearchParams({ asset: set.assetId, message: `About the ${set.cover} quotes for ${set.assetName}:\n\n` })}`;
}

// What the set is waiting for, above its table.
function standing(set) {
  const who = set.pick && set.pick.company;
  const agreed = set.state === "withdrawn" ? `${quotedPremium(set.pick)} on ${chosenDay(set.pick)}` : "";
  const say = {
    bound: ["ok", `${who} is bound`, `${brokerName(true)} has arranged this cover. The policy appears with ${set.assetName} once it is issued.`],
    issued: ["ok", `${who} issued the policy`, `Find it with ${set.assetName}.`],
    chosen: ["ok", `You chose ${who}`, `${brokerName(true)} arranges it next. You are not covered by it until ${brokerName()} confirms it is bound. You can still choose another.`],
    changed: ["gap", `${who} changed its quote after you chose it`, "The new terms are below. Choose again if you still want it."],
    lapsed: ["gap", `${who}'s quote is past its date`, `You chose it, and it was not bound in time. Choose another, or ask ${brokerName()} for a new one.`],
    withdrawn: ["gap", `${who}'s quote is no longer available`, `You chose it at ${agreed}. ${brokerName(true)} will be in touch.${set.quotes.some((q) => canChoose(set, q)) ? " You can also choose another below." : ""}`],
    past: ["gap", "These quotes are past their date", `Ask ${brokerName()} for new ones.`],
  }[set.state];
  return say ? noticePanel(...say) : null;
}

function comparison(set, redraw) {
  const { quotes } = set, lowest = lowestOf(quotes);
  const row = (label, cells) => el("tr", {}, [el("th", { attrs: { scope: "row" }, text: label }), ...cells.map((c) => el("td", {}, [].concat(c)))]);
  const note = (text) => (text ? el("span", { class: "k-quotes__sub", text }) : null);
  const plain = (value, none) => el("span", value ? { text: value } : { class: "k-quotes__sub", text: none });
  const table = el("table", {}, [
    el("thead", {}, [el("tr", {}, [
      el("td"),
      ...quotes.map((q) => el("th", { class: q === set.pick ? "is-pick" : "", attrs: { scope: "col" } }, [el("span", { text: q.company }), q.surplus ? el("span", { class: "tag", text: "Surplus lines" }) : null])),
    ])]),
    el("tbody", {}, [
      row("Premium", quotes.map((q) => [el("b", { class: "k-quotes__price", text: quotedPremium(q) }), note(yearlyNote(q)), q === lowest ? el("span", { class: "tag", text: "Lowest premium" }) : null])),
      ...compareRows(quotes).map((r) => row(r.label, r.values.map((v) => plain(v, "Not stated")))),
      row("Good until", quotes.map((q) => (q.past ? el("span", { class: "k-quotes__past", text: `Ended ${dayOf(q.validUntil)}` }) : plain(q.validUntil && dayOf(q.validUntil), "Not stated")))),
      row("Your choice", quotes.map((q) => choice(set, q, redraw))),
    ]),
  ]);
  const label = `Quotes for ${set.cover}, ${set.assetName}`;
  return el("div", { class: "k-quotes", attrs: { tabindex: "0", role: "region", "aria-label": label } }, [table]);
}

function choice(set, q, redraw) {
  if (q.stage !== "offered" || (q === set.pick && !q.changed && !q.past)) {
    const text = q.stage === "offered" ? "Chosen" : q.stage === "bound" ? "Bound" : "Policy issued";
    return [el("span", { class: "k-exp k-exp--ok" }, [icon("check", { size: 14 }), el("span", { text })]), q.stage === "offered" ? el("span", { class: "k-quotes__sub", text: chosenDay(q) }) : null];
  }
  if (!canChoose(set, q)) return el("span", { class: "k-quotes__sub", text: q.past ? "Past its date" : "Not taken" });
  const epoch = authEpoch();
  const btn = el("button", { class: "btn btn-primary", attrs: { type: "button", "aria-label": `Choose ${q.company}, ${quotedPremium(q)}` } }, [el("span", { text: "Choose" })]);
  btn.addEventListener("click", async () => {
    const yes = await window.House.confirm({
      title: `Choose ${q.company} at ${quotedPremium(q)}?`, confirm: "Choose this quote", opener: btn,
      body: `${brokerName(true)} sees your choice and arranges the policy. You are not covered by it until ${brokerName()} confirms it is bound.`,
    });
    if (!yes || authEpoch() !== epoch) return;
    const done = setButtonBusy(btn, "Saving…");
    const res = await chooseQuote(q);
    if (authEpoch() !== epoch) return;
    if (res.ok || res.stale) {
      return redraw(res.ok ? `You chose ${q.company}.` : "This quote has changed or is no longer offered. Showing the latest.", !res.ok);
    }
    done();
    window.House.toast("That wasn't saved. Check your connection and try again.", { error: true });
  });
  return btn;
}

function setSection(set, redraw, alone) {
  const surplus = set.quotes.some((q) => q.surplus);
  return el("section", { class: "k-quoteset", attrs: { "data-set": set.id } }, [
    alone ? null : el("h2", { class: "k-lbl" }, [ilink(hrefOf(set), `${set.cover}, ${set.assetName}`)]),
    standing(set),
    set.quotes.length ? comparison(set, redraw) : null,
    surplus ? el("p", { class: "k-note", text: "Surplus lines: the state's guaranty fund does not pay your claims if this insurer fails." }) : null,
    el("p", { class: "k-note" }, [el("span", { text: "Something unclear? " }), ilink(askHref(set), `Ask ${brokerName()}`), el("span", { text: "." })]),
  ]);
}

export async function renderKeepQuotes(id) {
  const current = renderGuard();
  const { ok, sets } = await loadQuotes();
  if (!current()) return;
  const shown = id ? sets.filter((s) => s.id === id) : sets;
  const alone = id && shown.length === 1 ? shown[0] : null;
  const epoch = authEpoch();
  const redraw = (text, error) => {
    if (!current()) return saved(current, epoch, "", text); // they have gone on: said there, and their page stays
    window.House.toast(text, { error });
    return renderKeepQuotes(id);
  };
  const empty = !ok || shown.length ? "" : id ? `These quotes are no longer open. Ask ${brokerName()} if you expected to see them.` : `No quotes yet. When ${brokerName()} has some for you to compare, they appear here.`;
  mount(page("assets", [
    alone ? backLink(`#/keep/asset/${encodeURIComponent(alone.assetId)}`, alone.assetName) : backLink("#/keep", "home"),
    el("h1", { class: "k-h1", text: alone ? `${alone.cover} quotes` : "Quotes" }),
    el("p", { class: "k-sub", text: alone ? `For ${alone.assetName}, gathered by ${brokerName()}.` : `What insurers offered, gathered by ${brokerName()}.` }),
    ok ? null : failedBox("Your quotes", () => renderKeepQuotes(id)),
    empty ? el("div", { class: "k-empty", text: empty }) : null,
    ...shown.map((s) => setSection(s, redraw, Boolean(alone))),
  ]));
}

// Above the home page's lists, one line for each set that is under way.
export function quotesUnderWay(sets) {
  return underWay(sets).map((set) => {
    const { title, text } = setNotice(set);
    return el("a", { class: "k-newmsg", attrs: { href: hrefOf(set) } }, [icon("clipboard", { size: 20 }), el("span", {}, [el("b", { text: title }), el("span", { text })])]);
  });
}

// Beside a cover the asset lacks, in place of the button that asks for it. Null when it has no quote.
export function quotedCover(sets, assetId, title) {
  const quoted = quoteFor(sets, assetId, title);
  return quoted && el("a", { class: "btn", attrs: { href: hrefOf(quoted.set), "aria-label": `${quoted.text}: ${title}, ${quoted.set.assetName}` } }, [icon("clipboard", { size: 16 }), el("span", { text: quoted.text })]);
}

const STANDS = { open: "Waiting for your choice", changed: "Terms changed, choose again", lapsed: "The one you chose has ended", withdrawn: "The one you chose is no longer available", past: "Past their date" };
// On the asset's own page and on the request they answer.
export function quoteLinks(sets) {
  return sets.length ? el("div", { class: "k-quotelinks" }, sets.map((set) => el("a", { class: "k-att", attrs: { href: hrefOf(set) } }, [
    el("span", { class: "k-att__ic" }, [icon("clipboard", { size: 20 })]),
    el("span", { class: "k-att__main" }, [
      el("span", { class: "k-att__t", text: `${set.cover}${set.quotes.length ? `: ${set.quotes.length === 1 ? "1 quote" : `${set.quotes.length} quotes`}` : ""}` }),
      el("span", { class: "k-att__s", text: STANDS[set.state] || `${set.pick.company}, ${{ chosen: "chosen", bound: "bound", issued: "policy issued" }[set.state]}` }),
    ]),
    el("span", { class: "k-report__count", text: set.quotes.length > 1 ? "Compare" : "Open" }),
  ]))) : null;
}
