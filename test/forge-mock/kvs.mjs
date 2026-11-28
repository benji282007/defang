// In-memory stand-in for @forge/kvs, including FAIL_IF_EXISTS and prefix queries with cursors.
export const store = new Map();
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const kvs = {
  async get(k) { return clone(store.get(k)); },
  async set(k, v, opts) {
    if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && store.has(k)) throw new Error('KEY_ALREADY_EXISTS');
    if (Buffer.byteLength(JSON.stringify(v)) > 240 * 1024) throw new Error('VALUE_TOO_LARGE');
    store.set(k, clone(v));
  },
  async delete(k) { store.delete(k); },
  query() {
    const q = { prefix: '', n: 10, from: 0 };
    const api = {
      where(_f, c) { q.prefix = c.prefix; return api; },
      limit(n) { q.n = n; return api; },
      cursor(c) { q.from = Number(c); return api; },
      async getMany() {
        const keys = [...store.keys()].filter((k) => k.startsWith(q.prefix)).sort();
        const page = keys.slice(q.from, q.from + q.n);
        return { results: page.map((key) => ({ key, value: clone(store.get(key)) })), nextCursor: q.from + q.n < keys.length ? String(q.from + q.n) : undefined };
      },
    };
    return api;
  },
};
export const WhereConditions = { beginsWith: (prefix) => ({ prefix }) };
