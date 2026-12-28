// notify-renewal: emails each client whose policy renews soon, on the days they chose on
// the Account page. Started once a day by .github/workflows/renewal-reminders.yml.
//
// It takes no user's login. The caller is that workflow, which proves itself with the
// token GitHub signs for each run, so no secret is stored for it. The gateway cannot read
// such a token, so supabase/config.toml pins `verify_jwt = false` and the check is here,
// before anything else runs.
//
// It reads no table. The database decides who is due and records each reminder before it
// is sent (renewal_reminder_clients, claim_renewal_reminders); the service key is used for
// those two and for the Auth admin API, which holds the email addresses.
//
// It needs migration 20261227195119. Without it every run answers 500 and sends nothing.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.3.1";
import { resolveSupabaseKey } from "../help-ask/handler.ts";
import { isReservedAddress } from "../notify-enhancement/emails.ts";
import { shell } from "../notify-enhancement/frame.ts";
import { mailer, sendEmail } from "../notify-enhancement/mail.ts";
import { AUDIENCE, isOurJob, type Renewal, sendReminders } from "./reminders.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SECRET = resolveSupabaseKey(
  Deno.env.get("SUPABASE_SECRET_KEYS"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
);
if (!SUPABASE_URL || SECRET.source === "none") throw new Error("notify-renewal: no project URL or secret API key is set");
const db = createClient(SUPABASE_URL, SECRET.key, { auth: { persistSession: false } });

const ISSUER = "https://token.actions.githubusercontent.com";
const githubKeys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

// The platform stops a run at 150 seconds. One client takes a few at most.
const TIME_LIMIT_MS = 100_000;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const log = (entry: Record<string, unknown>) => console.error(JSON.stringify(entry));

async function isDailyJob(req: Request): Promise<boolean> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, githubKeys, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["RS256"] });
    return isOurJob(payload);
  } catch (e) {
    log({ where: "job_token", code: (e as { code?: string }).code ?? null });
    return false;
  }
}

Deno.serve(async (req: Request) => {
  // Nothing in a browser calls this; the deploy's smoke test does, to see that it started.
  if (req.method === "OPTIONS") return new Response("ok");
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!await isDailyJob(req)) return json({ error: "unauthorized" }, 401);
  if (!mailer) return json({ error: "no_provider_key" }, 503);

  const started = Date.now();
  try {
    const total = await sendReminders({
      async dueClients() {
        const { data, error } = await db.rpc("renewal_reminder_clients");
        if (error) throw new Error(`renewal_reminder_clients: ${error.code}`);
        return data as string[];
      },
      async mailboxReady() {
        try {
          await mailer!.verify();
          return true;
        } catch (e) {
          const { responseCode, code } = e as { responseCode?: number; code?: string };
          log({ where: "mailbox", reason: `provider_${responseCode ?? code ?? "error"}` });
          return false;
        }
      },
      async lookUp(client) {
        const { data, error } = await db.auth.admin.getUserById(client);
        if (error) throw new Error(`getUserById: ${error.code ?? error.status}`);
        return { email: data.user?.email ?? "", name: data.user?.user_metadata?.full_name ?? "" };
      },
      canReceive: (email) => email.trim() !== "" && !isReservedAddress(email),
      async claim(client) {
        const { data, error } = await db.rpc("claim_renewal_reminders", { p_client: client });
        if (error) throw new Error(`claim_renewal_reminders: ${error.code}`);
        return data as Renewal[];
      },
      send: (to, email) => sendEmail(to, email.subject, shell(email.title, email.lines)),
      outOfTime: () => Date.now() - started > TIME_LIMIT_MS,
      log,
    });
    console.log(JSON.stringify({ where: "renewal_run", ...total }));
    // The job's log is public, so it learns only whether the run finished.
    return total.failed || total.left ? json({ error: "incomplete" }, 502) : json({ ok: true });
  } catch (e) {
    log({ where: "renewal_run", message: e instanceof Error ? e.message : String(e) });
    return json({ error: "failed" }, 500);
  }
});
