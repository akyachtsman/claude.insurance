// notify-lead: emails the broker about leads nobody has been told of yet. Called by the
// visitor's page (submitLead in js/supabase.js) once a lead is saved.
//
// The caller is anyone, so it is asked for nothing and told nothing: the body is never
// read, and the answer is the same whether an email went out or not. The database picks
// the leads, each once, and holds the limit on how many emails a day can cause
// (claim_new_leads). The service key is used for that function, new_leads_waiting and
// lead_broker_emails only.
//
// It needs migrations 20261229015306 and 20261229215635. Without them every call logs a failure and sends nothing.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.2";
import { resolveSupabaseKey } from "../help-ask/handler.ts";
import { sendEach } from "../notify-enhancement/emails.ts";
import { shell } from "../notify-enhancement/frame.ts";
import { mailer, sendEmail } from "../notify-enhancement/mail.ts";
import { announceLeads, type Lead } from "./email.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SECRET = resolveSupabaseKey(Deno.env.get("SUPABASE_SECRET_KEYS"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
if (!SUPABASE_URL || SECRET.source === "none") throw new Error("notify-lead: no project URL or secret API key is set");
const db = createClient(SUPABASE_URL, SECRET.key, { auth: { persistSession: false } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const log = (entry: Record<string, unknown>) => console.error(JSON.stringify({ where: "notify_lead", ...entry }));

async function rpc<T>(name: string): Promise<T> {
  const { data, error } = await db.rpc(name);
  if (error) throw new Error(`${name}: ${error.code}`);
  return data as T;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("method not allowed", { status: 405, headers: CORS });
  try {
    if (!mailer) log({ reason: "no_mailbox" });
    else {
      const { leads, reason } = await announceLeads({
        waiting: () => rpc<boolean>("new_leads_waiting"),
        recipients: async () => await rpc<string[] | null>("lead_broker_emails") ?? [],
        mailboxReady: () => mailer!.verify().then(() => true, () => false),
        claim: () => rpc<Lead[]>("claim_new_leads"),
        send: (to, email) => sendEach(to, (one) => sendEmail(one, email.subject, shell(email.title, email.lines))),
      });
      // Counts and causes only, never who.
      if (leads || reason) log({ leads, reason });
    }
  } catch (e) {
    log({ message: e instanceof Error ? e.message : String(e) });
  }
  return Response.json({ ok: true }, { headers: CORS });
});
