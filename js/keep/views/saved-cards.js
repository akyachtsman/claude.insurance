// keep/views/saved-cards.js — "ID cards on this device": a switch on the Documents page
// that keeps every ID card here, so id-cards.html (through sw.js) opens them with no
// connection. Checked each time the Keep loads: a replaced card replaces the copy.
// Signing out, or someone else signing in, deletes them.

import { el } from "../../dom.js";
import { LIMIT, noAnswer, timeLimit } from "../../wait.js";
import { DOC_BUCKET, authEpoch, documentsState, downloadStored, getEntities, getUser, onAuthChange, recordsFailed, viewing } from "../../supabase.js";
import { readCards, setOwner, putCards, dropCards, clearCards } from "../card-store.js";
import { cardsOf, cardChanges } from "../logic/saved-cards.js";
import { isApple, installed } from "./install.js";
import { refocus } from "./shell.js";
import { supported } from "../../offline-cards.js";

// One change at a time, so a check and the switch cannot interleave.
let queue = Promise.resolve();
const inTurn = (work) => (queue = queue.then(work, work));
// Nothing holds the queue for ever: a download or a worker can hang on a weak connection.
const within = (seconds, work) => Promise.race([work, new Promise((_, no) => { setTimeout(() => no(new Error("took too long")), seconds * 1000); })]);

async function forget() {
  await clearCards();
  const worker = await navigator.serviceWorker.getRegistration("./");
  // The nearest one can be another site's on the same host.
  if (worker && worker.scope === new URL("./", location.href).href) await worker.unregister();
  await caches.delete("keep-cards");
}
const quietly = (work) => work().catch((e) => console.warn("saved ID cards —", e && e.message));
// The files go at once, ahead of the queue: the tab may be closed next. The rest takes its turn.
onAuthChange((login) => {
  checkedFor = null;
  if (login || !supported()) return;
  quietly(clearCards);
  inTurn(() => quietly(forget));
});

// An unread list is not an empty one, and someone else's records hold none of these.
const known = () => !viewing() && !recordsFailed() && documentsState() === "ok";
const changesTo = (cards) => (!known() ? { fetch: [], drop: [] } : cardChanges(cardsOf(getEntities()), cards));

// Brings the copies in line with the records on screen. A card the broker took away goes first,
// whether or not the new one can be fetched; the row says how many are missing. Resolves to
// true once it has looked.
async function bringUpToDate(owner) {
  if (!known()) return false;
  const epoch = authEpoch();
  const { fetch: missing, relabel, drop } = cardChanges(cardsOf(getEntities()), (await readCards()).cards);
  if (authEpoch() !== epoch) return false;
  await dropCards(drop);
  await putCards(owner, relabel);
  await Promise.all(missing.map((card) => quietly(async () => {
    const data = await within(60, downloadStored(card.path, DOC_BUCKET));
    if (data && authEpoch() === epoch) await putCards(owner, [{ ...card, data }]);
  })));
  return true;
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
    if (getUser()?.id !== me || !(await bringUpToDate(me))) { checkedFor = null; return; }   // the next page looks again
    await startWorker();
  }));
}

async function startWorker() {
  const reg = await navigator.serviceWorker.register("sw.js");
  // Not `serviceWorker.ready`: that never settles when a file fails and the install is dropped.
  const worker = reg.installing || reg.waiting || reg.active;
  await within(30, new Promise((resolve, reject) => {
    const look = () => {
      if (worker.state === "activated") resolve();
      else if (worker.state === "redundant") reg.active ? resolve() : reject(new Error("the worker did not install"));
    };
    worker.addEventListener("statechange", look);
    look();
  }));
  reg.active?.postMessage("refresh");
}

const turnOn = () => inTurn(async () => {
  const me = getUser()?.id, epoch = authEpoch();
  try {
    await startWorker();
    if (authEpoch() !== epoch) return { ok: false };   // signed out meanwhile: keep nothing
    await setOwner(me);
    await bringUpToDate(me);
    // Asks the browser not to clear them for space. Not awaited: Firefox asks the person.
    navigator.storage?.persist?.().catch(() => {});
    return { ok: authEpoch() === epoch };
  } catch (e) {
    console.warn("saving ID cards failed —", e && e.message);
    await quietly(forget);
    return { ok: false };
  }
});

// The files go at once here too, not after a check that waits on a download.
const turnOff = () => clearCards().then(() => { inTurn(() => quietly(forget)); return { ok: true }; }, () => ({ ok: false }));

// The row on the Documents page: hidden when there is no ID card to keep and none kept.
export function savedCardsRow() {
  if (viewing() || !supported()) return null;
  const label = el("span", { class: "k-switch__label" });
  const btn = el("button", { class: "k-switch", attrs: { type: "button", role: "switch", "aria-checked": "false", "aria-label": "Keep ID cards on this device" } }, [el("span", { class: "k-switch__track" }), label]);
  const says = el("div", { class: "k-setrow__s", attrs: { role: "status" } });
  const row = el("div", { class: "k-setrow k-savedcards", attrs: { hidden: "" } }, [el("div", {}, [el("div", { class: "k-setrow__t", text: "ID cards on this device" }), says]), btn]);
  const move = (on) => {
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-checked", String(on));
    label.textContent = on ? "On" : "Off";
  };
  const show = async (note) => {
    const { owner, cards } = await readCards();
    const on = owner === getUser()?.id;
    const { fetch, drop } = changesTo(cards), missing = on ? fetch.length : 0;
    row.hidden = !on && !fetch.length;
    if (row.hidden) return false;
    move(on);
    const text = note || (on && missing && !cards.length ? "None saved yet. Check your connection, then reload this page. "
      : on && !cards.length ? "On. An ID card your broker adds is saved here. "
      : on ? `${cards.length} saved. ${cards.length === 1 ? "It opens" : "They open"} with no connection, for anyone who can unlock this device, until you sign out. ${missing ? `${missing} more not saved yet: check your connection, then reload this page. ` : ""}`
      : `Open them with no connection. Anyone who can unlock this device can too, until you sign out.${isApple() && !installed() ? " Add the Keep to your Home Screen first and turn this on there: Safari can delete saved files after a week without a visit." : ""}`);
    says.replaceChildren(document.createTextNode(text), ...(on && cards.length ? [el("a", { attrs: { href: "id-cards.html" }, text: "Open them" })] : []));
    return on && fetch.length + drop.length > 0;
  };
  let newest = 0; // with no answer in time it can be pressed again, and the last press counts
  btn.addEventListener("click", async () => {
    const press = ++newest, was = btn.getAttribute("aria-checked") === "true";
    move(!was); // at once: what is really kept is shown again below
    btn.disabled = true;
    says.textContent = was ? "Removing…" : "Saving…";
    const stop = timeLimit(() => { btn.disabled = false; says.textContent = noAnswer("Loading…"); refocus(btn); }, LIMIT.file);
    const { ok } = was ? await turnOff() : await turnOn();
    stop();
    if (press !== newest) return;
    btn.disabled = false;
    await show(ok ? "" : was ? "They could not be removed. Please try again." : "This browser could not save them. Check your connection and try again.");
    refocus(btn);
  });
  // Now, so it can be turned off at any time; and after a check that may be running, for the
  // count that is really here.
  quietly(() => show());
  inTurn(() => quietly(async () => { if (await show()) { await bringUpToDate(getUser().id); await show(); } }));
  return row;
}
