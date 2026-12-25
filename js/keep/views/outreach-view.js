// keep/views/outreach-view.js — what the broker's outreach shows a client: the
// Coverage review (#/keep/review), the industry Updates (#/keep/updates), and
// the notice about both on the home page. The rules live in logic/standards.js
// and logic/briefings.js.
import { el, mount } from "../../dom.js";
import { icon } from "../../icons.js";
import { getBriefings } from "../../content.js";
import { fetchRules, getEntities, loadEnhancementRequests, recordsFailed } from "../../supabase.js";
import { assetMeta } from "../logic/asset-meta.js";
import { issueDate, issuesFor } from "../logic/briefings.js";
import { isPending } from "../logic/requests.js";
import { askedAbout, reviewEntities, standardRows } from "../logic/standards.js";
import { BROKER_NAME, assetTypeLabel, cic, ilink, originBackRow, page, renderGuard, statTile } from "./shell.js";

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
  const btn = el("button", { class: "k-btn k-btn--ghost k-btn--sm", attrs: { type: "button", "aria-expanded": "false" } }, [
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
// already open about it.
function findingRow(item, f, openRequests) {
  const asked = askedAbout(item, f.id, openRequests);
  return el("li", { class: "k-find" }, [
    el("div", { class: "k-find__main" }, [
      pill(GROUPS[f.group].pill, GROUPS[f.group].label),
      el("h3", { class: "k-find__t", text: f.title }),
      el("p", { class: "k-find__why", text: f.why }),
    ]),
    asked
      ? el("a", { class: "k-btn k-btn--ghost k-btn--sm", attrs: { href: "#/keep/requests" } }, [icon("check", { size: 16 }), el("span", { text: "Asked · see request" })])
      : el("a", {
        class: "k-btn k-btn--ghost k-btn--sm",
        attrs: {
          href: `#/keep/request?asset=${encodeURIComponent(item.asset.id)}&cover=${encodeURIComponent(f.id)}`,
          "aria-label": `Ask my broker about ${f.title}, ${item.asset.name}`,
        },
      }, [el("span", { text: "Ask my broker" })]),
  ]);
}

function assetCard(item, openRequests) {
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
    sorted.length ? el("ul", { class: "k-rev__list" }, sorted.map((f) => findingRow(item, f, openRequests))) : null,
  ]);
}

function section(title, sub, children) {
  return children.length ? el("section", { class: "k-sec" }, [
    el("h2", { text: title }), el("p", { class: "k-sub2", text: sub }), el("div", { class: "k-list" }, children),
  ]) : null;
}

const FAILED = "Your records couldn't be loaded, so your cover can't be checked. Please reload the page.";

export async function renderKeepReview() {
  if (recordsFailed()) {
    return mount(page("review", [originBackRow(), el("h1", { class: "k-h1", text: "Coverage review" }), el("div", { class: "k-empty", text: FAILED })].filter(Boolean), { mid: true }));
  }
  const current = renderGuard();
  const [settings, requests] = await Promise.all([fetchRules(), loadEnhancementRequests()]);
  if (!current()) return;
  const { items, totals } = reviewEntities(getEntities(), settings);
  const open = requests.filter((r) => isPending(r.status));
  const card = (i) => assetCard(i, open);
  const checked = items.filter((i) => i.analyzed || i.findings.length);
  const unchecked = items.filter((i) => !checked.includes(i));

  const standard = el("div", {}, [
    el("div", { class: "k-itable-wrap k-stdtable" }, [el("table", { class: "k-itable" }, [
      el("thead", {}, [el("tr", {}, ["Asset", "Cover it should carry", "Limits"].map((t) => el("th", { attrs: { scope: "col" }, text: t })))]),
      el("tbody", {}, standardRows(settings).map((r) => el("tr", {}, [
        el("td", { text: assetMeta(r.type).label }), el("td", { text: r.carries }), el("td", { text: r.limits }),
      ]))),
    ])]),
    el("p", { class: "k-note", text: "We also check that each policy is in force, that it renews, and that an umbrella has enough cover under it. We can't yet check how old an appraisal or boat survey is, or whether you need life insurance, because your records don't hold that." }),
  ]);

  mount(page("review", [
    originBackRow(),
    el("h1", { class: "k-h1", text: "Coverage review" }),
    el("p", { class: "k-sub", text: "Each asset, checked against the minimum cover it should carry, using the policies on file." }),
    items.length ? el("div", { class: "k-astats" }, [
      statTile("Missing cover", String(totals.missing), totals.missing ? "not in place" : "none"),
      statTile("Needs fixing", String(totals.fix), totals.fix ? "ended, ending or too low" : "none"),
      statTile("Worth considering", String(totals.consider), "optional"),
      statTile("Meets the standard", `${totals.met} of ${totals.assets}`, "assets"),
    ]) : el("div", { class: "k-empty", text: "Nothing to check yet. Add an asset and it will be reviewed here." }),
    section("Needs attention", "The most urgent first.", checked.filter((i) => !i.met).map(card)),
    section("Meets the standard", "Nothing missing. Anything listed is optional.", checked.filter((i) => i.met).map(card)),
    section("Not checked", `There is no standard for these. Ask ${BROKER_NAME} what they need.`, unchecked.map(card)),
    el("section", { class: "k-sec" }, disclosure("How we check", standard)),
    el("div", { class: "k-disc" }, [
      el("span", { text: "This is educational guidance, " }), el("b", { text: "not a quote, price or bound policy" }),
      el("span", { text: `. ${BROKER_NAME} confirms what's available and what it costs.` }),
    ]),
  ].filter(Boolean), { mid: true }));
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
  ].filter(Boolean), { narrow: true }));
}

// The home page's notice: how many things to review, then the latest update. The
// update row is added when its file arrives, so the page never waits for it.
export function outreachNotice(settings) {
  const row = (href, ic, cls, line, sub) => el("a", { class: `k-rb ${cls}`, attrs: { href } }, [
    el("span", { class: "k-rb__ic" }, [icon(ic, { size: 18 })]),
    el("div", { class: "k-rb__main" }, [el("div", { class: "k-rb__line", text: line }), el("div", { class: "k-rb__sub", text: sub })]),
    icon("arrow-right", { size: 18 }),
  ]);
  const { totals } = reviewEntities(getEntities(), settings);
  const n = totals.missing + totals.fix;
  const [cls, line, sub] = recordsFailed() ? ["k-rb--med", "Your cover couldn't be checked", "Your records didn't load. Please reload the page."]
    : n ? ["k-rb--med", `${n} thing${n === 1 ? "" : "s"} to review in your coverage`, "See what is missing or needs fixing"]
      : totals.met < totals.assets ? ["k-rb--low", "Nothing to fix in the assets we checked", "Some assets have no standard to check against"]
        : ["k-rb--low", "No gaps found in your coverage", "See your coverage review"];
  const box = el("section", { class: "k-outreach", attrs: { "aria-label": "Coverage review and updates" } }, [
    totals.assets || recordsFailed() ? row("#/keep/review", "clipboard", cls, line, sub) : null,
  ]);
  getBriefings().then((data) => {
    const [latest] = issuesFor(data, getEntities().flatMap((e) => e.assets));
    if (latest) box.appendChild(row("#/keep/updates", "book", "k-rb--low", latest.title, latest.mine.length ? latest.mine[0].title : "What is changing in insurance"));
  }).catch((e) => console.warn("updates failed to load —", e.message));
  return box;
}
