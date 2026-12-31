// desk/views/policy-form.js — file a policy under a client's asset (#/desk/policy/new,
// from an asset, a client, or a link that fills some of it in), adding the asset and its
// owner when they are new; correct one on file (#/desk/policy/:id); and file its next term
// (#/desk/policy/:id/renew). What the policy covers comes after, on Record cover
// (cover-entry.js).
import { el } from "../../dom.js";
import { addClientRecord, authEpoch, changePolicy, findAsset, findPolicy, getEntities, loadClients, loadDirectory, loadNumberSeen, markIssued, mayAddClients, refreshData, renewPolicy, rereadData } from "../../supabase.js";
import { isListed } from "../../keep/logic/coverage-details.js";
import { loadCoverageList } from "../../keep/views/coverage-details.js";
import { entitySubtype } from "../../keep/logic/entity-display.js";
import { formatPremium, policyStatusLabel, statusIsStopped } from "../../keep/logic/policies.js";
import { isNextTerm } from "../../keep/logic/terms.js";
import { KIND_GROUPS, MAX, OTHER, OWNER_GROUPS, STATE_OPTIONS, fillFrom, shown, kindType, lineOptions, lineParts, newAsset, newOwner, newPolicy, nextTerm, policyChanges, prefill, prefillRenewal, statusOptions, mayNotHaveRun, monthsAfter, termBefore, yearAfter } from "../logic/policy-form.js";
import { PERIODS } from "../logic/policy-read.js";
import { handOver, mayReplaceTerm, pdfCard } from "./policy-read.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { choiceField, clean, dayText, deskPage, emptyState, insteadLink, leaveTo, loadFailed, lockedNote, savingParts, section, textField, typedIn } from "./shell.js";

const NEW = "new";
const FAILED = "That may not have been saved. Check your connection and try again.";
const REFUSED = "This was not saved: your login may not change this client's records.";
const INVALID = "This was not saved: one of these details was refused. Check the lengths, dates and amounts.";
export const problem = (res) => (res.refused ? REFUSED : res.invalid ? INVALID : FAILED);
const grid = (...fields) => el("div", { class: "d-formgrid d-formgrid--tight" }, fields.map((f) => f.node));
const half = (field) => { field.node.classList.add("d-half"); return field; }; // two to a line on a phone
const optionsOf = (pairs) => pairs.map(([value, text]) => el("option", { attrs: { value }, text }));
function groupedField(label, first, groups) {
  const field = choiceField(label, [["", first]], "");
  field.input.append(...groups.map(([title, pairs]) => el("optgroup", { attrs: { label: title } }, optionsOf(pairs))));
  return field;
}

const READ_NAMES = { line: "kind of policy", carrier: "insurer", number: "policy number", insured: "named insured", effective: "start date", renewal: "renewal date", premium: "premium" };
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
    type = next;
    const other = f.line.input.value === OTHER, picked = other ? "" : f.line.input.value;
    let parts = other && !f.other.input.value ? { line: OTHER, other: "" } : lineParts(picked || f.other.input.value || (f.line.input.options.length ? "" : v.line), next);
    if (picked && parts.line === OTHER) parts = { line: "", other: "" };
    f.line.input.replaceChildren(...optionsOf(lineOptions(next)));
    f.line.input.value = parts.line;
    f.other.input.value = parts.other;
    showOther();
  }
  setType(type);
  // A new policy is offered a year, and a renewal the length of the last term, which follows the start date until the broker types
  // another day. One on file keeps the dates it has.
  const until = (day) => monthsAfter(day, v.months || 12);
  let offered = status ? null : until(v.effective);
  f.effective.input.addEventListener("change", () => {
    if (f.renewal.input.value === offered) f.renewal.input.value = offered = until(f.effective.input.value);
  });
  const node = section("Policy", [
    grid(f.line, f.other, f.carrier, f.number, ...(status ? [f.status] : []), f.effective, f.renewal, f.premium, f.period, f.insured, f.form),
    el("label", { class: "d-check d-formgrid__after" }, [auto, el("span", { text: "Renews automatically" })]), names,
  ]);
  const typed = () => ({ ...typedIn(f), autoRenew: auto.checked });
  let ours = {}; // what the last PDF put in, as the form shows it
  // → what to tell the broker about a PDF that was read
  function fill(facts, from) {
    const { fill: said, differs, note } = fillFrom(facts, typed(), { ours, offered });
    const { line, ...rest } = said;
    for (const [key, value] of Object.entries(rest)) f[key].input.value = value;
    if (line !== undefined) { f.line.input.value = line && OTHER; f.other.input.value = line; setType(type); }
    const now = typed();
    ours = Object.fromEntries(Object.keys(said).map((k) => [k, shown(now, k)]));
    for (const x of Object.values(f)) window.House.message(x.input, "");
    const names = (keys) => keys.filter((k) => k !== "period").map((k) => READ_NAMES[k]).join(", ");
    const got = names(Object.keys(said).filter((k) => said[k])), gone = names(Object.keys(said).filter((k) => !said[k]));
    return [got ? `Filled in from ${from}: ${got}.` : `Nothing new was filled in from ${from}.`, differs.length ? `The PDF says something else for ${names(differs)}, and what was there is kept.` : "",
      gone ? `It does not say the ${gone}, so what the last PDF filled in there is taken out.` : "", note, "Check each one against the page before you save."].filter(Boolean).join(" ");
  }
  return { f, node, setType, typed, fill };
}

async function loadForm(maxAge) {
  const [access, { ok, clients }, saved, tree] = await Promise.all([mayAddClients(), loadClients(), loadDirectory(), refreshData(maxAge)]);
  return { access, ok: ok && tree.ok, clients, insurers: saved.companies.map((c) => c.name) };
}

// The policy of a bound quote is filed, so its placement moves on. What to add to the message if it did not.
const settleQuote = async (lineId) => (!lineId || (await markIssued(lineId)).ok ? "" : " Its placement was not moved to Policy issued. Check it there.");
// The same, for a broker who has left the form by the time it is known.
async function tellUnmoved(settled, login) {
  const unmoved = await settled;
  if (unmoved && authEpoch() === login) window.House.toast(`The policy was saved.${unmoved}`, { error: true });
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

  const id = crypto.randomUUID(), quote = params.get("quote");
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
    pdf.node.hidden = !withPolicy() || !d.access.may;
    policy.node.hidden = !withPolicy();
    save.textContent = withPolicy() ? "Add policy" : "Add asset";
  }
  function showType() {
    const old = isNew() ? null : findAsset(who.asset.input.value);
    policy.setType(old ? old.asset.type : kindType(asset.kind.input.value));
  }
  asset.kind.input.addEventListener("change", showType);

  // ── Filling it in from its PDF ──
  let read = null, item = ""; // the asset's name, when a PDF gave it
  const pdf = pdfCard({
    policy: {}, alive,
    // Every row of the asset's own list, for Record cover. Asked for before the file is
    // read, or the cover would need a second reading.
    async keys() {
      const made = !fixed && isNew() ? newAsset(typedIn(asset)) : null, old = fixed || findAsset(who.asset.input.value);
      if (made ? made.errors.kind || made.errors.state : !old) return made ? "Choose the kind of asset and its state first. They decide which cover to look for." : "Choose the asset first. It decides which cover to look for.";
      const list = await loadCoverageList(made ? made.row : old.asset, { all: true });
      if (list && list.failed) return "The coverage list could not be loaded, so nothing was read. Check your connection and try again.";
      return list ? list.defs.map((d) => d.key) : [];
    },
    onRead(reading, from) {
      read = { reading, from };
      if (!fixed && isNew() && [item, ""].includes(asset.name.input.value)) {
        item = asset.name.input.value = reading.facts.item || "";
        window.House.message(asset.name.input, "");
      }
      return policy.fill(reading.facts, from);
    },
  });

  async function submit(e) {
    e.preventDefault();
    say("");
    if (pdf.unread()) return;
    const none = { errors: {} }, fresh = isNew() && Boolean(who.client.input.value);
    const made = fresh ? newAsset(typedIn(asset)) : null;
    const ownerIsNew = fresh && owner.owner.input.value === NEW;
    const by = ownerIsNew ? newOwner(typedIn(owner)) : { errors: fresh && !owner.owner.input.value ? { owner: "Choose who owns it." } : {} };
    const pol = withPolicy() ? newPolicy(policy.typed()) : null;
    const picked = fixed ? none : { errors: { client: who.client.input.value ? "" : "Choose the client.", asset: who.client.input.value && !who.asset.input.value ? "Choose the asset." : "" } };
    if (!clean([[who, picked], [asset, made || none], [owner, by], [policy.f, pol || none]])) return;
    const login = authEpoch();
    const record = {
      id, clientId: fixed ? fixed.entity.owner : who.client.input.value,
      entity: !fresh ? null : ownerIsNew ? by.row : { id: owner.owner.input.value },
      asset: fresh ? made.row : { id: fixed ? fixed.asset.id : who.asset.input.value }, policy: pol && pol.row,
    };
    const done = setButtonBusy(save, "Saving…", { over: () => tried.add(JSON.stringify(record)) });
    // A save whose answer was lost may have gone through, as a policy or as an asset.
    // Unless that can be seen, sending again could add it twice.
    if (tried.size && !(await refreshData(0)).ok) {
      if (alive()) { done(); say(FAILED); }
      return;
    }
    const there = tried.size && (findPolicy(id) || findAsset(id));
    const res = there ? { ok: true, again: true } : await done.last(addClientRecord(record));
    const settled = res.ok ? settleQuote(quote) : ""; // even if they have left the page since
    if (!alive()) return tellUnmoved(settled, login);
    if (!res.ok) { done(); say(problem(res)); if (!res.refused && !res.invalid) tried.add(JSON.stringify(record)); return; }
    const [unmoved] = await Promise.all([settled, rereadData()]);
    if (!alive()) return tellUnmoved(unmoved, login);
    const filed = findPolicy(id), now = filed || findAsset(id);
    const older = res.again && [...tried].some((sent) => sent !== JSON.stringify(record));
    const cover = filed && isListed(now.asset);
    if (cover && !older && read && read.reading.rows.length) handOver(id, read.reading, read.from);
    window.House.toast((older ? "An earlier try was saved, perhaps without your last changes. Check it here."
      : res.again ? "This was already saved." : cover ? "Policy added. Now record what it covers." : pol ? "Policy added." : "Asset added.") + unmoved, { error: Boolean(unmoved) });
    leaveTo(!now ? home : filed && older ? `#/desk/policy/${id}` : cover ? `#/desk/cover/${id}` : `#/desk/asset/${now.asset.id}`);
  }

  if (fixed) showPolicy(); else showClient();
  const renewable = fixed && d.access.may ? fixed.asset.policies.filter((p) => !p.next) : [];
  page([
    lockedNote(d.access, save),
    renewable.length ? el("p", { class: "banner d-banner" }, [
      el("span", { text: "Is it a renewal of a policy already here? File it as the next term instead: " }),
      ...renewable.flatMap((p, i) => [i ? el("span", { text: ", " }) : null, insteadLink(`#/desk/policy/${p.id}/renew${quote ? `?quote=${encodeURIComponent(quote)}` : ""}`, p.line || "Policy")]),
    ]) : null,
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [
      fixed ? null : section("What it insures", [grid(who.client, who.asset), details]),
      pdf.node, policy.node, acts,
    ]),
  ], fixed ? [known && known.name, fixed.asset.name].filter(Boolean).join(" · ") : "");
}

const keepNumber = (policy) => (policy.number ? `On file: ${policy.number}. Leave this blank to keep it.` : "Not on file, or too short to show here.");
const NOT_THERE = { title: "This policy is not on the board.", text: "It may have been removed, or it belongs to a client this brokerage does not hold." };

export async function renderRenewPolicy(policyId, params, alive) {
  const d = await loadForm();
  if (!alive()) return;
  const found = findPolicy(policyId);
  const home = found ? `#/desk/asset/${found.asset.id}` : "#/desk";
  const client = found && d.clients.find((c) => c.id === found.entity.owner);
  const page = (children) => deskPage({ active: "", title: found ? `Renew: ${found.policy.line || "Policy"}` : "Policy not found",
    sub: found ? [client && client.name, found.asset.name].filter(Boolean).join(" · ") : "", back: { href: home, label: found ? found.asset.name : "Coverage" } }, children);
  if (!d.ok) return page([loadFailed(() => renderRenewPolicy(policyId, params, alive))]);
  if (!found) return page([emptyState(NOT_THERE)]);
  const { policy, asset } = found;
  if (isNextTerm(policy)) return page([emptyState({ title: "This term has not started yet.", text: "It can be renewed once it is the term in force." })]);
  const later = policy.next || (policy.current !== policy && policy.current);
  if (later) return page([el("p", { class: "banner d-banner" }, [
    el("span", { text: "A later term is already on file. " }), insteadLink(`#/desk/policy/${later.id}`, "Open it"),
  ])]);

  // Everything on the form follows the term it renews, so it is drawn once that is known.
  const id = crypto.randomUUID(), body = el("div");
  const show = (before) => body.replaceChildren(...(before ? renewForm({ before, id, d, params, asset, home, alive }) : []));
  const ran = mayNotHaveRun(policy) ? choiceField("Did this term ever start?", [["", "Choose one"], ["no", "No, it was called off before its first day"], ["yes", "Yes, and it was stopped later"]], "", (v) => show(termBefore(policy, v))) : null;
  show(termBefore(policy, ""));
  page([
    ran ? section(`The term from ${policy.effectiveDate ? dayText(policy.effectiveInDays) : "an unknown date"} is ${policyStatusLabel(policy).toLowerCase()}`, ran.node, { sub: "The new term is compared with the last one that ran." }) : null,
    body,
  ].filter(Boolean));
}
function renewForm({ before, id, d, params, asset, home, alive }) {
  const { save, acts, say } = savingParts("File the next term", home);
  const form = policyFields(prefillRenewal(params, before), {
    type: asset.type, insurers: d.insurers, number: before.number ? `${keepNumber(before)} With a new insurer it is left empty.` : "",
  });
  async function submit(e) {
    e.preventDefault();
    say("");
    const res = nextTerm(form.typed(), before);
    if (!clean([[form.f, res]])) return;
    const done = setButtonBusy(save, "Saving…"), login = authEpoch();
    const saved = await done.last(renewPolicy({ policy: before, id, row: res.row }));
    const settled = saved.ok ? settleQuote(params.get("quote")) : "";
    if (!alive()) return tellUnmoved(settled, login);
    if (!saved.ok) { done(); say(saved.taken ? "Someone has changed this policy or filed its next term since you opened the page. Nothing was saved. Reload to see it." : problem(saved)); return; }
    const [unmoved] = await Promise.all([settled, rereadData()]);
    if (!alive()) return tellUnmoved(unmoved, login);
    window.House.toast((saved.again ? "An earlier try was saved, perhaps without your last changes. Check it here."
      : isListed(asset) ? "The next term is on file. Now check what it covers." : "The next term is on file.") + unmoved, { error: Boolean(unmoved) });
    leaveTo(saved.again ? `#/desk/policy/${id}` : isListed(asset) ? `#/desk/cover/${id}` : home);
  }
  return [
    lockedNote(d.access, save),
    el("p", { class: "d-lead", text: `The term on file${before.premiumAmount == null ? "" : `, at ${formatPremium(before)},`} stays as it is${statusIsStopped(before.status) ? "" : " until this one starts"}. Its cover is carried over for you to check next.` }),
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [form.node, acts]),
  ].filter(Boolean);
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
  if (!found) return page("Policy not found", [emptyState(NOT_THERE)]);
  const { policy, asset, entity } = found;
  const { save, acts, say } = savingParts("Save changes", home);
  const form = policyFields({
    line: policy.line, carrier: policy.carrier, effective: policy.effectiveDate, renewal: policy.renewalDate, autoRenew: policy.autoRenew,
    premium: policy.premiumAmount == null ? "" : String(policy.premiumAmount), period: policy.premiumPeriod || (policy.premiumAmount == null ? "yr" : ""), insured: policy.namedInsured, form: policy.form,
  }, {
    type: asset.type, insurers: d.insurers, status: { options: statusOptions(policy.status), value: policy.status || "" },
    number: keepNumber(policy),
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
    const unsure = () => { tried = true; if (recheck) owed = " Then check the recorded cover too."; };
    const done = setButtonBusy(save, "Saving…", { over: unsure });
    const saved = await done.last(changePolicy(policyId, res.changes));
    if (!alive()) return;
    if (!saved.ok) {
      done();
      say(saved.taken ? "Another renewal has taken this one's place, so it can't be brought back." : !saved.stale ? problem(saved) : tried ? `An earlier try may have been saved. Reload to see what is on file, then make any change still missing.${owed}`
        : "Someone changed this policy since you opened the page. Nothing was saved. Reload to see the latest.");
      if (!saved.stale && !saved.refused && !saved.invalid && !saved.taken) unsure();
      return;
    }
    await rereadData();
    if (!alive()) return;
    window.House.toast(recheck ? "Changes saved. Now check the cover." : "Changes saved. The client's page shows them now.");
    leaveTo(recheck ? `#/desk/cover/${policyId}` : home);
  }
  const client = d.clients.find((c) => c.id === entity.owner);
  page("Edit policy", [
    lockedNote(d.access, save),
    el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [form.node, acts]),
  ], [client && client.name, asset.name].filter(Boolean).join(" · "));
}
