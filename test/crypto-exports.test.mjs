import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createRequire, register } from 'node:module';
import { test } from 'node:test';
import * as provider from './fixtures/crypto-provider.mjs';
import { loadEntry } from './fixtures/wasm.mjs';

const require = createRequire(import.meta.url);
register('./fixtures/crypto-loader.mjs', import.meta.url);

for (const name of ['CommonJS', 'ESM']) {
  const { api, wasm } = await loadEntry(name);

  test(name + ' recognizes portable crypto export layouts', async t => {
    const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const original = require.cache.crypto;
    t.after(() => {
      if (crypto) Object.defineProperty(globalThis, 'crypto', crypto);
      else delete globalThis.crypto;
      if (original) require.cache.crypto = original;
      else delete require.cache.crypto;
      provider.setDefault(undefined);
    });

    require.cache.crypto = { loaded: true, exports: provider };
    // Stop after crypto setup so each layout gets a fresh initialization.
    const stop = new Error('stop before WASM startup');
    t.mock.method(wasm, 'create', () => { throw stop; });
    async function initialize(defaultExport) {
      delete globalThis.crypto;
      provider.setDefault(defaultExport);
      await assert.rejects(api.solveWesolowski(Buffer.from([0xaa]), 500n, 40), err => err === stop);
      return globalThis.crypto;
    }

    assert.equal(await initialize({ webcrypto }), webcrypto);
    assert.equal(await initialize(webcrypto), webcrypto);
    assert.equal(await initialize(undefined), provider);
    const fallback = await initialize({ randomFillSync: view => view.fill(42) });
    const view = new Uint8Array(4);
    assert.equal(fallback.getRandomValues(view), view);
    assert.deepEqual([...view], [42, 42, 42, 42]);
  });
}
