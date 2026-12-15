import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const factoryPath = require.resolve('../../dist/wasm/internal/vdf-wasm.js');
const createWasm = require(factoryPath);

// Load each entrypoint once per test file. Its factory keeps its own counters
// and real WASM instance. No test hooks are needed in the published API.
export async function loadEntry(format) {
  const wasm = { loads: 0, current: null, create: createWasm };
  async function createTestWasm(options) {
    wasm.loads++;
    wasm.current = await wasm.create(options);
    return wasm.current;
  }

  const original = require.cache[factoryPath];
  try {
    require.cache[factoryPath] = { filename: factoryPath, loaded: true, exports: createTestWasm };
    const api = format === 'CommonJS'
      ? require('../../dist/wasm/vdf.js')
      : await import('../../dist/wasm/vdf.mjs');
    return { api, wasm };
  } finally {
    require.cache[factoryPath] = original;
  }
}
