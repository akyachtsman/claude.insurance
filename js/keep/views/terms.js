// keep/views/terms.js — a policy's terms on its own page: this one held against the last,
// the renewal that is on file, and the earlier terms. logic/terms.js decides what differs.
import { el } from "../../dom.js";
import { BANDS, rowsIn } from "../logic/coverage-details.js";
import { annualPremium, isPastTerm, policyStatusLabel, statusIsEnded } from "../logic/policies.js";
import { usd } from "../logic/format.js";
import { compareTerms, isNextTerm, percentText, wasCalledOff } from "../logic/terms.js";
import { loadCoverageList } from "./coverage-details.js";
import { detailGroup, ilink, noticePanel, ranTo, startDate } from "./shell.js";

const KIND = {
  dropped: ["Dropped", "exp"], less: ["Less cover", "warn"], changed: ["Changed", ""], more: ["More cover", "ok"], added: ["Added", "ok"],
};
const yearly = (n) => `${usd(n)} a year`;
const datesOf = (policy) => `${startDate(policy)} to ${ranTo(policy)}`;
export const termDates = (policy) => `${datesOf(policy)}${wasCalledOff(policy) ? ", did not go ahead" : ""}`;
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

// → (was, now) => what differs, in the rows this client is shown, or null when the list
// of covers can't be read.
export async function loadComparer(asset) {
  const list = await loadCoverageList(asset);
  if (!list) return (was, now) => compareTerms(was, now, asset.type, []);
  if (list.failed) return null;
  const shown = new Set(BANDS.flatMap((band) => rowsIn(list.panel, band)).map((r) => r.key));
  return (was, now) => compareTerms(was, now, asset.type, list.defs, shown);
}

const midSentence = (value) => value.replace(/^Not /, "not ").replace(/^(Included|No deductible)$/, (v) => v.toLowerCase());
const row = (name, badge, text) => el("li", {}, [
  el("div", { class: "k-terms__h" }, [el("b", { text: name }), badge]), el("span", { text }),
]);
function changeRow({ name, was, now, kind }) {
  const [word, tone] = KIND[kind];
  return row(name, el("span", { class: `k-exp${tone ? ` k-exp--${tone}` : ""}`, text: word }), `Was ${midSentence(was)}. Now ${midSentence(now)}.`);
}
function premiumRow({ premium }) {
  if (!premium) return row("Premium", null, "One of the two premiums is not on file.");
  const { was, now, diff } = premium;
  const badge = el("span", { class: `k-exp${diff > 0 ? " k-exp--warn" : diff < 0 ? " k-exp--ok" : ""}`, text: percentText(premium) || "Changed" });
  return row("Premium", badge, diff ? `Was ${yearly(was)}. Now ${yearly(now)}.` : `${yearly(now)}, as before.`);
}

// "Compared with the term before", for a policy that has one.
export function comparisonGroup(policy, compare, listed) {
  const was = policy.previous;
  if (!was) return null;
  const c = compare && compare(was, policy);
  const same = c && !c.covers.length && !c.denied.length && !c.first.length;
  const names = (text, list) => (c && list.length ? el("p", { class: "k-note", text: `${text}: ${list.join(", ")}.` }) : null);
  return detailGroup("clipboard", "Compared with the term before", [
    el("p", { class: "k-note" }, [ilink(`#/keep/policy/${was.id}`, datesOf(was))]),
    c ? el("ul", { class: "k-terms" }, [premiumRow(c), ...c.facts.map(changeRow), ...c.covers.map(changeRow)])
      : el("p", { text: "The comparison couldn't be loaded. Reload the page to try again." }),
    names("Not covered in this term, and not mentioned in the one before", c ? c.denied : []),
    names("On file for this term, and not known for the one before", c ? c.first : []),
    same ? el("p", { class: "k-note", text: policy.termsCheckedAt ? "The limits, covers and deductibles on file are the same." : "No difference in limits, covers or deductibles is on file." }) : null,
    listed && c && !policy.termsCheckedAt ? el("p", { class: "k-note", text: "Your broker has not confirmed this term's cover yet." }) : null,
  ].filter(Boolean));
}

// Which term this page shows, when it is not the one that counts today, and the renewal
// that is waiting when it is.
export function termNotices(policy, compare) {
  const here = (p, text) => el("div", { class: "k-notice__act" }, [el("a", { class: "btn", attrs: { href: `#/keep/policy/${p.id}` }, text })]);
  if (wasCalledOff(policy)) return [noticePanel("gap", "This renewal did not go ahead", `It was to run from ${datesOf(policy)}, and is on file as ${policyStatusLabel(policy)}.`, [here(policy.current, "Open the current term")])];
  if (isPastTerm(policy)) return [noticePanel("ok", "This is an earlier term", statusIsEnded(policy.status) ? `Its dates on file are ${datesOf(policy)}. Its status is ${policyStatusLabel(policy)}.` : `It ran from ${datesOf(policy)}.`, [here(policy.current, "Open the current term")])];
  if (isNextTerm(policy)) return [noticePanel("ok", policy.current.next === policy ? "This is the next term" : "This is a later term", `It starts on ${startDate(policy)}.`, [here(policy.current, "Open the current term")])];
  const { next } = policy;
  if (!next) return [];
  const c = compare && compare(policy, next), premium = annualPremium(next);
  const n = (kind) => (c ? c.covers.filter((x) => x.kind === kind).length : 0);
  const lost = [n("dropped") ? `${count(n("dropped"), "cover")} dropped` : "", n("less") ? `${count(n("less"), "cover")} reduced` : ""].filter(Boolean).join(", ");
  return [noticePanel("ok", "Your renewal is on file", [
    `The next term starts on ${startDate(next)}${next.carrier ? ` with ${next.carrier}` : ""}.`,
    premium == null ? "" : `The premium is ${yearly(premium)}${c && c.premium && c.premium.pct != null ? ` (${percentText(c.premium).toLowerCase()})` : ""}.`,
    lost ? `${lost}.` : "",
  ].filter(Boolean).join(" "), [here(next, "Compare it with this term")])];
}

export function earlierTerms({ past = [] }) {
  if (!past.length) return null;
  return detailGroup("book", "Earlier terms", el("ul", { class: "k-terms" }, past.map((p) => el("li", {}, [
    el("div", { class: "k-terms__h" }, [ilink(`#/keep/policy/${p.id}`, datesOf(p))]),
    el("span", { text: [wasCalledOff(p) ? "Did not go ahead" : "", p.carrier, annualPremium(p) == null ? "" : yearly(annualPremium(p))].filter(Boolean).join(" · ") }),
  ]))));
}
