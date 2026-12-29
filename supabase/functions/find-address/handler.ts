// find-address/handler.ts — turns a typed street address into the addresses the Census
// Bureau knows it as, each with its coordinates. The app needs the point for the flood
// map and the weather warnings, and the Census geocoder answers no browser directly.
//
// Nothing is stored and no table is read. What crosses to the Census Bureau is the typed
// address alone: not who asked, nor whose it is. Logs hold a cause, never an address.

export interface Match { address: string; state: string; lat: number; lng: number }

export interface Deps {
  /** Who the caller is, from their Authorization header and nothing else. */
  userClient: (authz: string) => Promise<{ data: { user?: { id?: string } | null } | null }>;
  fetch: typeof fetch;
  hasKeys: boolean;
  now?: () => number;
}

const CENSUS = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
export const ADDRESS_MAX = 200;
export const MATCHES_MAX = 5;
export const PER_MINUTE = 15; // for one person, on one running copy of the function
const TIMEOUT = 12_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const refuse = (reason: string) => json({ ok: false, reason });
// deno-lint-ignore no-explicit-any
const log = (where: string, e: any) => console.error(JSON.stringify({ where, status: e?.status ?? null, name: e?.name ?? null }));

// "1700 CONVENTION CENTER DR, MIAMI BEACH, FL, 33139" → "1700 Convention Center Dr, Miami Beach, FL 33139"
const COMPASS = /^(N|S|E|W|NE|NW|SE|SW)$/;
const ROAD = /^(SR|CR|US|FM|[A-Z]+\d[A-Z\d]*)$/; // state and county roads, "A1A"
const word = (w: string) => (COMPASS.test(w) || ROAD.test(w) ? w
  : w.toLowerCase().replace(/(^|[-'])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/'S$/, "'s"));
export function tidy(matched: string): string {
  const parts = matched.split(",").map((p) => p.trim()).filter(Boolean);
  const zip = /^\d{5}$/.test(parts[parts.length - 1] || "") ? parts.pop() : "";
  const state = parts.pop() || "";
  return [...parts.map((p) => p.split(/\s+/).map(word).join(" ")), [state, zip].filter(Boolean).join(" ")].join(", ");
}

// Only what is wanted, checked: the answer comes from outside.
// deno-lint-ignore no-explicit-any
export function matchesFrom(answer: any): Match[] | null {
  const list = answer?.result?.addressMatches;
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  // deno-lint-ignore no-explicit-any
  return list.flatMap((m: any) => {
    const lat = Number(m?.coordinates?.y), lng = Number(m?.coordinates?.x), state = m?.addressComponents?.state;
    if (typeof m?.matchedAddress !== "string" || !/^[A-Z]{2}$/.test(state) || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const address = tidy(m.matchedAddress).slice(0, ADDRESS_MAX);
    if (seen.has(address)) return [];
    seen.add(address);
    return [{ address, state, lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) }];
  }).slice(0, MATCHES_MAX);
}

const asked = new Map<string, number[]>();
function tooMany(user: string, now: number): boolean {
  const recent = (asked.get(user) || []).filter((t) => now - t < 60_000);
  if (recent.length >= PER_MINUTE) return true;
  if (asked.size > 500) asked.clear();
  asked.set(user, [...recent, now]);
  return false;
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!deps.hasKeys) { log("config", null); return refuse("unavailable"); }

  // A signed-in person, so this is not an open door to somebody else's service.
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz) return json({ error: "unauthorized" }, 401);
  const user = (await deps.userClient(authz)).data?.user?.id;
  if (!user) return json({ error: "unauthorized" }, 401);

  let body: { address?: unknown };
  try { body = await req.json(); } catch { return refuse("invalid"); }
  const address = typeof body?.address === "string" ? body.address.replace(/\s+/g, " ").trim() : "";
  if (address.length < 5 || address.length > ADDRESS_MAX) return refuse("invalid");
  if (tooMany(user, (deps.now || Date.now)())) return refuse("busy");

  const url = `${CENSUS}?${new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" })}`;
  // It drops a connection now and then, so a failure is tried once more.
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      const res = await deps.fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok) throw Object.assign(new Error("census"), { status: res.status });
      const matches = matchesFrom(await res.json());
      if (!matches) throw new Error("shape");
      return json({ ok: true, matches });
    } catch (e) { log("census", e); }
  }
  return refuse("unavailable");
}
