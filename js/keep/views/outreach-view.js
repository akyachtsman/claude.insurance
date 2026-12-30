// keep/views/outreach-view.js — what the broker's outreach shows a client: the
// Coverage review (#/keep/review), the industry Updates (#/keep/updates), and
// the latest update on the home page. The rules live in logic/standards.js
// and logic/briefings.js.
import { el, mount } from "../../dom.js";
import { icon } from "../../icons.js";
import { getBriefings } from "../../content.js";
import { authEpoch, fetchRules, getEntities, loadDecisions, loadQuotes, loadRequests, recordsFailed, saveDecisions } from "../../supabase.js";
import { assetMeta } from "../logic/asset-meta.js";
import { issueDate, issuesFor } from "../logic/briefings.js";
import { decisionOn, decisionRow } from "../logic/decisions.js";
import { longDay } from "../logic/format.js";
import { isPending } from "../logic/requests.js";
import { askedAbout, reviewEntities, standardRows } from "../logic/standards.js";
import { quotedCover } from "./quotes-view.js";
import { brokerName, assetTypeLabel, cic, ilink, originBackRow, page, renderGuard, reportCard, setButtonBusy, statTile } from "./shell.js";

const GROUPS = {
  missing: { pill: "pill-danger", label: "Missing cover" },
  fix: { pill: "pill-warning", label: "Needs fixing" },
  consider: { pill: "pill-info", label: "Worth considering" },
};
const GROUP_ORDER = Object.keys(GROUPS);
const pill = (cls, text) => el("span", { class: `pill ${cls}`, text });

// A button that shows or hides the panel after it.
function disclosure(label, panel) {
  panel.hidden = true;
  const btn = el("button", { class: "btn", attrs: { type: "button", "aria-expanded": "false" } }, [
    el("span", { text: label }), icon("arrow-right", { size: 16, class: "k-chev" }),
  ]);
  btn.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    btn.classList.toggle("is-open", !panel.hidden);
    btn.setAttribute("aria-expanded", String(!panel.hidden));
  });
  return [btn, panel];
}

// One finding, with the button that starts a request about it, or the request
// already open about it. The client may instead keep things as they are, which is
// recorded and can be undone. It stays on the page and in the counts: the cover is
// still not there.
function findingRow(item, f, { open, sets, decisions, decide }) {
  const quoted = quotedCover(sets, item.asset.id, f.title);
  const asked = askedAbout(item, f.id, open);
  const settled = decisions && !asked ? decisionOn(item, f, decisions) : null;
  const status = el("p", { class: "k-find__why", attrs: { role: "status" } });
  const choice = (label, decision, about) => {
    const btn = el("button", { class: "btn", attrs: { type: "button", "aria-label": `${label}: ${about}` } }, [el("span", { text: label })]);
    btn.addEventListener("click", () => decide(btn, decisionRow(item, f, decision), status));
    return btn;
  };
  const about = `${f.title}, ${item.asset.name}`;
  if (settled) {
    const on = longDay(settled.at);
    return el("li", { class: "k-find" }, [
      el("div", { class: "k-find__main" }, [
        pill("", settled.decision === "declined" ? "Keeping as it is" : "Not needed"),
        el("h3", { class: "k-find__t", text: f.title }),
        el("p", { class: "k-find__why", text: settled.decision === "declined" ? `You chose this on ${on}.` : `${brokerName(true)}, ${on}: ${settled.reason}` }),
        status,
      ]),
      choice("Look at this again", "reopened", about),
    ]);
  }
  return el("li", { class: "k-find" }, [
    el("div", { class: "k-find__main" }, [
      pill(GROUPS[f.group].pill, GROUPS[f.group].label),
      el("h3", { class: "k-find__t", text: f.title }),
      el("p", { class: "k-find__why", text: f.why }),
      status,
    ]),
    quoted || (asked
      ? el("a", { class: "btn", attrs: { href: "#/keep/requests" } }, [icon("check", { size: 16 }), el("span", { text: "Asked · see request" })])
      : el("a", {
        class: "btn",
        attrs: {
          href: `#/keep/request?asset=${encodeURIComponent(item.asset.id)}&cover=${encodeURIComponent(f.id)}`,
          "aria-label": `Ask my broker about ${f.title}, ${item.asset.name}`,
        },
      }, [el("span", { text: "Ask my broker" })])),
    asked || quoted || !decisions ? null : choice("Keep as it is", "declined", about),
  ]);
}

function assetCard(item, state) {
  const { asset, entity, findings, inPlace } = item;
  const sorted = [...findings].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  return el("article", { class: "k-rev", attrs: { "data-asset": asset.id } }, [
    el("div", { class: "k-rev__h" }, [
      cic(asset),
      el("div", { class: "k-rev__who" }, [
        el("h2", {}, [ilink(`#/keep/asset/${asset.id}`, asset.name)]),
        el("p", { class: "k-rev__sub", text: `${assetTypeLabel(asset)} · ${entity.name}` }),
      ]),
      item.met ? pill("pill-success", "Meets the standard") : null,
    ]),
    inPlace.length ? el("p", { class: "k-rev__ok", text: `In place: ${inPlace.join(", ")}` }) : null,
    sorted.length ? el("ul", { class: "k-rev__list" }, sorted.map((f) => findingRow(item, f, state))) : null,
  ]);
}

function section(title, sub, children) {
  return children.length ? el("section", { class: "k-sec" }, [
    el("h2", { text: title }), el("p", { class: "k-sub2", text: sub }), el("div", { class: "k-list" }, children),
  ]) : null;
}

// Shown where a page offers to ask for something and cannot tell whether it was asked.
export const ASKED_UNKNOWN = "What you have already asked your broker couldn't be loaded, so a button here may offer something you asked for. Reload the page to check.";
const FAILED = "Your records couldn't be loaded, so your cover can't be checked. Please reload the page.";

export async function renderKeepReview() {
  if (recordsFailed()) {
    return mount(page("review", [originBackRow(), el("h1", { class: "k-h1", text: "Coverage review" }), el("div", { class: "k-empty", text: FAILED })].filter(Boolean)));
  }
  const current = renderGuard();
  const epoch = authEpoch(), here = location.hash;
  const [settings, { ok, requests }, settled, { sets }] = await Promise.all([fetchRules(), loadRequests(), loadDecisions(), loadQuotes()]);
  if (!current()) return;
  const { items, totals } = reviewEntities(getEntities(), settings);
  const open = requests.filter((r) => isPending(r.status));
  // Redrawn from the database, so what the page shows is what was recorded.
  const decide = async (btn, row, status) => {
    const done = setButtonBusy(btn, "Saving…");
    const res = await saveDecisions([row], epoch);
    if (!current()) return;
    if (res.ok) {
      const at = window.scrollY;
      await renderKeepReview();
      if (location.hash === here) window.scrollTo(0, at);
      return;
    }
    done();
    status.textContent = res.error;
  };
  const state = { open, sets, decisions: settled.ok ? settled.decisions : null, decide };
  const card = (i) => assetCard(i, state);
  const checked = items.filter((i) => i.analyzed || i.findings.length);
  const unchecked = items.filter((i) => !checked.includes(i));

  const standard = el("div", {}, [
    el("div", { class: "k-itable-wrap k-stdtable" }, [el("table", { class: "k-itable" }, [
      el("thead", {}, [el("tr", {}, ["Asset", "Cover it should carry", "Limits"].map((t) => el("th", { attrs: { scope: "col" }, text: t })))]),
      el("tbody", {}, standardRows(settings).map((r) => el("tr", {}, [
        el("td", { text: assetMeta(r.type).label }), el("td", { text: r.carries }), el("td", { text: r.limits }),
      ]))),
    ])]),
    el("p", { class: "k-note", text: "We also check that each policy is in force, that it renews, that an umbrella has enough cover under it, and that a policy on something you own with your spouse names you both. We can't yet check how old an appraisal or boat survey is, or whether you need life insurance, because your records don't hold that." }),
  ]);

  mount(page("review", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Coverage review" }),
    el("p", { class: "k-sub", text: "Each asset, checked against the minimum cover it should carry, using the policies on file." }),
    ok ? null : el("p", { class: "k-note", attrs: { role: "status" }, text: ASKED_UNKNOWN }),
    items.length ? el("div", { class: "k-astats" }, [
      statTile("Missing cover", String(totals.missing), totals.missing ? "not in place" : "none"),
      statTile("Needs fixing", String(totals.fix), totals.fix ? "ended, ending or too low" : "none"),
      statTile("Worth considering", String(totals.consider), "optional"),
      statTile("Meets the standard", `${totals.met} of ${totals.assets}`, "assets"),
    ]) : el("div", { class: "k-empty", text: "Nothing to check yet. Add an asset and it will be reviewed here." }),
    section("Needs attention", "The most urgent first.", checked.filter((i) => !i.met).map(card)),
    section("Meets the standard", "Nothing missing. Anything listed is optional.", checked.filter((i) => i.met).map(card)),
    section("Not checked", `There is no standard for these. Ask ${brokerName()} what they need.`, unchecked.map(card)),
    el("section", { class: "k-sec" }, disclosure("How we check", standard)),
    el("div", { class: "k-disc" }, [
      el("span", { text: "This is educational guidance, " }), el("b", { text: "not a quote, price or bound policy" }),
      el("span", { text: `. ${brokerName(true)} confirms what's available and what it costs.` }),
    ]),
  ].filter(Boolean)));
}

function updateItem(item) {
  return el("article", { class: "k-upd" }, [
    el("p", { class: "k-upd__for", text: item.types.length ? item.types.map((t) => assetMeta(t).label).join(" · ") : "Everyone" }),
    el("h3", { text: item.title }),
    el("p", { text: item.body }),
    el("p", {}, [el("b", { text: "What you can do: " }), el("span", { text: item.action })]),
    el("p", { class: "k-upd__src" }, [el("span", { text: "Source: " }), ...item.sources.flatMap((s, i) => [
      i ? el("span", { text: " · " }) : null,
      el("a", { class: "k-ilink", attrs: { href: s.url, target: "_blank", rel: "noopener noreferrer" }, text: s.name }),
    ])]),
  ]);
}

export async function renderKeepUpdates() {
  const current = renderGuard();
  // A failed read is said, not shown as "no updates".
  const data = await getBriefings().catch((e) => { console.warn("updates failed to load —", e.message); return null; });
  if (!current()) return;
  const issues = issuesFor(data, getEntities().flatMap((e) => e.assets));

  mount(page("updates", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Insurance updates" }),
    el("p", { class: "k-sub", text: "What is changing in insurance, chosen for the assets you hold." }),
    data ? null : el("div", { class: "k-empty", text: "The updates couldn't be loaded. Please reload the page." }),
    data && !issues.length ? el("div", { class: "k-empty", text: "No updates yet." }) : null,
    ...issues.map((issue) => el("section", { class: "k-sec" }, [
      el("h2", { text: issue.title }),
      el("p", { class: "k-sub2", text: issueDate(issue.date) }),
      el("div", { class: "k-list" }, issue.mine.map(updateItem)),
      ...(issue.others.length
        ? disclosure(`${issue.others.length} more about other assets`, el("div", { class: "k-list k-upd__more" }, issue.others.map(updateItem)))
        : []),
    ])),
    el("div", { class: "k-disc", text: "General information from the sources named. It is not advice about your own policy." }),
  ].filter(Boolean), { read: true }));
}

// The home page's latest update. Hidden until its file arrives, so the page never
// waits for it, and last on the page, so nothing moves when it does.
export function latestUpdate() {
  const box = el("div", { class: "k-latest" });
  box.hidden = true;
  getBriefings().then((data) => {
    const [latest] = issuesFor(data, getEntities().flatMap((e) => e.assets));
    if (!latest) return;
    box.append(reportCard("book", "Insurance updates", el("a", { class: "k-report__count", attrs: { href: "#/keep/updates" }, text: "Read all →" }), [
      el("a", { class: "k-att", attrs: { href: "#/keep/updates" } }, [
        el("span", { class: "k-att__main" }, [
          el("span", { class: "k-att__t", text: latest.mine.length ? latest.mine[0].title : "What is changing in insurance" }),
          el("span", { class: "k-att__s", text: latest.title }),
        ]),
      ]),
    ]));
    box.hidden = false;
  }).catch((e) => console.warn("updates failed to load —", e.message));
  return box;
}
