// policy-read — the wiring for handler.ts: secrets, clients and the served coverage
// names. Deployed by functions-deploy.yml with verify_jwt pinned on in config.toml.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.2";
import Anthropic from "npm:@anthropic-ai/sdk@0.131.0";
import { resolveSupabaseKey } from "../help-ask/handler.ts";
import { handle } from "./handler.ts";
import type { CoverDef } from "./prompt.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = resolveSupabaseKey(Deno.env.get("SUPABASE_SECRET_KEYS"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")).key;
const ANON_KEY = resolveSupabaseKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"), Deno.env.get("SUPABASE_ANON_KEY")).key;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const APP_URL = Deno.env.get("APP_URL") ?? "https://akyachtsman.github.io/claude.insurance";
const HAS_KEYS = Boolean(SUPABASE_URL && SERVICE_KEY && ANON_KEY && ANTHROPIC_API_KEY);

let covers: CoverDef[] | null = null;
async function loadCovers(): Promise<CoverDef[] | null> {
  if (covers?.length) return covers;
  try {
    const res = await fetch(`${APP_URL}/content/coverage-parameters.json`, {
      headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    covers = (Object.values(await res.json()).filter(Array.isArray) as CoverDef[][]).flat().filter((d) => d && d.key && d.name);
    return covers;
  } catch {
    return null;
  }
}

const callerClient = (authz: string) =>
  createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authz } }, auth: { persistSession: false } });
// Built only when every key is there: createClient throws on an empty one, before the
// handler could answer.
const admin = HAS_KEYS ? createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } }) : null;

Deno.serve((req: Request) => handle(req, {
  admin,
  userDb: callerClient,
  userClient: (authz) => callerClient(authz).auth.getUser(),
  // No retries: one reservation, one billable call.
  anthropic: new Anthropic({ apiKey: ANTHROPIC_API_KEY, maxRetries: 0 }),
  loadCovers,
  hasKeys: HAS_KEYS,
}));
