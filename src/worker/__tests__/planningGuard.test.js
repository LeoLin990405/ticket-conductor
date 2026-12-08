/**
 * The step worker leaves a step of a run that is still in `planning`.
 *
 * Before #155 the watchdog retried and pushed the queued steps of saved,
 * never-started plans (`plan-split` stores steps `queued` while the run is
 * `planning`). The worker claimed whatever it was handed, so such a step
 * would have run before Dispatch, ignoring `dependsOn`. #155 stopped that
 * push. This guard is the second line: the worker reuses its run read and
 * returns before the claim, so the step row is not touched.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createHarness } from '../../run/__tests__/harness.js';
import { startRun } from '../../run/stateMachine.js';
import { resetWorkerTypes, stepWorkerHandler } from '../index.js';

test('a step event for a planning run is ignored and leaves the step as stored', async () => {
  resetWorkerTypes();
  const harness = createHarness({ searchResults: [{ key: 'TC-9', summary: 'Refund API', status: 'To Do' }] });
  const run = await harness.createRun();
  const [first, second] = await harness.createSteps(run.runId, [
    { title: 'Find refund work', workerType: 'research', input: 'refunds', dependsOn: [] },
    { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds', dependsOn: [0] },
  ]);
  assert.equal(run.status, 'planning');
  const eventsBefore = await harness.store.listEventsByRun(run.runId);

  // A stray push of the second step: it waits for step 0 and the run has
  // not been dispatched.
  const result = await stepWorkerHandler(
    { body: { runId: run.runId, stepId: second.stepId, attempt: 0 } },
    harness.dependencies,
  );

  assert.equal(result.status, 'ignored');
  assert.equal(result.reason, 'run-planning');
  assert.deepEqual(await harness.store.getStep(second.stepId), second);
  assert.equal((await harness.store.getRun(run.runId)).status, 'planning');
  assert.deepEqual(harness.enqueuedEffects, []);
  assert.deepEqual(harness.jqlQueries, []);
  assert.deepEqual(await harness.store.listEventsByRun(run.runId), eventsBefore);
  assert.ok(harness.logs.some((entry) => entry.level === 'warn' && /still planning/.test(String(entry.args[0]))));

  // Dispatch is unchanged: step 0 is pushed with attempt 0 and runs; step 1
  // waits for it and then runs too.
  await startRun(run.runId, harness.dependencies);
  assert.deepEqual(harness.stepEvents.map((event) => event.stepId), [first.stepId]);
  await harness.processAll();
  assert.equal((await harness.store.getStep(first.stepId)).status, 'done');
  assert.equal((await harness.store.getStep(second.stepId)).status, 'done');
  assert.equal((await harness.store.getStep(second.stepId)).attempt, 0);
});
