const MAP = { '@forge/kvs': new URL('./kvs.mjs', import.meta.url).href, '@forge/api': new URL('./api.mjs', import.meta.url).href };
export async function resolve(specifier, context, next) {
  if (MAP[specifier]) return { url: MAP[specifier], shortCircuit: true };
  return next(specifier, context);
}
