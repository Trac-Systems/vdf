import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { loadEntry } from './fixtures/wasm.mjs';

for (const name of ['CommonJS', 'ESM']) {
  const { api, wasm } = await loadEntry(name);
  const challenge = Buffer.from([0xaa]);
  const solve = options => api.solveWesolowski(challenge, 500n, 40, options);
  let proof;
  const verify = () => api.verifyWesolowski(challenge, 500n, proof, 40);

  describe(name + ' WASM recovery', () => {
    before(async () => {
      proof = await solve();
      assert.equal(wasm.loads, 1, 'the entrypoint uses the instrumented factory');
      assert.equal(await verify(), true);
    });

    test('invalid proofs, parameter errors and observer errors keep the healthy instance', async () => {
      const initialLoads = wasm.loads;
      assert.equal(await api.verifyWesolowski(challenge, 501n, proof, 40), false);
      await assert.rejects(api.verifyWesolowski(challenge, 500n, proof, -1), /discriminant/);
      const observerError = new Error('observer failed');
      await assert.rejects(solve({ onProgress() { throw observerError; } }), error => error === observerError);
      assert.equal(await verify(), true);
      assert.equal(wasm.loads, initialLoads);
    });

    test('a valid 2048-bit proof verifies again after a simulated verifier trap', async () => {
      const valid = await api.solveWesolowski(challenge, 513n, 2048);
      const verifyLarge = () => api.verifyWesolowski(challenge, 513n, valid, 2048);
      assert.equal(await verifyLarge(), true);

      const initialLoads = wasm.loads;
      const failed = wasm.current;
      const trap = new WebAssembly.RuntimeError('simulated verifier trap');
      let attempts = 0;
      let cleanups = 0;
      failed._vdf_dealloc = () => { cleanups++; };
      failed._vdf_verify_wesolowski = () => { attempts++; throw trap; };
      // Both calls start while the old instance is still cached.
      const [first, queued] = await Promise.allSettled([verifyLarge(), verifyLarge()]);
      assert.equal(first.reason, trap, 'the caller sees the original error');
      assert.deepEqual(queued, { status: 'fulfilled', value: true });
      assert.equal(attempts, 1, 'the failed operation is never retried');
      assert.equal(cleanups, 0, 'cleanup does not call into a trapped instance');
      assert.notEqual(wasm.current, failed);
      assert.equal(await verify(), true);
      assert.deepEqual(await solve(), proof);
      assert.equal(wasm.loads, initialLoads + 1);
    });

    test('queued solves and verifications share a single replacement after each trap', async () => {
      for (let round = 0; round < 3; round++) {
        const initialLoads = wasm.loads;
        const trap = new WebAssembly.RuntimeError('simulated solver trap');
        wasm.current._vdf_solve_wesolowski = () => { throw trap; };
        const [failed, ...queued] = await Promise.allSettled([solve(), verify(), solve(), solve(), verify()]);
        assert.equal(failed.reason, trap);
        assert.deepEqual(queued, [true, proof, proof, true].map(value => ({ status: 'fulfilled', value })));
        assert.equal(wasm.loads, initialLoads + 1);
      }
    });

    test('all waiters see the same initialization failure and the next call can recover', async t => {
      const trap = new WebAssembly.RuntimeError('simulated solver trap');
      wasm.current._vdf_solve_wesolowski = () => { throw trap; };
      await assert.rejects(solve(), error => error === trap);

      const initialLoads = wasm.loads;
      const loadError = new Error('simulated WASM initialization failure');
      t.mock.method(wasm, 'create', async () => { throw loadError; }, { times: 1 });
      const waiters = await Promise.allSettled([verify(), solve(), verify()]);
      for (const waiter of waiters) assert.equal(waiter.reason, loadError);
      assert.equal(wasm.loads, initialLoads + 1);
      assert.deepEqual(await Promise.all([verify(), solve()]), [true, proof]);
      assert.equal(wasm.loads, initialLoads + 2);
    });

    for (const [phase, method, operation] of [
      ['allocation', '_vdf_alloc', verify],
      ['deallocation', '_vdf_dealloc', verify],
      ['result read', '_vdf_last_result_ptr', solve],
      ['error read', '_vdf_last_error_ptr', () => api.verifyWesolowski(challenge, 500n, proof, -1)],
      ['progress reporting', '_vdf_solve_wesolowski_with_progress', () => solve({ onProgress() {} })],
    ]) {
      test('recovers after a trap during ' + phase, async () => {
        const failed = wasm.current;
        const initialLoads = wasm.loads;
        const trap = new WebAssembly.RuntimeError('simulated ' + phase + ' trap');
        failed[method] = () => { throw trap; };
        await assert.rejects(operation(), error => error === trap);
        assert.equal(failed.onVdfProgress, undefined, 'the observer was released');
        assert.equal(await verify(), true);
        assert.equal(wasm.loads, initialLoads + 1);
      });
    }
  });
}
