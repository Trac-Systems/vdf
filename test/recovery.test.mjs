import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Keep real proof generation and verification. Only the selected WASM export
// fails, so a successful follow-up call has to use a fresh instance.
const require = createRequire(import.meta.url);
const factoryPath = require.resolve('../dist/wasm/internal/vdf-wasm.js');
const createWasm = require(factoryPath);
const original = require.cache[factoryPath];
let current;
let loads = 0;
let failLoad = false;
const loadError = new Error('simulated WASM initialization failure');
async function createTestWasm(options) {
  loads++;
  if (failLoad) throw loadError;
  current = await createWasm(options);
  return current;
}

let cjs, esm;
try {
  require.cache[factoryPath] = { filename: factoryPath, loaded: true, exports: createTestWasm };
  cjs = require('../dist/wasm/vdf.js');
  esm = await import('../dist/wasm/vdf.mjs');
} finally {
  require.cache[factoryPath] = original;
}

for (const [name, api] of [['CommonJS', cjs], ['ESM', esm]]) {
  const challenge = Buffer.from([0xaa]);
  const solve = options => api.solveWesolowski(challenge, 500n, 40, options);
  const before = loads;
  const proof = await solve();
  assert.equal(loads, before + 1, 'the entrypoint uses the instrumented factory');
  const verify = () => api.verifyWesolowski(challenge, 500n, proof, 40);
  assert.equal(await verify(), true);
  const initialLoads = loads;
  assert.equal(await api.verifyWesolowski(challenge, 501n, proof, 40), false);
  await assert.rejects(api.verifyWesolowski(challenge, 500n, proof, -1), /discriminant/);
  const observerError = new Error('observer failed');
  await assert.rejects(solve({ onProgress() { throw observerError; } }), error => error === observerError);
  assert.equal(await verify(), true);
  assert.equal(loads, initialLoads, 'normal rejection and observer errors keep the healthy instance');

  const trap = new WebAssembly.RuntimeError('simulated WASM trap');
  const failed = current;
  let attempts = 0;
  let cleanups = 0;
  failed._vdf_dealloc = () => { cleanups++; };
  failed._vdf_verify_wesolowski = () => { attempts++; throw trap; };
  // Both calls start while the old instance is still cached.
  const [first, queued] = await Promise.allSettled([verify(), verify()]);
  assert.equal(first.reason, trap, 'the failing request keeps its original error');
  assert.deepEqual(queued, { status: 'fulfilled', value: true }, 'a queued valid proof still verifies');
  assert.equal(attempts, 1, 'no call reuses the trapped verifier');
  assert.equal(cleanups, 0, 'cleanup does not call into a trapped instance');
  assert.notEqual(current, failed);
  assert.equal(await verify(), true);
  assert.deepEqual(await solve(), proof);
  assert.equal(loads, initialLoads + 1, 'solve and verify share one replacement');

  current._vdf_solve_wesolowski = () => { throw trap; };
  await assert.rejects(solve(), error => error === trap);
  failLoad = true;
  await assert.rejects(verify(), error => error === loadError);
  failLoad = false;
  assert.deepEqual(await Promise.all([verify(), verify()]), [true, true]);
  assert.equal(loads, initialLoads + 3, 'a failed initialization can be retried once by concurrent callers');
  console.log(`${name}: WASM recovery passed`);
}
