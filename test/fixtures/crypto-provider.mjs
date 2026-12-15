// The same module can expose a direct API or a default export.
export { getRandomValues } from 'node:crypto';
let provider;
export { provider as default };
export function setDefault(value) {
  provider = value;
}
