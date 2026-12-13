// Live on 2026-12-12 (production 2.13.0, demo site): a playbook saved when its
// run finished was not found by a plan-split sent seconds later, and the plan
// kept the steps the agent made up. The step worker saves the playbook; the
// plan-split action runs in another Forge function instance whose memory list
// can be up to MEMORY_CACHE_MS old. Two stores on one backend stand for the
// two instances.
import assert from 'node:assert/strict';
import test from 'node:test';

import { planSplit } from '../../actions/index.js';
import { resetStore, setStore } from '../../store/index.js';
import { createMemoryBackend } from '../../store/memoryAdapter.js';
import { createStoreFromBackend } from '../../store/storeCore.js';
import { goalWithPlaybookName, savePlaybookFromRun } from '../playbook.js';

const NOW = 1_700_000_000_000;
const GOAL = 'Check the refund API against the capture dependency.';
const SAVED = [
  { idx: 0, title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds', dependsOn: [] },
  { idx: 1, title: 'Check the capture dependency', workerType: 'check-deps', input: 'capture', dependsOn: [0] },
];
const INVENTED = [
  { title: 'Invented research', workerType: 'research', input: 'refunds', dependsOn: [] },
  { title: 'Invented draft', workerType: 'draft-spec', input: 'refunds', dependsOn: [0] },
  { title: 'Invented check', workerType: 'check-deps', input: 'refunds', dependsOn: [1] },
];

test('a playbook saved by another instance is reused within the memory cache window', async () => {
  const backend = createMemoryBackend();
  let clock = NOW;
  const actionStore = createStoreFromBackend(backend, { now: () => clock });
  const workerStore = createStoreFromBackend(backend, { now: () => clock });
  setStore(actionStore);
  try {
    // L7: the plan that names the playbook. It warms the action instance's
    // memory list for PAY.
    const named = await planSplit({
      epicKey: 'PAY-188',
      projectKey: 'PAY',
      goal: goalWithPlaybookName(GOAL, 'refund-checks'),
      steps: SAVED.map(({ idx, ...step }) => step),
    }, {}, { now: () => clock });
    assert.equal(named.ok, true);
    assert.equal(named.playbook.applied, false);

    // The run finishes on the step worker, which saves the playbook.
    clock += 20_000;
    const saved = await savePlaybookFromRun({
      store: workerStore,
      run: { runId: named.runId, status: 'done', projectKey: 'PAY', epicKey: 'PAY-188', goal: goalWithPlaybookName(GOAL, 'refund-checks') },
      steps: SAVED,
      now: clock,
    });
    assert.equal(saved.saved, true);

    // L8, 10 seconds later: still inside the action instance's cache window.
    clock += 10_000;
    const reused = await planSplit({
      epicKey: 'PAY-188',
      projectKey: 'PAY',
      goal: goalWithPlaybookName('Plan a run from the playbook refund-checks.', 'refund-checks'),
      steps: INVENTED,
    }, {}, { now: () => clock });
    assert.equal(reused.ok, true);
    assert.equal(reused.playbook.applied, true, `playbook not applied: ${reused.playbook.reason}`);
    assert.deepEqual(reused.steps.map((step) => step.title), SAVED.map((step) => step.title));
  } finally {
    resetStore();
  }
});
