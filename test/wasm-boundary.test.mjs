import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { loadEntry } from './fixtures/wasm.mjs';

for (const name of ['CommonJS', 'ESM']) {
  const { api, wasm } = await loadEntry(name);
  const challenge = Buffer.from([0xaa]);
  let proof;

  describe(name + ' WASM arguments and cleanup', () => {
    before(async () => {
      proof = await api.solveWesolowski(challenge, 500n, 40);
    });

    test('passes exact subarray bytes and both halves of a uint64 difficulty', async t => {
      const input = Uint8Array.of(0xff, 1, 2, 3, 4, 5, 0xff);
      const instance = wasm.current;
      const read = (ptr, len) => Array.from(instance.HEAPU8.subarray(ptr, ptr + len));
      let args;
      t.mock.method(instance, '_vdf_verify_wesolowski', (ptr, len, lo, hi, proofPtr, proofLen, bits) => {
        args = { challenge: read(ptr, len), proof: read(proofPtr, proofLen), lo, hi, bits };
        return 1;
      });
      const ok = await api.verifyWesolowski(input.subarray(1, 3), 0xfedcba9876543210n, input.subarray(3, 6), 2048);
      assert.equal(ok, true);
      assert.deepEqual(args, { challenge: [1, 2], proof: [3, 4, 5], lo: 0x76543210, hi: 0xfedcba98, bits: 2048 });
    });

    test('frees the challenge when the proof cannot be converted to bytes', async t => {
      const instance = wasm.current;
      const alloc = t.mock.method(instance, '_vdf_alloc');
      const free = t.mock.method(instance, '_vdf_dealloc');
      await assert.rejects(api.verifyWesolowski(challenge, 500n, null, 40), TypeError);
      assert.equal(alloc.mock.callCount(), 1);
      assert.equal(free.mock.callCount(), 1);
      assert.deepEqual(free.mock.calls[0].arguments, [alloc.mock.calls[0].result, challenge.length]);
      assert.equal(await api.verifyWesolowski(challenge, 500n, proof, 40), true);
      assert.equal(wasm.current, instance);
    });

    test('reports an empty error by code and frees both buffers in reverse order', async t => {
      const instance = wasm.current;
      const alloc = t.mock.method(instance, '_vdf_alloc');
      const free = t.mock.method(instance, '_vdf_dealloc');
      t.mock.method(instance, '_vdf_verify_wesolowski', () => -7, { times: 1 });
      t.mock.method(instance, '_vdf_last_error_len', () => 0, { times: 1 });
      await assert.rejects(api.verifyWesolowski(challenge, 500n, proof, 40), /VDF call failed with code -7/);
      assert.equal(alloc.mock.callCount(), 2);
      assert.deepEqual(free.mock.calls.map(call => call.arguments), [
        [alloc.mock.calls[1].result, proof.length],
        [alloc.mock.calls[0].result, challenge.length],
      ]);
      assert.equal(await api.verifyWesolowski(challenge, 500n, proof, 40), true);
      assert.equal(wasm.current, instance);
    });
  });
}
