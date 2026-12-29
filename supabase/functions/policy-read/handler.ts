// policy-read/handler.ts — a broker sends one policy PDF and gets back suggestions for
// the Record cover form, or for "Add a policy" when no policy is named. Nothing is
// stored: not the file, not the answer. The broker's own save is what records anything.
//
// The logic is here, with its collaborators injected, so Node can run it in tests;
// index.ts is the wiring (secrets, clients, the served coverage names).
import { SYSTEM, SYSTEM_NEW, question, readingFrom, schemaFor, type CoverDef } from "./prompt.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface Deps {
  /** Service role. ONLY for `policy_reads`, which its migration grants explicitly. */
  admin: Db;
  /** A client carrying the caller's own token: every record read, under RLS. */
  userDb: (authz: string) => Db;
  /** Who the caller is, from their Authorization header and nothing else. */
  userClient: (authz: string) => Promise<{ data: { user?: { id?: string } | null } | null }>;
  // deno-lint-ignore no-explicit-any
  anthropic: { messages: { create: (args: any, opts?: any) => Promise<any>; countTokens: (args: any, opts?: any) => Promise<{ input_tokens: number }> } };
  /** Every coverage parameter in the served list, or null when it cannot be read. */
  loadCovers: () => Promise<CoverDef[] | null>;
  hasKeys: boolean;
}

export const MODEL = "claude-opus-5-6";
export const HOURLY_CAP = 10;      // for one broker
export const DAILY_TOTAL_CAP = 40; // for everyone together
// The file as base64: 8 MB. js/desk/logic/policy-read.js states the same limit.
export const PDF_MAX = 8 * 1024 * 1024;
const BASE64_MAX = Math.ceil(PDF_MAX / 3) * 4;
// About 25 pages. A declarations page is a few; a whole policy booklet can be 150.
export const INPUT_TOKENS_MAX = 80_000;
export const MAX_TOKENS = 16_000;
const KEYS_MAX = 150;
// The platform cuts a request off at 150s; both calls together stay under it.
const COUNT_TIMEOUT = 20_000, READ_TIMEOUT = 115_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const refuse = (reason: string) => json({ ok: false, reason });

// A cause, never content: no file name, no words of the document, no record.
const log = (where: string, detail: Record<string, unknown>) => console.error(JSON.stringify({ where, ...detail }));
// deno-lint-ignore no-explicit-any
const cause = (e: any) => ({ status: e?.status ?? null, code: e?.code ?? null, name: e?.name ?? null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { admin, userDb, userClient, anthropic, loadCovers, hasKeys } = deps;
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasKeys) { log("config", { message: "a required secret is unset" }); return refuse("unavailable"); }

  // Before the body is read: a file is megabytes, and an unknown caller sends none.
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz) return json({ error: "unauthorized" }, 401);
  if (Number(req.headers.get("content-length") || 0) > BASE64_MAX + 20_000) return refuse("too_big");
  const staff = (await userClient(authz)).data?.user?.id;
  if (!staff) return json({ error: "unauthorized" }, 401);

  let body: { policyId?: unknown; keys?: unknown; pdf?: unknown };
  try { body = await req.json(); } catch { return refuse("invalid"); }
  const { policyId, keys, pdf } = body || {};
  // A policy not on file yet has no id, and no rows until its asset is known.
  const isNew = policyId === undefined;
  if (!isNew && (typeof policyId !== "string" || !UUID.test(policyId))) return refuse("invalid");
  if (!Array.isArray(keys) || (!keys.length && !isNew) || keys.length > KEYS_MAX) return refuse("invalid");
  if (typeof pdf !== "string") return refuse("invalid");
  if (pdf.length > BASE64_MAX) return refuse("too_big");
  // "%PDF-" at the start of the file, whatever its name says.
  if (!pdf.startsWith("JVBERi0")) return refuse("not_pdf");

  // The view shows a policy only to a broker of the client's own brokerage, past the
  // second sign-in step. No row: not theirs to read a document for. For a new policy it
  // is whoever may add one, which the published demo login may not.
  const db = userDb(authz);
  const { data: theirs, error: theirsErr } = isNew ? await db.rpc("may_add_clients")
    : await db.from("desk_policies").select("id").eq("id", policyId).maybeSingle();
  if (theirsErr) { log("policy", cause(theirsErr)); return refuse("unavailable"); }
  if (!theirs) return refuse("not_yours");

  // Names and descriptions come from the served list, never from the caller.
  const wanted = new Set(keys);
  const defs = ((keys.length ? await loadCovers() : null) || []).filter((d) => wanted.has(d.key));
  if (!defs.length && keys.length) { log("covers", { message: "the coverage list could not be read" }); return refuse("unavailable"); }

  // One row is reserved before anything can be billed, and handed back only when
  // nothing was. A count that cannot be read refuses.
  const { data: slot, error: slotErr } = await admin.from("policy_reads").insert({ staff }).select("id").single();
  if (slotErr || !slot) { log("reserve", cause(slotErr)); return refuse("unavailable"); }
  const releaseAnd = async (reason: string) => {
    const { error } = await admin.from("policy_reads").delete().eq("id", slot.id);
    if (error) log("release", { reason, ...cause(error) });
    return refuse(reason);
  };
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const count = () => admin.from("policy_reads").select("id", { count: "exact", head: true });
  const [mine, all] = await Promise.all([
    count().eq("staff", staff).gte("read_at", since(3600_000)),
    count().gte("read_at", since(86_400_000)),
  ]);
  if (mine.error || all.error || mine.count == null || all.count == null) {
    log("count", cause(mine.error || all.error));
    return await releaseAnd("unavailable");
  }
  if (mine.count > HOURLY_CAP) return await releaseAnd("hourly");
  if (all.count > DAILY_TOTAL_CAP) return await releaseAnd("daily");

  const ask = {
    model: MODEL,
    system: isNew ? SYSTEM_NEW : SYSTEM,
    messages: [{
      role: "user",
      content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
        { type: "text", text: question(defs) },
      ],
    }],
  };

  // Free, and it stops a whole policy booklet before it costs anything.
  try {
    const { input_tokens } = await anthropic.messages.countTokens(ask, { timeout: COUNT_TIMEOUT });
    if (input_tokens > INPUT_TOKENS_MAX) return await releaseAnd("too_long");
  } catch (e) {
    log("count_tokens", cause(e));
    // 400: a damaged or locked file, or more pages than the service takes.
    return await releaseAnd((e as { status?: number })?.status === 400 ? "unreadable" : "unavailable");
  }

  // deno-lint-ignore no-explicit-any
  let res: any;
  try {
    res = await anthropic.messages.create({
      ...ask, max_tokens: MAX_TOKENS,
      output_config: { effort: "medium", format: { type: "json_schema", schema: schemaFor(defs, isNew) } },
    }, { timeout: READ_TIMEOUT });
  } catch (e) {
    log("provider", cause(e));
    // A status means the request was turned down and nothing was billed. Without one
    // (a timeout) it may have been, so the reservation stays.
    const status = (e as { status?: number })?.status;
    if (status) return await releaseAnd(status === 400 ? "unreadable" : "unavailable");
    return refuse("incomplete");
  }
  const usage = { inputTokens: res.usage?.input_tokens ?? null, outputTokens: res.usage?.output_tokens ?? null };
  if (res.stop_reason !== "end_turn") {
    log("answer", { stage: "stop_reason", stopReason: res.stop_reason ?? null, ...usage });
    return refuse("incomplete");
  }
  // By type, never content[0]: the first block can be a thinking block.
  const raw = (res.content || []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  const reading = readingFrom(raw, defs, isNew);
  if (!reading) { log("answer", { stage: "shape", ...usage }); return refuse("incomplete"); }
  console.log(JSON.stringify({ where: "read", rows: reading.rows.length, asked: defs.length, ...usage }));
  return json({ ok: true, model: MODEL, ...reading });
}
