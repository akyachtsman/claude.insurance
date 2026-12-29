// client-invite/handler.ts — a broker adds a client: a login for their address, their
// records under the broker's own brokerage, and the invitation email when asked for.
// Or, for a client who has not signed in yet: sends the invitation again, to a
// corrected address when one is given.
//
// The logic is here, with its collaborators injected, so Node can run it in tests;
// index.ts is the wiring.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface Deps {
  /** Service role: the Auth admin API, and `add_client`, which only it may call. No table. */
  admin: Db;
  /** A client carrying the caller's own token: who may add, and whose client it is. */
  userDb: (authz: string) => Db;
  /** Who the caller is, from their Authorization header and nothing else. */
  userClient: (authz: string) => Promise<{ data: { user?: { id?: string } | null } | null }>;
  /** Where the invitation's link opens the app. */
  returnTo: string;
  hasKeys: boolean;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const refuse = (reason: string) => json({ ok: false, reason });

// A cause, never who: no name and no address.
// deno-lint-ignore no-explicit-any
const log = (where: string, e?: any) => console.error(JSON.stringify({ where, status: e?.status ?? null, code: e?.code ?? null, name: e?.name ?? null }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// js/desk/logic/client-form.js states the same two rules.
export const NAME_MAX = 120;
export const ADDRESS = /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/;
const address = (v: unknown) => {
  const email = typeof v === "string" ? v.trim().toLowerCase() : "";
  return email.length <= 254 && ADDRESS.test(email) ? email : "";
};
const taken = (e: { code?: string } | null) => e?.code === "email_exists";

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { admin, userDb, userClient, returnTo, hasKeys } = deps;
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasKeys) { log("config"); return refuse("unavailable"); }
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz) return json({ error: "unauthorized" }, 401);
  const staff = (await userClient(authz)).data?.user?.id;
  if (!staff) return json({ error: "unauthorized" }, 401);

  let body: { clientId?: unknown; name?: unknown; email?: unknown; invite?: unknown };
  try { body = (await req.json()) || {}; } catch { return refuse("invalid"); }

  // A broker past the second sign-in step, and not of the brokerage whose login is
  // published: without this anyone could send our email to any address.
  const db = userDb(authz);
  const may = await db.rpc("may_add_clients");
  if (may.error) { log("may", may.error); return refuse("unavailable"); }
  if (may.data !== true) return refuse("not_allowed");

  // → "" when the email went, or why not. An address with a working login needs none.
  const invite = async (email: string) => {
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: returnTo });
    if (!error) return "";
    if (taken(error)) return "has_login";
    log("invite", error);
    return error.status === 429 ? "too_many" : "not_sent";
  };

  if (body.clientId !== undefined) return await again();
  return await add();

  async function add() {
    const name = typeof body.name === "string" ? body.name.trim() : "", email = address(body.email);
    if (!name || name.length > NAME_MAX || !email || typeof body.invite !== "boolean") return refuse("invalid");
    // A login may be there already: an earlier try that stopped halfway, or a person
    // another client lets view their records. add_client decides whether it is free.
    // `added_by` is for the server to read: nobody can change it on their own login.
    const made = await admin.auth.admin.createUser({ email, email_confirm: false, app_metadata: { added_by: staff } });
    if (made.error && !taken(made.error)) { log("login", made.error); return refuse("unavailable"); }
    const { data, error } = await admin.rpc("add_client", { p_broker: staff, p_email: email, p_name: name });
    if (error) { log("add_client", error); return refuse("unavailable"); }
    if (!data) {
      // Already this broker's client, as after a try whose answer was lost: which one.
      const { data: mine, error: unread } = await db.from("desk_client_logins").select("id").eq("email", email).maybeSingle();
      if (unread) { log("client", unread); return refuse("unavailable"); }
      return mine ? json({ ok: false, reason: "already", clientId: mine.id }) : refuse("taken");
    }
    const unsent = body.invite ? await invite(email) : "not_asked";
    return json({ ok: true, clientId: data.id, invited: !unsent, unsent });
  }

  async function again() {
    const { clientId } = body;
    if (typeof clientId !== "string" || !UUID.test(clientId)) return refuse("invalid");
    // The view shows a broker their own brokerage's clients only.
    const { data: login, error } = await db.from("desk_client_logins").select("email, joined").eq("id", clientId).maybeSingle();
    if (error) { log("client", error); return refuse("unavailable"); }
    if (!login) return refuse("not_yours");
    // From here on the login is the client's, and only they change it.
    if (login.joined) return refuse("joined");
    let email = login.email;
    if (body.email !== undefined) {
      const next = address(body.email);
      if (!next) return refuse("invalid");
      if (next !== email.toLowerCase()) {
        // Somebody opened the emailed link: the login is proven to be the old address's, and
        // moving it would carry that proof to an address nobody has shown is theirs.
        const now = await admin.auth.admin.getUserById(clientId);
        if (now.error || !now.data?.user) { log("login", now.error); return refuse("unavailable"); }
        if (now.data.user.email_confirmed_at) return refuse("joined");
        const moved = await admin.auth.admin.updateUserById(clientId, { email: next });
        if (moved.error) {
          if (taken(moved.error)) return refuse("taken");
          log("address", moved.error);
          return refuse("not_moved"); // Auth answers an address in use with a plain 500 here
        }
        // Moving a login cancels every link sent before. One opened between the check above and
        // the move has already proven the old address, so the login goes back to it.
        if (moved.data?.user?.email_confirmed_at) {
          const back = await admin.auth.admin.updateUserById(clientId, { email });
          if (back.error) log("address_back", back.error);
          return refuse("joined");
        }
        email = next;
      }
    }
    const unsent = await invite(email);
    return json({ ok: true, clientId, invited: !unsent, unsent });
  }
}
