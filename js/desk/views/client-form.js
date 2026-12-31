// desk/views/client-form.js — add a client (#/desk/client/new, where `?lead=` fills it in
// from that lead), which can send them the invitation; and correct one's name, or their
// address until they have signed in (#/desk/client/:id/edit).
import { el } from "../../dom.js";
import { inviteClient, leadInvited, loadClientLogin, loadClients, loadLeads, mayAddClients, renameClient } from "../../supabase.js";
import { EMAIL_MAX, NAME_MAX, clientRow, refusalText, sentText } from "../logic/client-form.js";
import { setButtonBusy } from "../../keep/views/shell.js";
import { clean, deskPage, emptyState, leaveTo, loadFailed, lockedNote, savingParts, section, textField, typedIn } from "./shell.js";

const LIST = "#/desk/clients";
const fields = (v, emailHint) => ({
  name: textField("Client's name", v.name, { max: NAME_MAX, hint: "The person, not a business they own." }),
  email: textField("Email", v.email, { type: "email", max: EMAIL_MAX, hint: emailHint }),
});
const form = (submit, parts, acts) => el("form", { class: "d-editform", attrs: { novalidate: "novalidate" }, on: { submit } }, [section("Client", parts), acts]);
const grid = (f) => el("div", { class: "d-formgrid" }, Object.values(f).map((x) => x.node));
const told = (res) => window.House.toast(sentText(res), { error: !res.invited && res.unsent !== "not_asked" });

export async function renderNewClient(params, alive) {
  const from = params.get("lead");
  const [access, { ok, leads: [lead] }] = await Promise.all([mayAddClients(), from ? loadLeads(from) : { ok: true, leads: [] }]);
  if (!alive()) return;
  const page = (children) => deskPage({ active: "clients", title: "New client", back: { href: LIST, label: "Clients" } }, children);
  if (!ok) return page([loadFailed(() => renderNewClient(params, alive))]);
  if (from && !lead) return page([emptyState({ title: "This lead is not on file.", text: "It may not be one you can see." })]);
  if (lead && lead.clientId) return leaveTo(`#/desk/client/${lead.clientId}`); // already a client
  const f = fields(lead ? { name: lead.name, email: lead.email } : {}, "They sign in with this address.");
  const { save, acts, say } = savingParts("Add client", LIST);
  const invite = el("input", { class: "checkbox", attrs: { type: "checkbox" } });
  invite.checked = true;

  async function submit(e) {
    e.preventDefault();
    say("");
    const res = clientRow(typedIn(f));
    if (!clean([[f, res]])) return;
    const done = setButtonBusy(save, "Saving…");
    const made = await done.last(inviteClient({ ...res.row, invite: invite.checked }));
    const already = made.reason === "already";
    if (!made.ok && !already) {
      if (!alive()) return;
      done();
      if (made.reason === "taken") clean([[f, { errors: { email: refusalText("taken") } }]]);
      else say(refusalText(made.reason));
      return;
    }
    // What they told the questionnaire they have goes on their record, for good: the broker
    // says so when the address is another client's than the lead gave.
    const link = lead && (!already || res.row.email === (lead.email || "").toLowerCase() || alive() && await window.House.confirm({
      title: "Is this lead already your client?", confirm: "Yes, link them", opener: save,
      body: `${res.row.email} is one of your clients. Linking puts what this lead told the website on that client's record, and it cannot be undone.`,
    }));
    const linked = link ? await leadInvited(lead.id, made.clientId) : null;
    if (!alive()) return;
    // One toast shows at a time, so both halves go in it.
    const news = already ? "This address is already one of your clients. Their page says whether they were invited." : sentText(made);
    if (linked && !linked.ok) window.House.toast(`${news} The lead could not be linked to this client. Open the lead and try again.`, { error: true });
    else if (already) window.House.toast(news); else told(made);
    leaveTo(`#/desk/client/${made.clientId}`);
  }
  page([
    lockedNote(access, save),
    form(submit, [grid(f), el("label", { class: "d-check d-formgrid__after" }, [invite, el("span", { text: "Email them an invitation to sign in now" })])], acts),
  ]);
}

export async function renderEditClient(id, alive) {
  const [access, d, login] = await Promise.all([mayAddClients(), loadClients(), loadClientLogin(id)]);
  if (!alive()) return;
  const client = d.clients.find((c) => c.id === id), home = client ? `#/desk/client/${id}` : LIST;
  const page = (title, children) => deskPage({ active: "clients", title, back: { href: home, label: client ? client.name : "Clients" } }, children);
  if (!d.ok || (login && login.failed)) return page("Edit client", [loadFailed(() => renderEditClient(id, alive))]);
  if (!client) return page("Client not found", [emptyState({ title: "This client is not on your list." })]);
  const was = { name: client.named ? client.name : "", email: login ? login.email : "" };
  let seen = [was.name]; // and what this form sent, whose answer may not have come
  const open = Boolean(login) && !login.joined;
  const f = fields(was, open ? "A new address is sent a new invitation." : "They have signed in, so only they can change this.");
  f.email.input.readOnly = !open;
  if (!login) f.email.node.hidden = true;
  const { save, acts, say } = savingParts("Save changes", home);

  async function submit(e) {
    e.preventDefault();
    say("");
    const res = clientRow(typedIn(f));
    if (!open || res.row.email === was.email.toLowerCase()) delete res.errors.email;
    if (!clean([[f, res]])) return;
    const renamed = res.row.name !== was.name, moved = open && res.row.email !== was.email.toLowerCase();
    if (!renamed && !moved) { say("Nothing has changed yet."); return; }
    const done = setButtonBusy(save, "Saving…");
    if (renamed) {
      const saving = renameClient(id, res.row.name, seen);
      seen = [...seen, res.row.name];
      const saved = await done.last(saving);
      if (!saved.ok) { if (!alive()) return; done(); say(saved.stale ? "This name has changed since you opened the page, so nothing was saved. Reload the page to see it." : "That was not saved. Check your connection and try again."); return; }
      was.name = res.row.name;
      seen = [was.name];
    }
    const sent = moved ? await done.last(inviteClient({ clientId: id, email: res.row.email })) : null;
    if (!alive()) return;
    if (sent && !sent.ok) {
      done();
      clean([[f, { errors: { email: `${refusalText(sent.reason)}${renamed ? " The name was saved." : ""}` } }]]);
      return;
    }
    if (sent) told(sent); else window.House.toast("Changes saved.");
    leaveTo(home);
  }
  page(`Edit ${client.name}`, [lockedNote(access, save), form(submit, [grid(f)], acts)]);
}
