// offline-cards.js — the way to the ID cards saved on this device when the Keep can't be
// reached. Part of the public site's files, not of the portal's: it is needed when the
// portal can't be downloaded. js/keep/views/saved-cards.js saves the cards.

import { el } from "./dom.js";
import { readCards } from "./keep/card-store.js";

export const supported = () => "serviceWorker" in navigator && "indexedDB" in window && "caches" in window;
const anySaved = async () => supported() && (await readCards().catch(() => ({ cards: [] }))).cards.length > 0;

// Where the Keep can't be reached: a way to the cards on this device, when there are any.
export function savedCardsLink() {
  const link = el("p", { attrs: { hidden: "" } }, [el("a", { attrs: { href: "id-cards.html" }, text: "Open the ID cards on this device" })]);
  anySaved().then((any) => { link.hidden = !any; });
  return link;
}
// An app reopened from memory with no connection never loads a page, so the worker can't
// step in: the next page of the Keep they ask for is the cards. True when it is.
export async function cardsInstead() {
  if (navigator.onLine || !(await anySaved())) return false;
  location.assign("id-cards.html");
  return true;
}
