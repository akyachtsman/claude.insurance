// cards-page.js — id-cards.html: the ID cards saved on this device, opened with no
// connection. Not part of the app (no import map, no sign-in, no network). sw.js keeps
// this file, so add nothing here that it does not list.

import { readCards } from "./keep/card-store.js";

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
// A date with no time is that day here, not midnight in London.
const day = (iso) => new Date(`${iso}T00:00`);
const said = (iso) => day(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const today = new Date(new Date().toDateString());
const ENDING = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function card(c) {
  const url = URL.createObjectURL(new Blob([c.data], { type: c.type }));
  const over = c.ends && day(c.ends) < today;
  return el("li", {},
    el("h2", { textContent: c.asset }),
    el("p", { textContent: [c.name, c.line, c.carrier].filter(Boolean).join(" · ") }),
    c.ends ? el("p", { className: over ? "over" : "", textContent: over ? `This policy period ended ${said(c.ends)}. Ask your broker for the new card.` : `Policy period to ${said(c.ends)}` }) : "",
    c.type.startsWith("image/") ? el("img", { src: url, alt: `${c.name} for ${c.asset}` })
      : el("a", { className: "open", href: url, download: `${c.name.replace(/[\\/:*?"<>|]+/g, " ")}.${ENDING[c.type]}`, textContent: "Open the card" }));
}

const { cards } = await readCards().catch(() => ({ cards: [] }));
cards.sort((a, b) => a.asset.localeCompare(b.asset) || a.name.localeCompare(b.name));
document.getElementById("cards").append(...cards.map(card));
document.getElementById("none").hidden = cards.length > 0;
const offline = () => { document.getElementById("offline").hidden = navigator.onLine; };
offline();
window.addEventListener("online", offline);
window.addEventListener("offline", offline);
// Shown at the Keep's own address when that could not load, where only a reload leaves.
document.getElementById("keep").addEventListener("click", (e) => {
  if (location.pathname.endsWith("/id-cards.html")) return;
  e.preventDefault();
  location.reload();
});
