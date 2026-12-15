import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { loadEntry } from './fixtures/wasm.mjs';

function hide(t, object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, { value: undefined, configurable: true, writable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(object, key, descriptor);
    else delete object[key];
  });
}

for (const name of ['CommonJS', 'ESM']) {
  const { api, wasm } = await loadEntry(name);

  test(name + ' restores crypto for both initial and retried WASM startup', async t => {
    hide(t, globalThis, 'crypto');
    const challenge = Buffer.from([0xaa]);
    const solve = () => api.solveWesolowski(challenge, 500n, 40);
    const error = new Error('simulated startup failure');
    t.mock.method(wasm, 'create', async () => { throw error; }, { times: 1 });
    await assert.rejects(solve(), err => err === error);
    assert.equal(globalThis.crypto, webcrypto);

    // Hosts without Web Crypto can provide randomFillSync instead.
    globalThis.crypto = undefined;
    hide(t, webcrypto, 'getRandomValues');
    const proof = await solve();
    const bytes = new Uint8Array(32);
    assert.equal(globalThis.crypto.getRandomValues(bytes), bytes);
    assert.equal(await api.verifyWesolowski(challenge, 500n, proof, 40), true);
  });
}
