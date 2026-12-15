// Scope the alternate host module to the ESM wrapper's dynamic import.
const wrapper = new URL('../../dist/wasm/vdf.mjs', import.meta.url).href;
const provider = new URL('./crypto-provider.mjs', import.meta.url).href;

export function resolve(specifier, context, nextResolve) {
  if (specifier === 'crypto' && context.parentURL === wrapper) {
    return { url: provider, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
