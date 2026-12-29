// cards-page.js — id-cards.html: the ID cards saved on this device, opened with no
// connection. Not part of the app (no import map, no sign-in, no network). sw.js keeps
// this file, so add nothing here that it does not list.

import { readCards } from "./keep/card-store.js?saved";

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
// A date with no time is that day here, not midnight in London.
const day = (iso) => new Date(`${iso}T00:00`);
const said = (iso) => day(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const ENDING = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

let urls = [];
function card(c, today) {
  const url = URL.createObjectURL(new Blob([c.data], { type: c.type }));
  urls.push(url);
  const over = c.ends && day(c.ends) < today, early = c.starts && day(c.starts) > today;
  return el("li", {},
    el("h2", { textContent: c.asset }),
    el("p", { textContent: [c.name, c.line, c.carrier].filter(Boolean).join(" · ") }),
    c.ends ? el("p", { className: over ? "over" : "", textContent: over ? `This policy period ended ${said(c.ends)}. Ask your broker for the new card.` : `Policy period to ${said(c.ends)}` }) : "",
    c.state ? el("p", { className: "over", textContent: `Your broker's record: ${c.state}` }) : "",
    early ? el("p", { className: "over", textContent: `Cover starts ${said(c.starts)}` }) : "",
    c.type.startsWith("image/") ? el("img", { src: url, alt: `${c.name} for ${c.asset}` })
      : el("a", { className: "open", href: url, download: `${c.name.replace(/[\\/:*?"<>|]+/g, " ")}.${ENDING[c.type]}`, textContent: "Open the card" }));
}

// Drawn again when the page is come back to, and when a sign-out in another tab empties the
// store: a card must not stay on screen after that. The same cards are left alone.
let drawn = null;
async function draw() {
  // Unread is not empty: what is on screen stays.
  const read = await readCards().catch(() => null);
  document.getElementById("failed").hidden = Boolean(read || drawn);
  if (!read) return;
  const { cards } = read;
  const today = new Date(new Date().toDateString());
  const now = JSON.stringify([today, cards.map(({ data, ...c }) => c)]);
  if (now === drawn) return;
  drawn = now;
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  cards.sort((a, b) => a.asset.localeCompare(b.asset) || a.name.localeCompare(b.name) || (a.starts || "").localeCompare(b.starts || ""));
  document.getElementById("cards").replaceChildren(...cards.map((c) => card(c, today)));
  document.getElementById("none").hidden = cards.length > 0;
}
draw();
window.addEventListener("pageshow", draw);
document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
if ("BroadcastChannel" in window) new window.BroadcastChannel("keep-cards").onmessage = draw;
// At any other address the worker put this page there because the Keep did not answer.
const instead = !location.pathname.endsWith("/id-cards.html");
const offline = () => { document.getElementById("offline").hidden = navigator.onLine && !instead; };
offline();
window.addEventListener("online", offline);
window.addEventListener("offline", offline);
// Shown at the Keep's own address when that could not load, where only a reload leaves.
document.getElementById("keep").addEventListener("click", (e) => {
  if (!instead) return;
  e.preventDefault();
  location.reload();
});
