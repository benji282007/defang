// In-memory stand-in for @forge/api: requests go to globalThis.__fakeAtlassian(method, path, body, as).
export const route = (strings, ...vals) => strings.reduce((s, x, i) => s + x + (i < vals.length ? encodeURIComponent(String(vals[i])) : ''), '');
const client = (as) => {
  const req = async (path, opts = {}) => {
    const r = await globalThis.__fakeAtlassian(opts.method || 'GET', path, opts.body ? JSON.parse(opts.body) : undefined, as);
    const status = r?.status || (r === undefined ? 204 : 200);
    const text = r?.status ? JSON.stringify(r.body ?? {}) : r === undefined ? '' : JSON.stringify(r);
    return { status, ok: status < 400, headers: { get: () => null }, text: async () => text };
  };
  return { requestJira: req, requestConfluence: req };
};
export const asApp = () => client('app');
export const asUser = () => client('user');
export default { asApp, asUser, route };
