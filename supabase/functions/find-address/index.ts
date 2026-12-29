// find-address — the wiring for handler.ts. Deployed by functions-deploy.yml with
// verify_jwt pinned on in config.toml. It holds no service key and reads no table.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2.117.2";
import { resolveSupabaseKey } from "../help-ask/handler.ts";
import { handle } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = resolveSupabaseKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"), Deno.env.get("SUPABASE_ANON_KEY")).key;

Deno.serve((req: Request) => handle(req, {
  userClient: (authz) => createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authz } }, auth: { persistSession: false } }).auth.getUser(),
  fetch,
  hasKeys: Boolean(SUPABASE_URL && ANON_KEY),
}));
