// evals/lib/fakedb.mjs — a small in-memory stand-in for the database client, shaped like
// the calls the two functions make. Each case gets its own, so the spend caps inside the
// functions never see another case's rows.
export function fakeDb(tables) {
  let seq = 0;
  const from = (table) => {
    const q = { filters: [], order: null, range: null, inserted: null, del: false, head: false };
    const rows = () => {
      let r = (tables[table] ?? []).filter((row) => q.filters.every(([op, col, val]) =>
        op === "eq" ? row[col] === val
          : op === "neq" ? row[col] !== val
          : op === "in" ? val.includes(row[col])
          : op === "gte" ? String(row[col]) >= String(val)
          : op === "lt" ? String(row[col]) < String(val)
          : (() => { throw new Error(`fakeDb: no ${op}`); })()));
      if (q.order) r = [...r].sort((a, b) => String(a[q.order]).localeCompare(String(b[q.order])));
      if (q.range) r = r.slice(q.range[0], q.range[1] + 1);
      return r;
    };
    const settle = () => {
      if (q.del) {
        const gone = new Set(rows());
        tables[table] = (tables[table] ?? []).filter((r) => !gone.has(r));
        return { data: null, error: null, count: null };
      }
      const r = q.inserted ? [q.inserted] : rows();
      return { data: q.head ? null : r, error: null, count: r.length };
    };
    const chain = {
      select(_cols, o = {}) { q.head = Boolean(o.head); return chain; },
      eq(c, v) { q.filters.push(["eq", c, v]); return chain; },
      neq(c, v) { q.filters.push(["neq", c, v]); return chain; },
      in(c, v) { q.filters.push(["in", c, v]); return chain; },
      gte(c, v) { q.filters.push(["gte", c, v]); return chain; },
      lt(c, v) { q.filters.push(["lt", c, v]); return chain; },
      order(c) { q.order = c; return chain; },
      range(a, b) { q.range = [a, b]; return chain; },
      insert(row) {
        const now = new Date().toISOString();
        q.inserted = { id: `row-${++seq}`, asked_at: now, read_at: now, ...row };
        (tables[table] ??= []).push(q.inserted);
        return chain;
      },
      delete() { q.del = true; return chain; },
      maybeSingle: async () => { const s = settle(); return { data: s.data?.[0] ?? null, error: null }; },
      single: async () => { const s = settle(); return { data: s.data?.[0] ?? null, error: null }; },
      then: (res, rej) => Promise.resolve(settle()).then(res, rej),
    };
    return chain;
  };
  return { from, tables };
}
