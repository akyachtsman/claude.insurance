// desk/views/policy-form.js — file a policy under a client's asset (#/desk/policy/new,
// from an asset, a client, or a link that fills some of it in), adding the asset and its
// owner when they are new; and correct one on file (#/desk/policy/:id). What the policy
// covers comes after, on Record cover (cover-entry.js).
import { el } from "../../dom.js";
import { go, previousRoute, replaceRoute } from "../../main.js";
import { addClientRecord, changePolicy, ensureData, findAsset, findPolicy, getEntities, loadClients, loadDirectory, loadNumberSeen, mayAddClients, refreshData } from "../../supabase.js";
import { isListed } from "../../keep/logic/coverage-details.js";
import { entitySubtype } from "../../keep/logic/entity-display.js";
import { KIND_GROUPS, MAX, OTHER, OWNER_GROUPS, STATE_OPTIONS, kindType, lineOptions, lineParts, newAsset, newOwner, newPolicy, policyChanges, prefill, statusOptions, yearAfter } from "../logic/policy-form.js";
import { PERIODS } from "../logic/policy-read.js";
import { mayReplaceTerm } from "./policy-read.js";
import { cancelTo, choiceField, deskPage, emptyState, finishAt, loadFailed, section, textField } from "./shell.js";

const NEW = "new";
const FAILED = "That may not have been saved. Check your connection and try again.";
const REFUSED = "This was not saved: your login may not change this client's records.";
const INVALID = "This was not saved: one of these details was refused. Check the lengths, dates and amounts.";
const problem = (res) => (res.refused ? REFUSED : res.invalid ? INVALID : FAILED);
const grid = (...fields) => el("div", { class: "d-formgrid d-formgrid--tight" }, fields.map((f) => f.node));
const half = (field) => { field.node.classList.add("d-half"); return field; }; // two to a line on a phone
const optionsOf = (pairs) => pairs.map(([value, text]) => el("option", { attrs: { value }, text }));
function groupedField(label, first, groups) {
  const field = choiceField(label, [["", first]], "");
  field.input.append(...groups.map(([title, pairs]) => el("optgroup", { attrs: { label: title } }, optionsOf(pairs))));
  return field;
}

// The policy's own fields. `v` holds what each starts with.
function policyFields(v, { type, insurers, number, status }) {
  const f = {
    line: choiceField("Kind of policy", [], "", () => showOther()), other: textField("Name of this kind of policy", "", { max: MAX.line }),
    carrier: textField("Insurer", v.carrier, { max: MAX.carrier }), number: textField(status ? "Policy number" : "Policy number (optional)", "", { max: MAX.number, hint: number }),
    ...(status ? { status: choiceField("Status", status.options, status.value) } : {}),
    effective: half(textField("Start date", v.effective, { type: "date" })), renewal: half(textField("Renewal date", v.renewal, { type: "date" })),
    premium: half(textField("Premium (optional)", v.premium, { mode: "decimal", max: 20 })), period: half(choiceField("Premium covers", [...(v.period ? [] : [["", "Not on file"]]), ...Object.entries(PERIODS)], v.period)),
    insured: textField("Named insured (optional)", v.insured, { max: MAX.insured }), form: textField("Policy form (optional)", v.form, { max: MAX.form }),
  };
  const auto = el("input", { class: "checkbox", attrs: { type: "checkbox" } });
  auto.checked = Boolean(v.autoRenew);
  const names = el("datalist", { attrs: { id: "policy-insurers" } }, insurers.map((name) => el("option", { attrs: { value: name } })));
  f.carrier.input.setAttribute("list", names.id);
  const showOther = () => { f.other.node.hidden = f.line.input.value !== OTHER; };
  // The kinds on offer follow the asset. A kind typed in is kept; one picked from the
  // list goes when the next asset does not offer it.
  function setType(next) {
    const other = f.line.input.value === OTHER, picked = other ? "" : f.line.input.value;
    let parts = other && !f.other.input.value ? { line: OTHER, other: "" } : lineParts(picked || f.other.input.value || (f.line.input.options.length ? "" : v.line), next);
    if (picked && parts.line === OTHER) parts = { line: "", other: "" };
    f.line.input.replaceChildren(...optionsOf(lineOptions(next)));
    f.line.input.value = parts.line;
    f.other.input.value = parts.other;
    showOther();
  }
  setType(type);
  // A new policy is offered a year, which follows the start date until the broker types
  // another day. One on file keeps the dates it has.
  let offered = status ? null : yearAfter(v.effective);
  f.effective.input.addEventListener("change", () => {
    if (f.renewal.input.value === offered) f.renewal.input.value = offered = yearAfter(f.effective.input.value);
  });
  const node = section("Policy", [
    grid(f.line, f.other, f.carrier, f.number, ...(status ? [f.status] : []), f.effective, f.renewal, f.premium, f.period, f.insured, f.form),
    el("label", { class: "d-check d-formgrid__after" }, [auto, el("span", { text: "Renews automatically" })]), names,
  ]);
  return { f, node, setType, typed: () => ({ ...typedIn(f), autoRenew: auto.checked }) };
}
const typedIn = (fields) => Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, x.input.value]));

// Shows each mistake beside its field and goes to the first; true when there is none.
function clean(pairs) {
  const all = pairs.flatMap(([fields, res]) => Object.entries(fields).map(([k, x]) => [x.input, res.errors[k] || ""]));
  for (const [input, words] of all) window.House.message(input, words, { after: input });
  const first = all.find(([, words]) => words);
  if (first) first[0].focus();
  return !first;
}

function savingParts(label, home) {
  const save = el("button", { class: "btn btn-primary", attrs: { type: "submit" }, text: label });
  const acts = el("div", { class: "d-formacts" }, [save, el("a", { class: "btn", attrs: { href: home }, text: "Cancel", on: { click: (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // opens it in another tab
    e.preventDefault();
    cancelTo(home);
  } } })]);
  return { save, acts, say: (words) => window.House.message(save, words, { after: acts }) };
}
// Why this login cannot save, said before anything is typed; null when it can.
function shut(access, save) {
  if (access.may) return null;
  save.disabled = true;
  return el("p", { class: "banner d-banner", text: !access.ready ? "Saving policies here is not turned on yet."
    : access.ok ? "This is the shared demo login, so it cannot add or change policies. Sign in with your own broker login to save."
      : "We could not check whether you may save here. Reload the page to try again." });
}
// Back skips the finished form.
const leaveTo = (href) => { if ((previousRoute() || "").split("?")[0] === href) history.back(); else { replaceRoute(href); go(href); } };

// After a save. If this fails, the next page says so: the save itself went through.
const reload = () => ensureData().catch(() => null);

async function loadForm(maxAge) {
  const [access, { ok, clients }, saved, tree] = await Promise.all([mayAddClients(), loadClients(), loadDirectory(), refreshData(maxAge)]);
  return { access, ok: ok && tree.ok, clients, insurers: saved.companies.map((c) => c.name) };
}

export async function renderNewPolicy(params, alive) {
  const d = await loadForm();
  if (!alive()) return;
  const found = findAsset(params.get("asset"));
  const fixed = found && found.entity ? found : null;
  const clientId = fixed ? fixed.entity.owner : params.get("client");
  const known = d.clients.find((c) => c.id === clientId);
  const home = fixed ? `#/desk/asset/${fixed.asset.id}` : known ? `#/desk/client/${known.id}` : "#/desk/clients";
  const page = (children, sub = "") => deskPage({ active: "clients", title: "Add a policy", sub, back: { href: home, label: fixed ? fixed.asset.name : known ? known.name : "Clients" } }, children);
  if (!d.ok) return page([loadFailed(() => renderNewPolicy(params, alive))]);
  if (params.get("asset") && !fixed) return page([emptyState({ title: "This asset is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." })]);
  if (!d.clients.length) return page([emptyState({ title: "There are no clients yet.", text: "A policy belongs to a client's asset. It can be added once the client is on your list." })]);

  const id = crypto.randomUUID();
  const tried = new Set(); // what each save without an answer sent
  const { save, acts, say } = savingParts("Add policy", home);
  const policy = policyFields({ ...prefill(params), insured: "", form: "" }, { type: fixed ? fixed.asset.type : "", insurers: d.insurers });

  // ── What it insures, when the page was not opened from an asset ──
  const who = {
    client: choiceField("Client", [["", "Choose a client"], ...d.clients.map((c) => [c.id, c.name])], known ? known.id : "", () => showClient()),
    asset: choiceField("Asset", [], "", () => showAsset()),
  };
  const asset = {
    kind: groupedField("Kind of asset", "Choose the kind of asset", KIND_GROUPS), name: textField("Asset name", "", { max: MAX.name, hint: "Its address, or its year and model." }),
    value: textField("Insured value (optional)", "", { mode: "decimal", max: 20 }), state: choiceField("State", STATE_OPTIONS, ""),
  };
  const owner = {
    owner: choiceField("Who owns it", [], "", () => showOwner()),
    type: groupedField("Kind of owner", "Choose the kind of owner", OWNER_GROUPS), name: textField("Owner's name", "", { max: MAX.name }),
    filed: choiceField("Is there a policy to file now?", [["yes", "Yes, fill it in below"], ["no", "No, add only the asset"]], "yes", () => showPolicy()),
  };
  const isNew = () => !fixed && who.asset.input.value === NEW;
  const withPolicy = () => !isNew() || owner.filed.input.value === "yes";
  const details = grid(asset.kind, asset.name, asset.value, asset.state, owner.owner, owner.type, owner.name, owner.filed);
  const set = (field, pairs, value) => { field.input.replaceChildren(...optionsOf(pairs)); field.input.value = value; };
  const entities = () => getEntities().filter((e) => e.owner === who.client.input.value);
  function showClient() {
    const held = entities(), chosen = who.client.input.value;
    who.asset.node.hidden = !chosen;
    const assets = held.flatMap((e) => e.assets.map((a) => [a.id, held.length > 1 ? `${a.name}, ${e.name}` : a.name]));
    set(who.asset, [...(assets.length ? [["", "Choose the asset"]] : []), ...assets, [NEW, "A new asset"]], assets.length ? "" : NEW);
    set(owner.owner, [["", "Choose the owner"], ...held.map((e) => [e.id, e.kind === "personal" ? `${e.name} (the client)` : [e.name, entitySubtype(e)].filter((x) => x !== "—").join(", ")]), [NEW, "A new owner"]],
      held.length === 1 ? held[0].id : "");
    showAsset();
  }
  function showAsset() {
    details.hidden = !who.client.input.value || !isNew();
    showOwner();
    showPolicy();
    showType();
  }
  function showOwner() { owner.type.node.hidden = owner.name.node.hidden = owner.owner.input.value !== NEW; }
  function showPolicy() {
    policy.node.hidden = !withPolicy();
    save.textContent = withPolicy() ? "Add policy" : "Add asset";
  }
  function showType() {
    const old = isNew() ? null : findAsset(who.asset.input.value);
    policy.setType(old ? old.asset.type : kindType(asset.kind.input.value));
  }
  asset.kind.input.addEventListener("change", showType);
  if (!fixed) showClient();

  async function submit(e) {
    e.preventDefault();
    say("");
    const none = { errors: {} }, fresh = isNew() && Boolean(who.client.input.value);
    const made = fresh ? newAsset(typedIn(asset)) : null;
    const ownerIsNew = fresh && owner.owner.input.value === NEW;
    const by = ownerIsNew ? newOwner(typedIn(owner)) : { errors: fresh && !owner.owner.input.value ? { owner: "Choose who owns it." } : {} };
    const pol = withPolicy() ? newPolicy(policy.typed()) : null;
    const picked = fixed ? none : { errors: { client: who.client.input.value ? "" : "Choose the client.", asset: who.client.input.value && !who.asset.input.value ? "Choose the asset." : "" } };
    if (!clean([[who, picked], [asset, made || none], [owner, by], [policy.f, pol || none]])) return;
    const done = window.House.busy(save, "Saving…");
    const record = {
      id, clientId: fixed ? fixed.entity.owner : who.client.input.value,
      entity: !fresh ? null : ownerIsNew ? by.row : { id: owner.owner.input.value },
      asset: fresh ? made.row : { id: fixed ? fixed.asset.id : who.asset.input.value }, policy: pol && pol.row,
    };
    // A save whose answer was lost may have gone through, as a policy or as an asset.
    // Unless that can be seen, sending again could add it twice.
    if (tried.size && !(await refreshData(0)).ok) {
      if (alive()) { done(); say(FAILED); }
      return;
    }
    const there = tried.size && (findPolicy(id) || findAsset(id));
    const res = there ? { ok: true, again: true } : await addClientRecord(record);
    if (!alive()) return;
    if (!res.ok) { done(); say(problem(res)); if (!res.refused && !res.invalid) tried.add(JSON.stringify(record)); return; }
    await reload();
    if (!alive()) return;
    const filed = findPolicy(id), now = filed || findAsset(id);
    const older = res.again && [...tried].some((sent) => sent !== JSON.stringify(record));
    const cover = filed && isListed(now.asset);
    window.House.toast(older ? "An earlier try was saved, perhaps without your last changes. Check it here."
      : res.again ? "This was already saved." : cover ? "Policy added. Now record what it covers." : pol ? "Policy added." : "Asset added.");
    leaveTo(!now ? home : filed && older ? `#/desk/policy/${id}` : cover ? `#/desk/cover/${id}` : `#/desk/asset/${now.asset.id}`);
  }

  page([
    shut(d.access, save),
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [
      fixed ? null : section("What it insures", [grid(who.client, who.asset), details]),
      policy.node, acts,
    ]),
  ], fixed ? [known && known.name, fixed.asset.name].filter(Boolean).join(" · ") : "");
}

export async function renderEditPolicy(policyId, alive) {
  // The number's last change first, then the records as they are now: the other way
  // round, a change between the two would count as seen.
  const last = await loadNumberSeen(policyId);
  const d = await loadForm(0);
  if (!alive()) return;
  const found = findPolicy(policyId);
  const home = found ? `#/desk/asset/${found.asset.id}` : "#/desk";
  const page = (title, children, sub = "") => deskPage({ active: "", title, sub, back: { href: home, label: found ? found.asset.name : "Coverage" } }, children);
  if (!d.ok || (found && !last.ok)) return page("Edit policy", [loadFailed(() => renderEditPolicy(policyId, alive))]);
  if (!found) return page("Policy not found", [emptyState({ title: "This policy is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." })]);
  const { policy, asset, entity } = found;
  const { save, acts, say } = savingParts("Save changes", home);
  const form = policyFields({
    line: policy.line, carrier: policy.carrier, effective: policy.effectiveDate, renewal: policy.renewalDate, autoRenew: policy.autoRenew,
    premium: policy.premiumAmount == null ? "" : String(policy.premiumAmount), period: policy.premiumPeriod || (policy.premiumAmount == null ? "yr" : ""), insured: policy.namedInsured, form: policy.form,
  }, {
    type: asset.type, insurers: d.insurers, status: { options: statusOptions(policy.status), value: policy.status || "" },
    number: policy.number ? `On file: ${policy.number}. Leave this blank to keep it.` : "Not on file, or too short to show here.",
  });

  let tried = false, owed = ""; // a save went without an answer, so it may have gone through
  async function submit(e) {
    e.preventDefault();
    say("");
    const typed = form.typed(), res = policyChanges(typed, policy);
    if (!clean([[form.f, res]])) return;
    if (!Object.keys(res.changes).length) { say("Nothing has changed yet."); return; }
    if (res.changes.number) res.changes.number.seen = last.seen;
    // Recorded cover was read from one insurer's policy of one kind.
    const recheck = Boolean((res.changes.line || res.changes.carrier) && Object.keys(policy.terms).length);
    if (recheck && (!(await window.House.confirm({
      title: "Check the recorded cover next?", confirm: "Save and check it", opener: save,
      body: "The cover recorded for this policy stays as it is, and the client keeps seeing it. After saving, Record cover opens so you can check that it still holds.",
    })) || !alive())) return;
    if (res.changes.effective_date && (!(await mayReplaceTerm(typed.effective, policy, save)) || !alive())) return;
    const done = window.House.busy(save, "Saving…");
    const saved = await changePolicy(policyId, res.changes);
    if (!alive()) return;
    if (!saved.ok) {
      done();
      say(!saved.stale ? problem(saved) : tried ? `An earlier try may have been saved. Reload to see what is on file, then make any change still missing.${owed}`
        : "Someone changed this policy since you opened the page. Nothing was saved. Reload to see the latest.");
      if (!saved.stale && !saved.refused && !saved.invalid) {
        tried = true;
        if (recheck) owed = " Then check the recorded cover too.";
      }
      return;
    }
    await reload();
    if (!alive()) return;
    window.House.toast(recheck ? "Changes saved. Now check the cover." : "Changes saved. The client's page shows them now.");
    if (recheck) leaveTo(`#/desk/cover/${policyId}`); else finishAt(home);
  }
  const client = d.clients.find((c) => c.id === entity.owner);
  page("Edit policy", [
    shut(d.access, save),
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [form.node, acts]),
  ], [client && client.name, asset.name].filter(Boolean).join(" · "));
}
