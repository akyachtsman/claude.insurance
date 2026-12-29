// keep/card-store.js — the ID cards kept on this device, in the browser's own database:
// the files, and whose they are. Shared by the Keep and by id-cards.html, which opens
// them with no connection and no sign-in, so it imports nothing.

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function using(mode, work) {
  const opening = indexedDB.open("keep-cards", 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore("cards", { keyPath: "id" });
    opening.result.createObjectStore("about");
  };
  const db = await done(opening);
  try {
    const tx = db.transaction(["cards", "about"], mode);
    const finished = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    const result = await work(tx.objectStore("cards"), tx.objectStore("about"));
    await finished;
    return result;
  } finally { db.close(); }
}

// { owner, cards }: owner is null while nothing is kept here.
export const readCards = () => using("readonly", async (cards, about) => {
  const [list, owner] = await Promise.all([done(cards.getAll()), done(about.get("owner"))]);
  return { owner: owner || null, cards: list };
});
export const setOwner = (owner) => using("readwrite", (cards, about) => done(about.put(owner, "owner")));
// Saved only while they are still that person's: a sign-out empties the store.
export const putCards = (owner, list) => using("readwrite", async (cards, about) => {
  if ((await done(about.get("owner"))) !== owner) return;
  list.forEach((card) => cards.put(card));
});
export const dropCards = (ids) => using("readwrite", async (cards) => { ids.forEach((id) => cards.delete(id)); });
export async function clearCards() {
  await using("readwrite", async (cards, about) => { cards.clear(); about.clear(); });
  // An id-cards.html open in another tab takes them off the screen.
  if ("BroadcastChannel" in window) { const tell = new window.BroadcastChannel("keep-cards"); tell.postMessage("cleared"); tell.close(); }
}
