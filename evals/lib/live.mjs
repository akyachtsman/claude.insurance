// evals/lib/live.mjs — reaching the deployed app the way a browser does: sign in with one
// of the published demo logins (.main/TESTING.md) and call a function. Nothing here holds
// a secret: the key below is the site's publishable one, and the demo password is read from
// js/supabase.js, so a change there is a change here.
import { readFileSync } from "node:fs";
export const URL_ = "https://bdsegmjcgfmgzuxwiplj.supabase.co";
export const PUBLISHABLE = "sb_publishable_38rZb9UyalhHQ8rFyr-77A_2NXk2bht";
const DEMO_PASSWORD = readFileSync(new URL("../../js/supabase.js", import.meta.url), "utf8").match(/DEMO_CREDENTIAL = \{[^}]*password: "([^"]+)"/)?.[1];

const tokens = new Map();
/** A session for `user`, `broker` or `underwriter`, signed in once and kept. */
export async function signIn(name) {
  const had = tokens.get(name);
  if (had && had.until > Date.now() + 120_000) return had;
  const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: PUBLISHABLE, "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${name}@example.com`, password: DEMO_PASSWORD }),
  });
  if (!res.ok) throw new Error(`sign-in as ${name} failed: ${res.status}`);
  const j = await res.json();
  const s = { token: j.access_token, id: j.user.id, until: Date.now() + j.expires_in * 1000 };
  tokens.set(name, s);
  return s;
}

/** Call a deployed function as that login. Returns { status, body, ms }. */
export async function callFunction(name, slug, payload, timeoutMs = 150_000) {
  const s = await signIn(name), started = Date.now();
  const res = await fetch(`${URL_}/functions/v1/${slug}`, {
    method: "POST", headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs),
  });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON: a gateway page */ }
  return { status: res.status, body, ms: Date.now() - started };
}

/** A read-only client over the REST API, as that login, shaped like the calls the handlers
 *  make. It lets the handler build its prompt locally from the same rows the deployed one
 *  reads, so a test can see what the model was shown without the function reporting it. */
export async function restDb(name) {
  const s = await signIn(name);
  const from = (table) => {
    const params = new URLSearchParams();
    let cols = "*";
    const run = async () => {
      params.set("select", cols);
      const res = await fetch(`${URL_}/rest/v1/${table}?${params}`, { headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${s.token}` } });
      if (!res.ok) return { data: null, error: { message: `${table}: ${res.status}` }, count: null };
      const data = await res.json();
      return { data, error: null, count: data.length };
    };
    const chain = {
      select(c) { cols = c.replace(/\s+/g, ""); return chain; },
      eq(c, v) { params.append(c, `eq.${v}`); return chain; },
      in(c, v) { params.append(c, `in.(${v.map((x) => `"${x}"`).join(",")})`); return chain; },
      maybeSingle: async () => { const r = await run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (res, rej) => run().then(res, rej),
    };
    return chain;
  };
  return { from, owner: s.id };
}
