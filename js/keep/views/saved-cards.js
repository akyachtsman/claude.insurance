// keep/views/saved-cards.js — "ID cards on this device": a switch on the Documents page
// that keeps every ID card here, so id-cards.html (through sw.js) opens them with no
// connection. Checked each time the Keep loads: a replaced card replaces the copy.
// Signing out, or someone else signing in, deletes them.

import { el } from "../../dom.js";
import { DOC_BUCKET, authEpoch, documentsState, downloadStored, getEntities, getUser, onAuthChange, recordsFailed, viewing } from "../../supabase.js";
import { readCards, setOwner, putCards, dropCards, clearCards } from "../card-store.js";
import { cardsOf, cardChanges } from "../logic/saved-cards.js";
import { isApple, installed } from "./install.js";

const supported = () => "serviceWorker" in navigator && "indexedDB" in window && "caches" in window;

// One change at a time, so a check and the switch cannot interleave.
let queue = Promise.resolve();
const inTurn = (work) => (queue = queue.then(work, work));

async function forget() {
  await clearCards();
  const worker = await navigator.serviceWorker.getRegistration("./");
  // The nearest one can be another site's on the same host.
  if (worker && worker.scope === new URL("./", location.href).href) await worker.unregister();
  await caches.delete("keep-cards");
}
const quietly = (work) => work().catch((e) => console.warn("saved ID cards —", e && e.message));
onAuthChange((login) => { checkedFor = null; if (!login && supported()) inTurn(() => quietly(async () => { if ((await readCards()).owner) await forget(); })); });

// Brings the copies in line with the records on screen. Resolves to how many could not be fetched.
async function bringUpToDate(owner) {
  const epoch = authEpoch();
  const { fetch: missing, relabel, drop } = cardChanges(cardsOf(getEntities()), (await readCards()).cards);
  const files = await Promise.all(missing.map(async (card) => ({ ...card, data: await downloadStored(card.path, DOC_BUCKET) })));
  if (authEpoch() !== epoch) return 0;
  await putCards(owner, [...relabel, ...files.filter((c) => c.data)]);
  await dropCards(drop);
  return files.filter((c) => !c.data).length;
}

// Called by the router once the records are in. Deletes the last person's cards; for this
// one, does nothing until they turn it on, or over records not theirs or not loaded.
const CHECK_EVERY = 10 * 60 * 1000;
let checkedFor = null, checkedAt = 0;
export function checkSavedCards() {
  const me = getUser()?.id;
  if (!supported() || !me || (checkedFor === me && Date.now() - checkedAt < CHECK_EVERY)) return;
  checkedFor = me; checkedAt = Date.now();
  inTurn(() => quietly(async () => {
    const { owner } = await readCards();
    if (!owner) return;
    if (owner !== me) return forget();
    if (getUser()?.id !== me || viewing() || recordsFailed() || documentsState() !== "ok") return;
    await bringUpToDate(me);
    await startWorker();
  }));
}

async function startWorker() {
  await navigator.serviceWorker.register("sw.js");
  (await navigator.serviceWorker.ready).active.postMessage("refresh");
}

const turnOn = () => inTurn(async () => {
  const me = getUser()?.id, epoch = authEpoch();
  try {
    await startWorker();
    await setOwner(me);
    const failed = await bringUpToDate(me);
    if (authEpoch() !== epoch) return { ok: false };
    if (navigator.storage?.persist) await navigator.storage.persist();   // asks the browser not to clear them for space
    return { ok: true, failed };
  } catch (e) {
    console.warn("saving ID cards failed —", e && e.message);
    await quietly(forget);
    return { ok: false };
  }
});

// The row on the Documents page, or null when there is no ID card to keep.
export function savedCardsRow() {
  if (viewing() || !supported() || documentsState() !== "ok" || !cardsOf(getEntities()).length) return null;
  const label = el("span", { class: "k-switch__label" });
  const btn = el("button", { class: "k-switch", attrs: { type: "button", role: "switch", "aria-checked": "false", "aria-label": "Keep ID cards on this device" } }, [el("span", { class: "k-switch__track" }), label]);
  const says = el("div", { class: "k-setrow__s", attrs: { role: "status" } });
  const row = el("div", { class: "k-setrow k-savedcards", attrs: { hidden: "" } }, [el("div", {}, [el("div", { class: "k-setrow__t", text: "ID cards on this device" }), says]), btn]);
  const show = async (note) => {
    const { owner, cards } = await readCards();
    const on = owner === getUser()?.id;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-checked", String(on));
    label.textContent = on ? "On" : "Off";
    const text = note || (on ? `${cards.length} saved. ${cards.length === 1 ? "It opens" : "They open"} with no connection, for anyone who can unlock this device, until you sign out. `
      : isApple() && !installed() ? "Open them with no connection. Add the Keep to your Home Screen first and turn this on there: Safari can delete saved files after a week without a visit."
        : "Open them with no connection, at the roadside or abroad.");
    says.replaceChildren(document.createTextNode(text), ...(on ? [el("a", { attrs: { href: "id-cards.html" }, text: "Open them" })] : []));
    row.hidden = false;
  };
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const was = btn.getAttribute("aria-checked") === "true";
    says.textContent = was ? "Removing…" : "Saving…";
    const { ok, failed } = was ? await inTurn(() => forget().then(() => ({ ok: true }), () => ({ ok: false }))) : await turnOn();
    btn.disabled = false;
    await show(!ok ? (was ? "They could not be removed. Please try again." : "This browser could not save them. Check your connection and try again.")
      : failed ? `${failed} could not be saved. Turn this off and on to try again. ` : "");
    btn.focus();
  });
  // After a check that may be running, so the count is what is really here.
  inTurn(() => quietly(() => show()));
  return row;
}
