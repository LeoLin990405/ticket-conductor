import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { resetWorkerTypes } from '../../worker/index.js';
import {
  dispatchRun,
  getRunStatus,
  parsePlanSteps,
  planSplit,
  recallMemory,
  recordDecision,
} from '../index.js';

function installStore() {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  return store;
}

test('parsePlanSteps accepts a JSON string and rejects an unknown worker', () => {
  const steps = parsePlanSteps(JSON.stringify([
    { title: 'Research refunds', workerType: 'research', input: 'label = refunds' },
  ]));
  assert.equal(steps[0].workerType, 'research');
  assert.throws(
    () => parsePlanSteps(JSON.stringify([
      { title: 'Nope', workerType: 'agent-b', input: '' },
    ])),
    /workerType/,
  );
  assert.throws(
    () => parsePlanSteps(JSON.stringify(Array.from({ length: 9 }, (_, index) => ({
      title: `Step ${index}`,
      workerType: 'research',
      input: '',
    })))),
    /1 to 8/,
  );
});

test('planSplit stores a run and recalls an earlier decision', async () => {
  const store = installStore();
  try {
    await store.addMemory({
      projectKey: 'PAY',
      memType: 'decision',
      text: 'Refunds stay on the ledger',
      sourceIssue: 'PAY-9',
    });
    const result = await planSplit({
      epicKey: 'PAY-1',
      goal: 'Ship payment refunds ledger',
      stepsJson: JSON.stringify([
        { title: 'Find related issues', workerType: 'research', input: 'refunds' },
        { title: 'Draft the spec', workerType: 'draft-spec', input: 'ledger' },
      ]),
    }, { principal: { accountId: 'acct-1' } });

    assert.equal(result.steps.length, 2);
    assert.equal(result.recalledMemories.length, 1);
    assert.equal(result.recalledMemories[0].memType, 'decision');
    const run = await store.getRun(result.runId);
    assert.equal(run.status, 'planning');
    assert.equal(run.createdBy, 'acct-1');
    assert.equal(run.projectKey, 'PAY');
  } finally {
    resetStore();
    resetWorkerTypes();
  }
});

test('dispatchRun does not need confirm and is a no-op once the run is running', async () => {
  const store = installStore();
  try {
    const planned = await planSplit({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      steps: [{ title: 'Research', workerType: 'research', input: 'x' }],
    });
    const overrides = {
      store,
      enqueueEffect: async () => ({ requestKey: 'k', created: true }),
      enqueueStep: async () => ({ jobId: 'job' }),
    };
    const started = await dispatchRun(
      { runId: planned.runId },
      {},
      overrides,
    );
    assert.equal(started.status, 'running');
    const again = await dispatchRun(
      { runId: planned.runId, confirm: true },
      {},
      overrides,
    );
    assert.equal(again.status, 'running');
    const steps = await store.listSteps(planned.runId);
    assert.equal(steps.length, 1);
  } finally {
    resetStore();
  }
});

test('getRunStatus returns the latest run for an epic', async () => {
  installStore();
  try {
    await planSplit({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'First',
      steps: [{ title: 'Research', workerType: 'research', input: '' }],
    });
    const status = await getRunStatus({ epicKey: 'PAY-1' });
    assert.equal(status.run.goal, 'First');
    assert.equal(status.steps[0].title, 'Research');
    assert.equal(status.steps[0].attempt, 0);
  } finally {
    resetStore();
  }
});

test('recordDecision stores type as memType and recall returns it', async () => {
  const store = installStore();
  try {
    const recorded = await recordDecision({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      text: 'Callbacks must be idempotent',
      type: 'lesson',
    });
    const memory = await store.listMemoriesByProject('PAY');
    assert.equal(memory.length, 1);
    assert.equal(memory[0].memId, recorded.memId);
    assert.equal(memory[0].memType, 'lesson');
    assert.equal(memory[0].type, undefined);
    const recalled = await recallMemory({
      projectKey: 'PAY',
      query: 'idempotent callbacks',
    });
    assert.equal(recalled.memories[0].memType, 'lesson');
  } finally {
    resetStore();
  }
});

test('actionHandler returns a JSON error instead of throwing', async () => {
  const { actionHandler } = await import('../index.js');
  const origErr = console.error; const origLog = console.log;
  console.error = () => {}; console.log = () => {};
  try {
    const wrapped = actionHandler(async () => { throw new Error('boom'); }, 'x');
    const result = await wrapped({ runId: 'r' }, {});
    assert.equal(result.ok, false);
    assert.equal(result.error, 'boom');
  } finally { console.error = origErr; console.log = origLog; }
});

test('parsePlanSteps accepts 1 and 2 step plans and rejects an empty plan', () => {
  const one = parsePlanSteps(JSON.stringify([
    { title: 'Research', workerType: 'research', input: 'project TD' },
  ]));
  assert.equal(one.length, 1);
  const two = parsePlanSteps(JSON.stringify([
    { title: 'Research', workerType: 'research', input: 'project TD' },
    { title: 'Spec', workerType: 'draft-spec', input: 'one page' },
  ]));
  assert.equal(two.length, 2);
  assert.throws(() => parsePlanSteps('[]'), /1 to 8/);
});
