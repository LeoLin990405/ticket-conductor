import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore } from '../../store/index.js';
import { childIssueUpdated } from '../childIssueUpdated.js';

test('a Done transition reports the matching child step', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  const run = await store.createRun({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Refunds',
    createdBy: 'acct',
  });
  const [step] = await store.createSteps(run.runId, [
    { title: 'Research', workerType: 'research' },
  ]);
  await store.updateStep(step.stepId, {
    status: 'running',
    attempt: 0,
    childIssueKey: 'PAY-2',
    deadlineAt: 1_700_000_100_000,
  });

  const result = await childIssueUpdated({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-2' },
    changelog: {
      items: [{ field: 'status', toString: 'Done' }],
    },
  }, {
    getStepByChildIssueKey: (key) => store.getStepByChildIssueKey(key),
    reportStep: async (stepId, report) => {
      const updated = await store.updateStep(stepId, report);
      return { step: updated, run: await store.getRun(run.runId) };
    },
  });

  assert.equal(result.status, 'reported');
  assert.equal((await store.getStep(step.stepId)).status, 'done');
});

test('an unrelated issue is ignored', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  const result = await childIssueUpdated({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-99' },
    changelog: { items: [{ field: 'status', toString: 'Done' }] },
  }, {
    getStepByChildIssueKey: (key) => store.getStepByChildIssueKey(key),
    reportStep: async () => {
      throw new Error('should not report');
    },
  });
  assert.equal(result.status, 'ignored');
});
