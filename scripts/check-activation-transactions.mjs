// Run with: node scripts/check-activation-transactions.mjs
// Verifies E1 activation coordinator: A->B->A, out-of-order async completion,
// lost broadcast recovery, disk write failure, hidden window defer/restore,
// uninstall cancelling deferred target, exit precedence, and exact dispose counts.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/characters/activation.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { ActivationCoordinator } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

function makeRuntime(id) {
  return {
    id,
    instanceId: Math.random(),
    disposed: 0,
    members: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    deviceThemeFor: () => ({ id: 'warm', keyboard: 'warm', mouse: 'pink', projectionBeamFromKeycap: true }),
    drawMember: () => [],
    dispose() {
      this.disposed++;
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// 1. Out-of-order A -> B -> A: slow B resolves after fast final A -> B is stale & disposed, A wins
{
  let currentRef = { packId: 'builtin.yierbubu', memberId: 'yier' };
  let activeRt = makeRuntime('builtin.yierbubu');
  let backendVersion = 1;
  const created = [];
  const slowB = deferred();

  const coord = new ActivationCoordinator({
    isHidden: () => false,
    getCurrentRef: () => currentRef,
    getCurrentPackId: () => currentRef.packId,
    async prepareRuntime(sel) {
      if (sel.packId === 'pack.b') {
        await slowB.promise;
      }
      const rt = makeRuntime(sel.packId);
      created.push(rt);
      return rt;
    },
    async commitSelection(sel) {
      backendVersion++;
      return { selection: sel, version: backendVersion };
    },
    applyCommitted(sel, rt) {
      if (rt) {
        activeRt.dispose();
        activeRt = rt;
      }
      currentRef = sel;
    },
  }, 1);

  const reqB = coord.request({ packId: 'pack.b', memberId: 'a' });
  const reqA2 = coord.request({ packId: 'pack.a', memberId: 'b' });
  const resA2 = await reqA2;
  assert.equal(resA2.status, 'committed');
  assert.deepEqual(currentRef, { packId: 'pack.a', memberId: 'b' });

  // Now slow B finishes late -> must be discarded & disposed immediately!
  slowB.resolve();
  const resB = await reqB;
  assert.equal(resB.status, 'stale');
  assert.deepEqual(currentRef, { packId: 'pack.a', memberId: 'b' });
  const rtB = created.find((r) => r.id === 'pack.b');
  assert.equal(rtB.disposed, 1, 'Stale candidate runtime must be disposed');
  assert.equal(activeRt.id, 'pack.a');
  assert.equal(activeRt.disposed, 0);
}

// 2. Persistence write failure & candidate load failure preserve old pack and dispose candidate
{
  let currentRef = { packId: 'builtin.yierbubu', memberId: 'yier' };
  const initialRt = makeRuntime('builtin.yierbubu');
  let activeRt = initialRt;
  let lastCandidate = null;
  let failMode = 'commit';

  const coord = new ActivationCoordinator({
    isHidden: () => false,
    getCurrentRef: () => currentRef,
    getCurrentPackId: () => currentRef.packId,
    async prepareRuntime(sel) {
      if (failMode === 'prepare') throw new Error('ERR_PACK_NOT_FOUND');
      lastCandidate = makeRuntime(sel.packId);
      return lastCandidate;
    },
    async commitSelection() {
      throw new Error('ERR_SETTINGS_SAVE_FAILED');
    },
    applyCommitted(sel, rt) {
      if (rt) {
        activeRt.dispose();
        activeRt = rt;
      }
      currentRef = sel;
    },
  }, 1);

  const commitFail = await coord.request({ packId: 'pack.fail', memberId: 'a' });
  assert.equal(commitFail.status, 'failed');
  assert.equal(lastCandidate.disposed, 1, 'Candidate must be disposed when commit fails');
  assert.equal(activeRt, initialRt);
  assert.equal(initialRt.disposed, 0);

  failMode = 'prepare';
  const prepFail = await coord.request({ packId: 'pack.uninstalled', memberId: 'a' });
  assert.equal(prepFail.status, 'failed');
  assert.equal(activeRt, initialRt);
}

// 3. Hidden window defers without preparing/persisting, cancels on uninstall, commits on restore
{
  let hidden = true;
  let currentRef = { packId: 'builtin.yierbubu', memberId: 'yier' };
  let prepareCalls = 0;
  let commitCalls = 0;

  const coord = new ActivationCoordinator({
    isHidden: () => hidden,
    getCurrentRef: () => currentRef,
    getCurrentPackId: () => currentRef.packId,
    async prepareRuntime(sel) {
      prepareCalls++;
      return makeRuntime(sel.packId);
    },
    async commitSelection(sel) {
      commitCalls++;
      return { selection: sel, version: 2 };
    },
    applyCommitted(sel) {
      currentRef = sel;
    },
  }, 1);

  const def1 = await coord.request({ packId: 'pack.pending', memberId: 'a' });
  assert.equal(def1.status, 'deferred');
  assert.equal(prepareCalls, 0);
  assert.equal(commitCalls, 0);

  // Uninstalling pending pack cancels it
  coord.cancelPending('pack.pending');
  assert.equal(coord.deferredTarget, null);

  // Queue another deferred pack, then restore visibility
  await coord.request({ packId: 'pack.live', memberId: 'b' });
  hidden = false;
  const flushed = await coord.flushDeferredOnVisible();
  assert.equal(flushed.status, 'committed');
  assert.equal(prepareCalls, 1);
  assert.equal(commitCalls, 1);
  assert.deepEqual(currentRef, { packId: 'pack.live', memberId: 'b' });
}

// 4. Lost broadcast recovery via syncFromSnapshot + stale broadcast rejection
{
  let currentRef = { packId: 'builtin.yierbubu', memberId: 'yier' };
  const coord = new ActivationCoordinator({
    isHidden: () => false,
    getCurrentRef: () => currentRef,
    getCurrentPackId: () => currentRef.packId,
    async prepareRuntime(sel) {
      return makeRuntime(sel.packId);
    },
    async commitSelection(sel) {
      return { selection: sel, version: 5 };
    },
    applyCommitted(sel) {
      currentRef = sel;
    },
    async fetchSnapshot() {
      return { selection: { packId: 'pack.synced', memberId: 'a' }, version: 7 };
    },
  }, 3);

  const stale = await coord.reconcileFromBroadcast({ selection: { packId: 'pack.old', memberId: 'a' }, version: 2 });
  assert.equal(stale.status, 'stale');

  const recovered = await coord.syncFromSnapshot();
  assert.equal(recovered.status, 'committed');
  assert.equal(coord.version, 7);
  assert.deepEqual(currentRef, { packId: 'pack.synced', memberId: 'a' });
}

// 5. Exit during in-flight switch supersedes switch & disposes candidate
{
  const gate = deferred();
  let candidate = null;
  let applied = 0;

  const coord = new ActivationCoordinator({
    isHidden: () => false,
    getCurrentRef: () => ({ packId: 'builtin.yierbubu', memberId: 'yier' }),
    getCurrentPackId: () => 'builtin.yierbubu',
    async prepareRuntime(sel) {
      await gate.promise;
      candidate = makeRuntime(sel.packId);
      return candidate;
    },
    async commitSelection(sel) {
      return { selection: sel, version: 9 };
    },
    applyCommitted() {
      applied++;
    },
  }, 1);

  const inflight = coord.request({ packId: 'pack.switch', memberId: 'a' });
  coord.beginExit();
  gate.resolve();
  const res = await inflight;
  assert.equal(res.status, 'ignored_exiting');
  assert.equal(candidate.disposed, 1, 'In-flight candidate must be disposed when exit preempts switch');
  assert.equal(applied, 0);

  const postExit = await coord.request({ packId: 'pack.other', memberId: 'a' });
  assert.equal(postExit.status, 'ignored_exiting');
}

// 6. An old commit or an echo must never invalidate the newest trial draw.
{
  const gate = deferred();
  const latest = { packId: 'new', memberId: 'a' };
  const earlier = { packId: 'old', memberId: 'b' };
  let current = earlier;
  let commits = 0;
  const coordinator = new ActivationCoordinator({
    isHidden: () => false,
    getCurrentRef: () => current,
    async prepareRuntime(selection) {
      await gate.promise;
      return makeRuntime(selection.packId);
    },
    async commitSelection(selection, requestSeq) {
      commits++;
      assert.equal(requestSeq, 3);
      const snapshot = { selection, requestSeq, version: 3 };
      assert.equal((await coordinator.reconcileFromBroadcast(snapshot)).status, 'stale');
      return snapshot;
    },
    applyCommitted(selection) { current = selection; },
  }, 1);
  const loading = coordinator.request(latest, { requestSeq: 3 });
  assert.equal((await coordinator.request(earlier, { requestSeq: 2 })).status, 'stale');
  for (const requestSeq of [2, undefined]) {
    const result = await coordinator.reconcileFromBroadcast({ selection: earlier, version: 2, requestSeq });
    assert.equal(result.status, 'stale');
  }
  gate.resolve();
  assert.equal((await loading).status, 'committed');
  assert.equal(commits, 1);
  assert.deepEqual(current, latest);
}

// 7. Restoring an already committed selection must not issue a second write.
{
  let hidden = true;
  let current = { packId: 'a', memberId: 'a' };
  const coordinator = new ActivationCoordinator({
    isHidden: () => hidden,
    getCurrentRef: () => current,
    async prepareRuntime(selection) { return makeRuntime(selection.packId); },
    async commitSelection() { assert.fail('Unexpected duplicate commit'); },
    applyCommitted(selection) { current = selection; },
  }, 1);
  const selection = { packId: 'b', memberId: 'b' };
  await coordinator.reconcileFromBroadcast({ selection, requestSeq: 8, version: 5 });
  hidden = false;
  assert.equal((await coordinator.flushDeferredOnVisible()).version, 5);
  assert.deepEqual(current, selection);
}

console.log('PASS E1 activation transactions (A->B->A, out-of-order, failure rollback, hidden defer/restore, snapshot recovery, exit precedence)');
