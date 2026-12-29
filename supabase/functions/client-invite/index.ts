// client-invite — the wiring for handler.ts: keys and clients. Deployed by
// functions-deploy.yml with verify_jwt pinned on in config.toml.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.2";
import { resolveSupabaseKey } from "../help-ask/handler.ts";
import { handle } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = resolveSupabaseKey(Deno.env.get("SUPABASE_SECRET_KEYS"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")).key;
const ANON_KEY = resolveSupabaseKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"), Deno.env.get("SUPABASE_ANON_KEY")).key;
const APP_URL = Deno.env.get("APP_URL") ?? "https://akyachtsman.github.io/claude.insurance";
const HAS_KEYS = Boolean(SUPABASE_URL && SERVICE_KEY && ANON_KEY);

const callerClient = (authz: string) =>
  createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authz } }, auth: { persistSession: false } });
// createClient throws on an empty key, before the handler could answer.
const admin = HAS_KEYS ? createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } }) : null;

Deno.serve((req: Request) => handle(req, {
  admin,
  userDb: callerClient,
  userClient: (authz) => callerClient(authz).auth.getUser(),
  // The same address the password reset returns to.
  returnTo: `${APP_URL.replace(/\/+$/, "")}/`,
  hasKeys: HAS_KEYS,
}));
