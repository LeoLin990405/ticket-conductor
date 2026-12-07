/**
 * The plan-split and get-run-status replies for shots 5 and 7 of
 * docs/RECORDING.md, on the L4 plan (six seed steps, no dependencies).
 *
 * Dress rehearsal, development 5.46.0 (2026-12-07):
 * - Shot 5: the Rovo reply listed the six steps the agent sent, "all
 *   running in parallel", and no "Approve blast radius". The stored plan
 *   had seven: `applyBlastGate` appended the gate and steps 0 to 5 waited
 *   for it. The result's `steps` had the gate; nothing in the result said
 *   it in words.
 * - Shot 7: the status reply had the run status and a step table only. The
 *   caps, the longest chain and the time left were in `run.budget`,
 *   `run.criticalPath` and `run.eta`, which the agent did not relay.
 *
 * Both results now carry `message`, built from values the handler already
 * holds (no extra store read).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { budgetBadgeCopy } from '../../frontend/status.js';
import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { resetWorkerTypes } from '../../worker/index.js';
import { dispatchRun, getRunStatus, planSplit } from '../index.js';
import { gateSentences, planSavedMessage } from '../replies.js';

const seed = JSON.parse(readFileSync(new URL('../../../demo/seed.json', import.meta.url), 'utf8'));
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';
const NOW = 1_700_000_000_000;

/** Phrases the lead reads in step output as new work or a question. */
const LEAD_PHRASES = /unknown dependency|linked bugs?\b|needs a decision/i;

function l4StepsJson() {
  return JSON.stringify(seed.demo.planSteps.map((row) => ({
    title: row.title,
    workerType: row.workerType,
    input: row.input,
    dependsOn: [],
  })));
}

async function withStore(body, now = () => NOW) {
  const store = createMemoryStore({ now });
  setStore(store);
  try {
    return await body(store);
  } finally {
    resetStore();
    resetWorkerTypes();
  }
}

test('shot 5, L4 saved: the reply names the gate the app appended and how to approve it', async () => {
  await withStore(async () => {
    const planned = await planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, stepsJson: l4StepsJson() });
    assert.equal(planned.steps.length, 7);
    assert.equal(planned.steps[6].title, 'Approve blast radius');
    assert.equal(planned.message,
      'Saved 7 steps; the run has not started. List the steps from this result, not the ones you sent. '
      + 'Step 6 "Approve blast radius" is an approval gate. Steps 0 to 5 wait for it. '
      + 'When the run starts, the gate gets its own child issue; move that issue to Done to approve.');
    assert.doesNotMatch(planned.message, LEAD_PHRASES);
  });
});

test('L1 saved, under the threshold: the reply has no gate sentence', async () => {
  await withStore(async () => {
    const planned = await planSplit({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: GOAL,
      stepsJson: JSON.stringify([
        { title: 'Find refund work already on this Epic', workerType: 'research', input: 'project = PAY AND labels = refunds ORDER BY created ASC', dependsOn: [] },
        { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds. The idempotency key is the payment id.', dependsOn: [0] },
        { title: 'Check the payment capture dependency', workerType: 'check-deps', input: 'Refunds require a captured payment. Name the blocking issue in PAY.', dependsOn: [] },
      ]),
    });
    assert.equal(planned.message, 'Saved 3 steps; the run has not started. List the steps from this result, not the ones you sent.');
  });
});

test('shot 7, L5 while the gate waits: the status reply has the badge line and the approval step', async () => {
  await withStore(async (store) => {
    const planned = await planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, stepsJson: l4StepsJson() });
    await dispatchRun({ runId: planned.runId }, {}, {
      store,
      enqueueEffect: async () => ({ requestKey: 'k', created: true }),
      enqueueStep: async () => ({ jobId: 'job' }),
    });
    // The gate's child issue, as the createIssue effect would store it.
    const gate = (await store.listSteps(planned.runId)).find((step) => step.workerType === 'approval');
    await store.updateStep(gate.stepId, { childIssueKey: 'PAY-122' });

    // `startRun` stamps the start with the wall clock, so this test's store
    // uses it too; the status is read within the first minute.
    const status = await getRunStatus({ runId: planned.runId });
    const badge = budgetBadgeCopy(status.run);
    // The panel badge and the reply read the same values.
    // Minutes used are variable in the runbook ("0 min", or "under 1 min" a
    // few milliseconds after the start).
    assert.match(badge.body, /^7 of 8 planned steps · 0 of 28 AI calls · (0|under 1) min of 96 min used · About 24 min left \(longest chain: steps 6 → 0\)\.$/);
    assert.equal(status.message,
      `Run status: running. Within budget: ${badge.body} `
      + 'Step 6 "Approve blast radius" is an approval gate. Steps 0 to 5 wait for it. Move PAY-122 to Done to approve.');
    assert.doesNotMatch(status.message, LEAD_PHRASES);
  }, () => Date.now());
});

test('gateSentences: an approved gate, a gate nothing waits for, and step-list wording', () => {
  assert.deepEqual(gateSentences([
    { idx: 0, workerType: 'research', dependsOn: [2] },
    { idx: 1, workerType: 'draft-spec', dependsOn: [] },
    { idx: 2, workerType: 'approval', title: 'Approve blast radius', status: 'done', dependsOn: [] },
  ]), ['Step 2 "Approve blast radius" is an approval gate and is approved.']);
  assert.deepEqual(gateSentences([
    { idx: 0, workerType: 'approval', title: 'Approve', status: 'waiting', dependsOn: [], childIssueKey: 'PAY-9' },
  ]), ['Step 0 "Approve" is an approval gate. Move PAY-9 to Done to approve.']);
  assert.match(gateSentences([
    { idx: 0, workerType: 'research', dependsOn: [3] },
    { idx: 2, workerType: 'research', dependsOn: [3] },
    { idx: 3, workerType: 'approval', title: 'Approve', dependsOn: [] },
  ])[0], /Steps 0 and 2 wait for it\./);
  assert.match(gateSentences([
    { idx: 1, workerType: 'research', dependsOn: [0] },
    { idx: 0, workerType: 'approval', title: 'Approve', dependsOn: [] },
  ])[0], /Step 1 waits for it\./);
  assert.equal(planSavedMessage({ status: 'planning', steps: [{ idx: 0, workerType: 'research' }] }),
    'Saved 1 step; the run has not started. List the steps from this result, not the ones you sent.');
});
