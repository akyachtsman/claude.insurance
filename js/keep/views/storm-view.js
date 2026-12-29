// keep/views/storm-view.js — National Weather Service warnings over the client's own
// properties: a notice on the home page, and what to do and what it would cost on the
// asset's page. The working out is logic/alerts.js.
import { el } from "../../dom.js";
import { icon } from "../../icons.js";
import { getEntities, viewing } from "../../supabase.js";
import { stormWatch } from "../../weather.js";
import { LOCKED, costLines, stepsFor, untilText } from "../logic/alerts.js";
import { assetMeta } from "../logic/asset-meta.js";
import { placeOf } from "../logic/place.js";
import { noticePanel } from "./shell.js";

const told = (hits) => hits.map((h) => `${h.event}, ${until(h)}`).join(". ");
const until = (hit) => (hit.ends ? `until ${untilText(hit.ends)}` : "no end time yet");
const official = (place, text) => el("a", {
  attrs: { href: place ? `https://forecast.weather.gov/MapClick.php?lat=${place.lat}&lon=${place.lng}` : "https://www.weather.gov/", target: "_blank", rel: "noopener noreferrer" }, text,
});
const failed = (place, some) => el("p", { class: "k-storm__off", attrs: { role: "status" } }, [
  el("span", { text: some ? "There may be other warnings: not everything could be checked just now. " : "Storm warnings couldn't be checked just now. " }), official(place, "See weather.gov"),
]);

// A box that fills in when the service answers. It leaves with its page, and takes no
// renderGuard: a second one in a page ends the first, and with it any form on the page.
function later(assets, draw) {
  const box = el("div", {});
  stormWatch(assets).then((watch) => { box.replaceChildren(...[].concat(draw(watch)).filter(Boolean)); });
  return box;
}

// Above everything else on Home while a warning covers one of the client's properties.
export function homeStorms() {
  const assets = getEntities().flatMap((e) => e.assets || []);
  const placed = assets.filter(placeOf);
  if (!placed.length) return homeAsk(assets);
  return later(placed, ({ ok, hits, unchecked }) => {
    const inside = placed.filter((a) => hits.has(a.id));
    if (!inside.length) return ok && !unchecked ? null : failed();
    const all = inside.flatMap((a) => hits.get(a.id)), events = [...new Set(all.map((h) => h.event))];
    return [noticePanel(all.some((h) => h.level === "warning") ? "out" : "gap",
      `${events.length === 1 ? events[0] : "Weather warnings"} for ${inside.length === 1 ? inside[0].name : `${inside.length} of your properties`}`,
      "From the National Weather Service. Open the property to see what to do and what your policies say.",
      inside.map((a) => el("a", { class: "k-att k-storm__row", attrs: { href: `#/keep/asset/${a.id}` } }, [
        el("span", { class: "k-att__ic" }, [icon(assetMeta(a.type).icon, { size: 20 })]),
        el("span", { class: "k-att__main" }, [
          el("span", { class: "k-att__t", text: a.name }),
          el("span", { class: "k-att__s", text: told(hits.get(a.id)) }),
        ]),
        el("span", { class: "k-exp k-exp--warn", text: "What to do" }),
      ]))), unchecked ? failed(null, true) : null];
  });
}

// With homes on file and an address on none of them there is nothing to watch.
function homeAsk(assets) {
  const home = assets.find((a) => a.type === "home");
  if (!home || viewing()) return null;
  return el("p", { class: "k-storm__off" }, [
    el("span", { text: "Get storm, flood and wildfire warnings: " }),
    el("a", { attrs: { href: `#/keep/asset/${home.id}` }, text: `add an address to ${home.name}` }),
  ]);
}

// On the asset's own page: each warning, what to do, and the client's side of the cost.
export function assetStorms(asset, entity) {
  const place = placeOf(asset);
  if (!place) return null;
  return later([asset], ({ ok, hits, unchecked }) => {
    const mine = hits.get(asset.id) || [];
    if (!mine.length) return ok && !unchecked ? null : failed(place);
    const kinds = [...new Set(mine.map((h) => h.kind))], lines = costLines(kinds, asset, entity);
    return [noticePanel(mine.some((h) => h.level === "warning") ? "out" : "gap",
      mine.map((h) => h.event).join(" and "), `National Weather Service: ${told(mine)}.`, [
        el("div", { class: "k-storm" }, [
          el("ul", {}, stepsFor(kinds).map((s) => el("li", { text: s }))),
          el("div", {}, [
            lines.length ? el("dl", {}, lines.map((l) => el("div", {}, [
              el("dt", { text: l.label }), el("dd", { class: l.ok ? "" : "is-missing", text: l.text }),
            ]))) : null,
            kinds.includes("hurricane") ? el("p", { text: LOCKED }) : null,
            el("p", {}, [official(place, "See the official forecast")]),
          ]),
        ]),
      ]), unchecked ? failed(place, true) : null];
  });
}
