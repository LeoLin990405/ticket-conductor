/**
 * The panel's Retry step reopens a blocked run.
 *
 * Live on development 5.69.0 (run a991ae7d, TMG-1, 2026-12-09): the only
 * step failed, the run was blocked, Retry step re-queued the step and it
 * finished, but the run stayed Blocked ("The run stopped before a step
 * reported why"), with no summary step. `blocked` is terminal for the state
 * machine, so the step's report could not move the run. The first test
 * fails on main 61ebcdf, where Retry left the run blocked.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { resetStore, setStore } from '../../store/index.js';
import { resetWorkerTypes } from '../../worker/index.js';
import { resetLocks } from '../../run/locks.js';
import { reportStep, startRun } from '../../run/stateMachine.js';
import { createHarness } from '../../run/__tests__/harness.js';
import { PANEL_ERRORS, retryStoppedStep } from '../panelData.js';

test.afterEach(() => {
  resetWorkerTypes();
  resetLocks();
  resetStore();
});

async function blockedRun(harness, plan) {
  setStore(harness.store);
  const run = await harness.createRun();
  const steps = await harness.createSteps(run.runId, plan);
  await startRun(run.runId, harness.dependencies);
  return { run, steps };
}

test('retry after a failed step reopens the run, and the run then finishes', async () => {
  const harness = createHarness();
  const { run, steps } = await blockedRun(harness, [
    { title: 'Research related issues', workerType: 'research', input: 'project = TMG', dependsOn: [] },
  ]);
  await reportStep(steps[0].stepId, { status: 'failed', error: 'Jira JQL search failed with HTTP 400' }, harness.dependencies);
  assert.equal((await harness.store.getRun(run.runId)).status, 'blocked');

  const pushed = [];
  const result = await retryStoppedStep(steps[0].stepId, { pushStep: async (body) => { pushed.push(body); } });
  assert.equal(result.ok, true);
  assert.equal(result.reopened, true);
  assert.equal(result.step.status, 'queued');
  assert.deepEqual(pushed, [{ runId: run.runId, stepId: steps[0].stepId, attempt: result.step.attempt }]);
  assert.equal((await harness.store.getRun(run.runId)).status, 'running');

  await reportStep(steps[0].stepId, { status: 'done', output: { summary: 'Found 2 related issues.' } }, harness.dependencies);
  const after = await harness.store.getRun(run.runId);
  const all = await harness.store.listSteps(run.runId);
  assert.notEqual(after.status, 'blocked');
  assert.ok(all.some((step) => step.workerType === 'summarize'), 'the summary step was added');
});

test('with another step still failed, the next report blocks the run again', async () => {
  const harness = createHarness();
  const { run, steps } = await blockedRun(harness, [
    { title: 'Research A', workerType: 'research', input: 'a', dependsOn: [] },
    { title: 'Research B', workerType: 'research', input: 'b', dependsOn: [] },
  ]);
  await reportStep(steps[0].stepId, { status: 'failed', error: 'a' }, harness.dependencies);
  await reportStep(steps[1].stepId, { status: 'failed', error: 'b' }, harness.dependencies);
  assert.equal((await harness.store.getRun(run.runId)).status, 'blocked');

  await retryStoppedStep(steps[0].stepId, { pushStep: async () => {} });
  assert.equal((await harness.store.getRun(run.runId)).status, 'running');
  await reportStep(steps[0].stepId, { status: 'done', output: { summary: 'ok' } }, harness.dependencies);
  assert.equal((await harness.store.getRun(run.runId)).status, 'blocked');
});

test('only a stopped step is retried, and a run that is not blocked keeps its status', async () => {
  const harness = createHarness();
  const { run, steps } = await blockedRun(harness, [
    { title: 'Research', workerType: 'research', input: 'x', dependsOn: [] },
  ]);
  const push = async () => { throw new Error('must not push'); };
  assert.deepEqual(await retryStoppedStep('', { pushStep: push }), { ok: false, error: PANEL_ERRORS.noStep });
  assert.deepEqual(await retryStoppedStep('missing', { pushStep: push }), { ok: false, error: PANEL_ERRORS.stepGone });
  assert.deepEqual(await retryStoppedStep(steps[0].stepId, { pushStep: push }), { ok: false, error: PANEL_ERRORS.notStopped });

  // A failed step under a run that is already running (a report raced the
  // retry) is retried without touching the run.
  await harness.store.updateStep(steps[0].stepId, { status: 'failed' });
  assert.equal((await harness.store.getRun(run.runId)).status, 'running');
  const result = await retryStoppedStep(steps[0].stepId, { pushStep: async () => {} });
  assert.equal(result.ok, true);
  assert.equal(result.reopened, false);
  assert.equal((await harness.store.getRun(run.runId)).status, 'running');
});
