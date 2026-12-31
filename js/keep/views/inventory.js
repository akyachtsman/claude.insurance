// keep/views/inventory.js — the home inventory (#/keep/inventory/:id): what a client keeps
// in a home, by room, with photos, receipts and what it would cost to replace, held against
// the policy's contents limit. `/print` is the same list for a claim. Theirs alone: their
// broker and the people they share records with never see it.
import { el, mount } from "../../dom.js";
import { LIMIT, SLOW } from "../../wait.js";
import { alsoSays } from "../../live.js";
import { icon } from "../../icons.js";
import { getCoverageParameters } from "../../content.js";
import { replaceRoute } from "../../main.js";
import {
  addInventoryFile, authEpoch, deleteInventoryItem, findAsset, getAllAssets, getHolder, getUser, inventoryLinks,
  loadInventory, recordsFailed, removeInventoryFile, saveInventoryItem,
} from "../../supabase.js";
import { entityPolicies } from "../logic/analysis.js";
import { isDemoAddress } from "../logic/auth-link.js";
import { exactUsd, wholeUsd } from "../logic/format.js";
import {
  CAPPED_SOURCE, KINDS, LIMITS, ROOMS, askSubject, askWords, byRoom, contentsCover, filesKept, findItems, inventoryCsv, inventoryNotices, inventoryTotals, itemRow, itemTotal, kindLabel, sameRoom, things, withStored,
} from "../logic/inventory.js";
import { dialogField, formDialog } from "./dialogs.js";
import { readyToSend } from "./photo.js";
import { brokerName, backLink, dateFromDays, ilink, noticePanel, page, renderGuard, saveFile, setButtonBusy, statTile, stillSo, tellIfLeft, whileBusy } from "./shell.js";

// How long the addresses of files are used for. They last an hour.
const LINKS_FOR = 45 * 60_000;
const isHome = (asset) => asset.type === "home";

export async function renderKeepInventory(id, act) {
  // Records that couldn't be read are not a client without a home.
  if (recordsFailed()) return mount(page("assets", [
    backLink("#/keep/assets", "assets"), el("h1", { class: "k-h1", text: "Home inventory" }),
    el("div", { class: "k-empty", text: "Your records couldn't be loaded. Reload the page to try again." }),
  ]));
  const found = id ? findAsset(id) : null;
  if (!found || !isHome(found.asset)) return pickHome(id);
  const current = renderGuard();
  const [list, defs] = await Promise.all([loadInventory(id), getCoverageParameters().catch(() => null)]);
  if (!current()) return;
  if (!list.items) return mount(page("assets", [
    backLink(`#/keep/asset/${id}`, found.asset.name), el("h1", { class: "k-h1", text: "Home inventory" }),
    el("div", { class: "k-empty", text: list.off ? "The home inventory isn't available yet." : "Your list couldn't be loaded. Reload the page to try again." }),
  ]));
  const cover = defs && contentsCover(found.asset, defs.home, entityPolicies(found.entity));
  return act === "print" ? printPage(found.asset, list.items) : listPage(found.asset, list.items, cover, current);
}

// Without a home named: straight to the only one, or a choice. A link to one that is gone
// always asks, rather than show another home as if it were that one.
function pickHome(gone) {
  const homes = getAllAssets().filter((r) => isHome(r.asset));
  if (homes.length === 1 && !gone) {
    // In place, so Back does not land on the bare address and come straight here again.
    replaceRoute(`#/keep/inventory/${homes[0].asset.id}`);
    return renderKeepInventory(homes[0].asset.id);
  }
  mount(page("assets", [
    backLink("#/keep/assets", "assets"), el("h1", { class: "k-h1", text: "Home inventory" }),
    el("p", { class: "k-sub", text: homes.length ? `${gone ? "That isn't a home on file. " : ""}Which home?` : "A list of what you own, kept for a claim. Add your home first, then list what is in it." }),
    homes.length ? el("ul", { class: "k-inv__homes" }, homes.map(({ asset, entity }) => el("li", {}, [
      ilink(`#/keep/inventory/${asset.id}`, asset.name), entity ? el("span", { text: entity.name }) : null,
    ]))) : el("p", {}, [el("a", { class: "btn btn-primary", attrs: { href: "#/keep/add-asset" }, text: "Add a home" })]),
  ]));
}

// ── The list ────────────────────────────────────────────────────────────────
function listPage(asset, items, cover, current) {
  const head = el("div"), body = el("div"), count = el("p", { class: "visually-hidden", attrs: { role: "status" } });
  const search = el("input", { class: "input", attrs: { type: "search", id: "inv-find", autocomplete: "off" } });
  const finder = el("div", { class: "field k-inv__find" }, [el("label", { class: "label", attrs: { for: "inv-find" }, text: "Find something" }), search]);
  const print = el("a", { class: "btn btn-secondary", attrs: { href: `#/keep/inventory/${asset.id}/print` } }, [window.House.icon("download"), el("span", { text: "Print or download" })]);
  const add = el("button", { class: "btn btn-primary", attrs: { type: "button" } }, [window.House.icon("plus"), el("span", { text: "Add something" })]);
  let links = new Map(), signed = 0, lastRoom = "";

  function draw() {
    const shown = findItems(items, search.value);
    head.replaceChildren(...[items.length ? figures(items, cover) : null, ...(cover ? notices(asset, items, cover) : [])].filter(Boolean));
    finder.hidden = print.hidden = !items.length;
    count.textContent = search.value.trim() ? `${things(shown.length)} found` : "";
    // A redraw keeps a keyboard where it was, or on Add once that thing is gone.
    const from = body.contains(document.activeElement) ? document.activeElement : body.querySelector('[aria-busy="true"]');
    const at = from ? from.dataset.at || "" : null;
    body.replaceChildren(...(!items.length ? [empty()] : !shown.length ? [el("div", { class: "k-empty", text: "Nothing on your list matches that." })] : byRoom(shown).map(roomEl)));
    if (at != null) ([...body.querySelectorAll("[data-at]")].find((b) => b.dataset.at === at) || add).focus({ preventScroll: true });
  }
  async function reload() {
    const next = await loadInventory(asset.id);
    if (!current()) return;
    if (!next.items) return window.House.toast("Your list couldn't be read again. Reload the page.", { error: true });
    items = next.items;
    await sign();
  }
  async function sign() {
    draw();
    signed = Date.now(); // first, so a page of pictures that ran out asks once
    const asked = items, got = await inventoryLinks(items.flatMap((i) => i.files));
    if (!current() || items !== asked) return; // the list was read again since: its own answer is on the way
    links = got || links;
    items = withStored(items, got);
    draw();
  }

  async function edit(item, opener) {
    const ids = items.map((i) => i.id);
    for (let opening = item, batch = false; ; opening = null, batch = true) {
      const done = await itemDialog({ asset, item: opening, rooms: byRoom(items).map((r) => r.room), ids, room: lastRoom, batch, opener, here: current });
      if (!current()) return;
      if (done.id) ids.push(done.id);
      if (done.id && !opening) search.value = ""; // what was just added is never hidden by a search
      if (done.wrote) { lastRoom = done.room; await whileBusy(opener, "Updating…", reload); if (!current()) return; }
      if (!done.again) return;
    }
  }
  async function remove(item, opener) {
    const yes = await window.House.confirm({ title: `Delete ${item.name}?`, body: `${item.files.length ? "Its photos and receipts go with it. " : ""}This cannot be undone.`, confirm: "Delete permanently", kind: "delete", opener });
    if (!yes) return;
    // Busy until the list is read again without it.
    await whileBusy(opener, "Deleting…", async () => {
      const res = await deleteInventoryItem(item);
      if (!res.ok) await window.House.notice({ title: `${item.name} is still on your list`, body: `${res.emptied ? "Its photos and receipts are gone, but the rest was not deleted. " : "It was not deleted. "}Check your connection and try again.` });
      if (current()) await reload();
    });
  }

  const empty = () => el("div", { class: "k-empty" }, [
    el("p", { text: "Nothing listed yet. Start with one room: a photo of each thing, and what a new one would cost." }),
  ]);
  const roomEl = ({ room, items: list, total, count: n }) => el("section", { class: "k-inv__room" }, [
    el("h2", {}, [el("span", { text: room }), el("span", { class: "k-inv__sum", text: `${things(n)}${total ? ` · ${wholeUsd(total)}` : ""}` })]),
    el("ul", { class: "k-inv__list" }, list.map(rowEl)),
  ]);
  const button = (name, label, at, fn) => {
    const b = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": label, title: label, "data-at": at } }, [window.House.icon(name)]);
    b.addEventListener("click", () => fn(b));
    return b;
  };
  function rowEl(item) {
    const [photo] = filesKept(item, "photo"), url = photo && links.get(photo.path);
    const thumb = el(item.files.length ? "button" : "span", { class: "k-inv__thumb", attrs: item.files.length ? { type: "button", "aria-label": `Photos and receipts of ${item.name}`, title: "Photos and receipts", "data-at": `files ${item.id}` } : { "aria-hidden": "true" } },
      [url ? el("img", { attrs: { src: url, alt: "", loading: "lazy", width: "44", height: "44" }, on: { error: () => { if (Date.now() - signed > LINKS_FOR) sign(); } } }) : window.House.icon(item.files.length ? "paperclip" : "camera")]);
    if (item.files.length) thumb.addEventListener("click", () => showFiles(item, thumb, current));
    const total = itemTotal(item);
    return el("li", { class: "k-inv__row" }, [
      thumb,
      el("div", { class: "k-inv__what" }, [
        el("b", { text: item.quantity > 1 ? `${item.name} × ${item.quantity}` : item.name }),
        el("span", { text: [kindLabel(item.kind), item.year ? `Bought ${item.year}` : "", item.notes].filter(Boolean).join(" · ") }),
        item.apart ? el("span", { text: "Insured on its own" }) : null,
      ]),
      el("span", { class: `k-inv__v${total == null ? " is-none" : ""}`, text: total == null ? "No value yet" : wholeUsd(total) }),
      el("div", { class: "k-inv__acts" }, [button("pencil", `Edit ${item.name}`, `edit ${item.id}`, (b) => edit(item, b)), button("trash", `Delete ${item.name}`, `delete ${item.id}`, (b) => remove(item, b))]),
    ]);
  }

  add.addEventListener("click", () => edit(null, add));
  search.addEventListener("input", draw);
  mount(page("assets", [
    backLink(`#/keep/asset/${asset.id}`, asset.name),
    el("div", { class: "k-reqhead" }, [
      el("div", {}, [
        el("h1", { class: "k-h1", text: "Home inventory" }),
        el("p", { class: "k-sub", text: `What is in ${asset.name}, ready if you ever need to claim for it.` }),
      ]),
      el("div", { class: "k-inv__top" }, [print, add]),
    ]),
    head, finder, count, body,
    el("p", { class: "k-setnote" }, [icon("lock", { size: 14 }), el("span", { text: ` Only you can see this list. ${brokerName(true)} and anyone you share your records with can't, until you send it to them.` })]),
    isDemoAddress(getUser().email) ? el("p", { class: "k-setnote", text: "This is the demo login, which anyone can open. Use made-up things and photos." }) : null,
  ]));
  sign();
}

const COVER_TEXT = { denied: "Not covered", ended: "Policy ended", none: "Not on file" };
function figures(items, cover) {
  const t = inventoryTotals(items), c = cover && cover.contents;
  const limit = !c ? "Not available" : COVER_TEXT[c.status] || (c.amount != null ? wholeUsd(c.amount) : c.text);
  const why = !c ? "reload to try again" : c.status === "pending" ? "not started yet" : c.status === "unclear" ? "to confirm with your broker" : c.unconfirmed ? `${c.unconfirmed === "some" ? "partly " : ""}from the last term, not confirmed yet` : c.policy ? c.policy.line : "ask your broker";
  return el("div", { class: "k-astats" }, [
    statTile("Listed", things(t.count), t.unvalued ? `${t.unvalued} with no value yet` : "each has a value"),
    statTile("Cost to replace", wholeUsd(t.contents), "at today's prices"),
    statTile("Contents limit", limit, why),
    statTile("Insured on its own", t.apart ? wholeUsd(t.apart) : t.apartCount ? "No value yet" : "None", t.apartCount ? things(t.apartCount) : "listed by name on a policy"),
  ]);
}

// Several amounts in one limit, one for each kind, are shown as the policy has them.
const specialLimit = ({ amount, status, text, unconfirmed }) => (amount != null ? `Yours is ${wholeUsd(amount)}.`
  : status === "carried" && text ? `Yours reads “${text}”.` : "Yours isn't on file.") + fromLast(unconfirmed);
const fromLast = (which) => (which ? ` ${which === "some" ? "Part of that" : "That"} is the last term's figure: your broker has not confirmed this term's yet.` : "");

// Only what needs doing: a list that fits its policy says so in the figures above.
function notices(asset, items, cover) {
  const ask = (about, label) => el("a", { class: "btn", attrs: { href: `#/keep/request?${new URLSearchParams({ asset: asset.id, subject: askSubject(about, asset), message: askWords(about, asset) })}` }, text: label });
  const found = inventoryNotices(items, cover), over = found.find((n) => n.id === "over"), capped = found.filter((n) => n.id === "capped");
  return [
    over ? noticePanel("gap", `Your list is ${wholeUsd(over.by)} over your contents limit`,
      `After a total loss the policy pays at most ${wholeUsd(over.limit)} for belongings.${fromLast(cover.contents.unconfirmed)} Yours would cost ${wholeUsd(over.total)} to replace.`,
      [el("p", { class: "k-notice__act" }, [ask([over], "Ask about a higher limit")])]) : null,
    capped.length ? noticePanel("gap", capped.some((n) => n.limit != null) ? "Some things are worth more than your policy pays for them" : "Check how much your policy pays for these",
      `Home policies hold some kinds of things to a special limit, inside the contents limit. ${specialLimit(cover.special)} Listing one by name on the policy insures it for its own value.`, [
      el("ul", { class: "k-inv__capped" }, capped.map((n) => el("li", {}, [el("span", { text: kindLabel(n.kind) }), el("b", { text: wholeUsd(n.total) })]))),
      el("p", { class: "k-notice__act k-inv__src" }, [
        ask(capped, "Ask about insuring them by name"),
        el("a", { attrs: { href: CAPPED_SOURCE.url, target: "_blank", rel: "noopener" }, text: `Source: ${CAPPED_SOURCE.name}` }),
      ]),
    ]) : null,
  ].filter(Boolean);
}

// ── Adding and changing one thing ───────────────────────────────────────────
// → { wrote, id, again, room }: whether anything was, or may have been, saved, its id, whether to open for another, and the room.
async function itemDialog({ asset, item, rooms, ids, room, batch, opener, here }) {
  const epoch = authEpoch(), was = item || { name: "", room: room || rooms[0] || ROOMS[0], kind: "furniture", quantity: 1, valueEach: null, year: null, notes: "", apart: false, files: [] };
  const text = (value, attrs) => el("input", { attrs: { type: "text", autocomplete: "off", value: value == null ? "" : String(value), ...attrs } });
  const name = text(was.name, { maxlength: String(LIMITS.name) });
  const OTHER = "\u0000other";
  const known = [...new Set([...ROOMS, ...rooms, was.room])];
  const where = el("select", {}, [...known.map((r) => el("option", { attrs: { value: r }, text: r })), el("option", { attrs: { value: OTHER }, text: "Another room…" })]);
  where.value = was.room;
  const ownRoom = text("", { maxlength: String(LIMITS.room) });
  const ownRoomField = dialogField("Name the room", ownRoom, { required: true });
  const kind = el("select", {}, KINDS.map((k) => el("option", { attrs: { value: k.key }, text: k.label })));
  kind.value = was.kind;
  const quantity = text(was.quantity, { inputmode: "numeric", maxlength: "5" });
  const value = text(was.valueEach, { inputmode: "decimal" });
  const year = text(was.year, { inputmode: "numeric", maxlength: "4" });
  const notes = el("textarea", { attrs: { rows: "2", maxlength: String(LIMITS.notes) } });
  notes.value = was.notes;
  const check = (label, on) => { const box = el("input", { attrs: { type: "checkbox" } }); box.checked = on; return { box, node: el("label", { class: "k-check" }, [box, el("span", { text: label })]) }; };
  const apart = check("Listed by name on a policy, with its own amount", was.apart), more = check("Add another after this", batch);
  const sync = () => { ownRoomField.hidden = where.value !== OTHER; };
  where.addEventListener("change", () => { sync(); if (where.value === OTHER) ownRoom.focus(); });
  sync();
  const files = filePicker(was.files);

  let id = item ? item.id : null, seen = item ? item.updatedAt : null, lost = [], wrote = false, savedRoom = was.room;
  const fields = { name, room: ownRoom, quantity, value, year };
  async function send(row, unseen) {
    const res = await saveInventoryItem({ id, assetId: asset.id, row, epoch, lost, ids, seen });
    if (res.unsure) { lost.push(row); wrote = true; }
    if (!res.ok) return res.error;
    // Kept, so pressing Save again after a photo fails changes this one, not adds a second.
    ({ id, seen } = res);
    wrote = true;
    savedRoom = row.room;
    return files.save(id, epoch, unseen);
  }
  const saved = await formDialog({
    title: item ? "Edit" : "Add something", submit: "Save", opener, seconds: () => (files.sending() ? SLOW : LIMIT),
    body: [
      dialogField("What it is", name, { required: true }),
      el("div", { class: "k-inv__pair" }, [dialogField("Room", where), dialogField("Kind", kind)]), ownRoomField,
      el("div", { class: "k-inv__pair" }, [dialogField("Cost of a new one ($)", value), dialogField("How many", quantity)]),
      files.node,
      el("div", { class: "k-inv__pair" }, [dialogField("Year bought", year)]),
      dialogField("Make, model, serial number", notes),
      apart.node, item ? null : more.node,
    ].filter(Boolean),
    save: async () => {
      const v = itemRow({ name: name.value, room: where.value === OTHER ? sameRoom(ownRoom.value, known) : where.value, kind: kind.value, quantity: quantity.value, value: value.value, year: year.value, notes: notes.value, apart: apart.box.checked });
      if (!v.ok) { fields[v.field].focus(); return v.error; }
      // Nothing in the form changes while it is being sent, so what is saved is what is shown.
      const form = files.node.closest(".dialog-body");
      form.inert = true;
      try {
        const problem = await send(v.row, files.preparing());
        if (problem) tellIfLeft(here, epoch, "Your last change to the home inventory wasn't all saved. Open it to check.");
        return problem;
      } finally { form.inert = false; }
    },
  });
  files.done();
  return { wrote, id, again: saved && !item && more.box.checked, room: savedRoom };
}

// The photos and receipts of one thing: what is there, and what will be added or taken
// off when the form is saved.
function filePicker(files) {
  let kept = [...files], added = [], waiting = Promise.resolve(), preparing = 0;
  const gone = [], wrong = []; // `wrong`: what was refused, until files are picked anew
  const list = el("ul", { class: "k-inv__files" }), said = el("p", { class: "k-hint", attrs: { role: "status" } });
  const chips = new Map(); // one picture address for each new photo, let go when it leaves
  function draw() {
    const nth = { photo: 0, receipt: 0 };
    list.replaceChildren(...[...kept, ...added].map((f) => {
      const name = `${f.kind === "photo" ? "Photo" : "Receipt"} ${nth[f.kind] += 1}`, label = f.missing ? `${name}, never arrived` : name;
      const off = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": `Remove ${label.toLowerCase()}`, title: `Remove ${label.toLowerCase()}` } }, [window.House.icon("x")]);
      off.addEventListener("click", () => {
        if (f.path) { gone.push(f); kept = kept.filter((k) => k !== f); } else { added = added.filter((a) => a !== f); if (f.left) gone.push({ id: f.left.id, path: f.left.file_path }); }
        if (chips.has(f)) { URL.revokeObjectURL(chips.get(f)); chips.delete(f); }
        draw();
        list.dispatchEvent(new Event("input", { bubbles: true })); // a change like typing: Esc doesn't drop it
        photo.focus();
      });
      return el("li", {}, [chips.has(f) ? el("img", { attrs: { src: chips.get(f), alt: "" } }) : window.House.icon(f.kind === "photo" ? "camera" : "paperclip"), el("span", { text: label }), off]);
    }));
    list.hidden = !kept.length && !added.length;
  }
  function picker(kind, label, name, accept) {
    const input = el("input", { class: "visually-hidden", attrs: { type: "file", multiple: "", accept, tabindex: "-1", "aria-hidden": "true", "data-files": kind } });
    const open = el("button", { class: "btn", attrs: { type: "button" } }, [window.House.icon(name), el("span", { text: label })]);
    open.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const picked = [...input.files];
      input.value = "";
      if (!preparing) wrong.length = 0;
      preparing += 1;
      waiting = waiting.then(() => take(kind, picked)).finally(() => { preparing -= 1; });
    });
    return [input, open];
  }
  async function take(kind, picked) {
    said.textContent = "Getting it ready…";
    for (const file of picked) {
      if (kept.length + added.length >= LIMITS.files) { wrong.push(`One thing holds up to ${LIMITS.files} photos and receipts.`); break; }
      const got = await readyToSend(file, { pdf: kind === "receipt" });
      if (!got.ok) { wrong.push(got.error); continue; }
      const f = { kind, file: got.file };
      added.push(f);
      if (got.file.type === "image/jpeg") chips.set(f, URL.createObjectURL(got.file));
    }
    said.textContent = preparing > 1 ? "Getting it ready…" : wrong.join(" ");
    draw();
  }
  const [photoIn, photo] = picker("photo", "Add photos", "camera", "image/*");
  const [receiptIn, receipt] = picker("receipt", "Add receipts", "paperclip", "image/*,application/pdf");
  draw();
  return {
    node: el("div", { class: "k-inv__pick", attrs: { role: "group", "aria-label": "Photos and receipts" } }, [el("div", { class: "k-inv__btns" }, [photoIn, photo, receiptIn, receipt]), said, list]),
    preparing: () => preparing > 0,
    sending: () => preparing > 0 || added.length > 0,
    // The pictures of what was picked are let go, saved or not.
    done: () => waiting.then(() => { for (const url of chips.values()) URL.revokeObjectURL(url); chips.clear(); }),
    // "" when all is stored, or what was not. What went through is not sent again.
    // `unseen`: Save was pressed with files still being got ready, so one that turned out not
    // to be a photo is said before the form closes on it.
    async save(itemId, epoch, unseen) {
      await waiting;
      const refused = unseen && said.textContent;
      for (const f of [...gone]) {
        if (!await removeInventoryFile(f)) return "Saved, but a photo or receipt couldn't be removed. Press Save to try again.";
        gone.splice(gone.indexOf(f), 1);
      }
      for (const f of [...added]) {
        const res = await addInventoryFile({ itemId, kind: f.kind, file: f.file, epoch, left: f.left });
        f.left = res.left;
        if (!res.ok) return `Saved, but not every photo and receipt went through. ${res.error}`;
        added = added.filter((a) => a !== f);
        // Stored now, so taking it off after a later one fails takes it out of storage too.
        kept.push(res.file);
        if (chips.has(f)) { chips.set(res.file, chips.get(f)); chips.delete(f); }
        draw();
      }
      if (refused) return `Saved, except for this: ${refused}`;
      return "";
    },
  };
}

// Everything kept about one thing, large enough to read.
async function showFiles(item, opener, current) {
  const body = el("div", { class: "dialog-body k-inv__show" }, [el("p", { text: "Loading…" })]);
  const close = el("button", { class: "btn btn-icon", attrs: { type: "button", "aria-label": "Close", title: "Close", "data-dialog-close": "" } }, [window.House.icon("x")]);
  const box = el("dialog", { class: "dialog" }, [el("div", { class: "dialog-header" }, [el("h2", { class: "dialog-title", text: item.name }), close]), body]);
  document.body.append(box);
  const closed = window.House.dialog.open(box, { opener }).then(() => box.remove());
  const links = await inventoryLinks(item.files);
  if (!current()) { window.House.dialog.close(box); return closed; }
  if (!links) { body.replaceChildren(el("p", { text: "These couldn't be opened. Check your connection and try again." })); return closed; }
  const nth = { photo: 0, receipt: 0 };
  body.replaceChildren(...item.files.map((f) => {
    const url = links.get(f.path), label = `${f.kind === "photo" ? "Photo" : "Receipt"} ${nth[f.kind] += 1}`;
    if (!url) return el("p", { text: `${label} never arrived. Remove it under Edit and add it again.` });
    if (f.type === "image/jpeg") return el("img", { attrs: { src: url, alt: `${label} of ${item.name}` } });
    return el("p", {}, [el("a", { class: "btn", attrs: { href: url, target: "_blank", rel: "noopener" } }, [window.House.icon("paperclip"), el("span", { text: `Open ${label.toLowerCase()} (PDF)` })])]);
  }));
  return closed;
}

// ── For a claim ─────────────────────────────────────────────────────────────
const COLUMNS = ["Item", "Details", "How many", "Cost of one", "Total"];
function printPage(asset, items) {
  const off = new Set();
  let rooms = byRoom(items);
  const pictures = el("input", { attrs: { type: "checkbox" } });
  const sheet = el("div", { class: "k-sched__sheet k-inv__sheet" });
  const files = items.flatMap((i) => i.files), photos = files.filter((f) => f.kind === "photo");
  const current = renderGuard();
  let links = null, loading = null, asked = 0;
  const chosen = () => rooms.filter((r) => !off.has(r.room));

  const print = el("button", { class: "btn btn-primary", attrs: { type: "button" }, text: "Print or save as PDF" });
  // A picture still on its way would print as a gap.
  print.addEventListener("click", async () => {
    if (!(await stillSo(print, "nothing was printed"))) return;
    const done = setButtonBusy(print, "Getting it ready…");
    await load();
    if (!known()) return done();
    await Promise.all([...sheet.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));
    done();
    print.disabled = !chosen().length; // the rooms may have changed meanwhile
    if (current() && chosen().length) window.print();
  });
  const csv = el("button", { class: "btn btn-secondary", attrs: { type: "button" } }, [window.House.icon("download"), el("span", { text: "Download spreadsheet" })]);
  alsoSays(csv, () => files.map((f) => f.path).join("\n")); // it counts them
  csv.addEventListener("click", async () => {
    if (!(await stillSo(csv, "nothing was downloaded"))) return;
    const done = setButtonBusy(csv, "Getting it ready…");
    await load();
    done();
    csv.disabled = !chosen().length;
    if (known() && current() && chosen().length) saveFile("home-inventory.csv", "text/csv", inventoryCsv(chosen()));
  });
  // Which files are really there, and their addresses: asked again after a failure, and
  // before the hour an address lasts is up.
  const load = () => (links && Date.now() - asked < LINKS_FOR ? null : loading = loading || inventoryLinks(files).then((got) => {
    links = got;
    asked = Date.now();
    loading = null;
    rooms = byRoom(withStored(items, got));
    if (current()) draw();
  }));

  // A claim never says a photo or receipt is kept before that is checked.
  function known() {
    if (links || !files.length) return true;
    if (current()) window.House.toast("Your photos and receipts couldn't be checked. Check your connection and try again.", { error: true });
    return false;
  }

  const row = (i) => {
    const has = (kind) => (links ? filesKept(i, kind).length : 0);
    const shots = pictures.checked && links ? filesKept(i, "photo").map((f) => links.get(f.path)).filter(Boolean) : [];
    const details = [kindLabel(i.kind), i.year ? `Bought ${i.year}` : "", i.notes, i.apart ? "Insured on its own" : "", has("receipt") ? "Receipt kept" : "", has("photo") > shots.length ? "Photo kept" : ""].filter(Boolean);
    const total = itemTotal(i);
    const cells = [[i.name], details, [i.quantity.toLocaleString("en-US")], [i.valueEach == null ? "—" : exactUsd(i.valueEach)], [total == null ? "—" : wholeUsd(total)]];
    return [el("tr", {}, cells.map((lines, n) => el("td", { attrs: { "data-label": COLUMNS[n] } }, lines.map((t) => el("div", { text: t }))))),
      shots.length ? el("tr", { class: "k-inv__shots" }, [el("td", { attrs: { colspan: "5" } }, shots.map((src, n) => el("img", { attrs: { src, alt: `Photo ${n + 1} of ${i.name}` } })))]) : null].filter(Boolean);
  };
  function draw() {
    const groups = chosen(), t = inventoryTotals(groups.flatMap((g) => g.items));
    const all = t.contents + t.apart;
    for (const b of [print, csv]) if (!b.hasAttribute("aria-busy")) b.disabled = !groups.length; // one at work stays off
    sheet.replaceChildren(...[
      el("h1", { class: "k-h1", text: "Home inventory" }),
      el("p", { class: "k-sub", text: `${getHolder()} · ${asset.name} · prepared ${dateFromDays(0)}` }),
      ...groups.map((g) => el("section", { class: "k-sched__group" }, [
        el("h2", { text: g.room }),
        el("table", { class: "k-sched__table" }, [
          el("thead", {}, [el("tr", {}, COLUMNS.map((c) => el("th", { attrs: { scope: "col" }, text: c })))]),
          el("tbody", {}, g.items.flatMap(row)),
        ]),
        g.total ? el("p", { class: "k-sched__total", text: `${g.room}: ${wholeUsd(g.total)}` }) : null,
      ])),
      groups.length ? el("p", { class: "k-sched__total k-sched__total--all", text: `${things(t.count)}, ${wholeUsd(all)} to replace${t.unvalued ? `, not counting ${t.unvalued} with no value yet` : ""}` }) : el("p", { text: "Choose at least one room." }),
      el("p", { class: "k-sched__note", text: "Listed by the owner. Costs are what a new one would cost, as the owner entered them." }),
      files.length && !links ? el("p", { class: "k-sched__note", text: "Photos and receipts are left out: they haven't been checked yet." }) : null,
    ].filter(Boolean));
  }
  pictures.addEventListener("change", async () => {
    if (pictures.checked) {
      await load();
      if (!current()) return;
      if (!known()) pictures.checked = false;
    }
    draw();
  });
  draw();
  load();
  const roomBox = ({ room }) => {
    const box = el("input", { attrs: { type: "checkbox" } });
    box.checked = true;
    box.addEventListener("change", () => { if (box.checked) off.delete(room); else off.add(room); draw(); });
    return el("label", { class: "k-check" }, [box, el("span", { text: room })]);
  };
  mount(page("assets", [
    backLink(`#/keep/inventory/${asset.id}`, "home inventory"),
    items.length ? el("div", { class: "k-sched__bar k-inv__bar" }, [
      el("p", { text: "For a claim, choose the rooms that were damaged, save it as a PDF and attach it to the claim." }),
      rooms.length > 1 ? el("fieldset", { class: "k-inv__rooms" }, [el("legend", { class: "label", text: "Rooms" }), ...rooms.map(roomBox)]) : null,
      photos.length ? el("label", { class: "k-check" }, [pictures, el("span", { text: "Show photos" })]) : null,
      el("div", { class: "k-sched__acts" }, [csv, print]),
    ]) : null,
    items.length ? sheet : el("div", { class: "k-empty", text: "Nothing is listed yet." }),
  ]));
}
