/**
 * A recalled decision guides a step; it is not one of its criteria.
 *
 * Dress rehearsal, development 5.46.0 (2026-12-07), run bc18cbf5 (R1, line
 * L1 of docs/RECORDING.md): the plan recalled decision c2748d4e, recorded
 * on PAY, and `applyMemoriesToPlan` appended it to the draft-spec input as
 * "Memory c2748d4e-… (confidence 0.75, scope project): A refund is
 * idempotent …". The draft spec read that line as its own text, so it was
 * the proposal and the first acceptance criterion, and the wave report and
 * the memory comment opened "First: Memory c2748d4e-… (confidence 0.75,
 * scope project): …".
 *
 * Replay of the same run (shot 9) said "step 1 would produce a different
 * result". The recall is not re-run in replay: the line is stored on the
 * step input, so both sides read it. The difference was the Epic: the live
 * worker reads its description (`ctx.loadEpic`), replay gave the worker
 * none, so the replayed spec took its criteria from the stored goal alone.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { applyMemoriesToPlan } from '../../memory/lessons.js';
import { replayRun } from '../../recorder/replay.js';
import { createMemoryStore } from '../../store/index.js';
import { splitRecallLines, resolveResearchJql } from '../sources.js';
import { checkDepsWorker, draftSpecWorker, researchWorker } from '../workerTypes.js';

const seed = JSON.parse(readFileSync(new URL('../../../demo/seed.json', import.meta.url), 'utf8'));
const PAY1 = seed.issues.find((issue) => issue.ref === 'epic-refunds');

/** The goal every PAY-1 line in docs/RECORDING.md states. */
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/** Decision c2748d4e as recorded on PAY on 2026-12-04 (text as the card quoted it). */
const DECISION = 'A refund is idempotent on the payment id; a repeat request returns the original refund and its ledger line.';

/** Line L1: three steps, step 2 waits for step 1, step 3 starts with the run. */
const L1 = [
  { title: 'Find refund work already on this Epic', workerType: 'research', input: 'project = PAY AND labels = refunds ORDER BY created ASC', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds. The idempotency key is the payment id.', dependsOn: [0] },
  { title: 'Check the payment capture dependency', workerType: 'check-deps', input: 'Refunds require a captured payment. Name the blocking issue in PAY.', dependsOn: [] },
];

const RAW_RECALL = /Memory [0-9a-f-]{8}|confidence \d|scope project/;

function jiraWithEpic() {
  const reads = { epic: 0 };
  return {
    reads,
    async searchIssues() {
      return [
        { key: 'PAY-3', summary: 'Refund API', status: 'To Do' },
        { key: 'PAY-4', summary: 'Refund ledger line', status: 'To Do' },
      ];
    },
    async getIssueLinks() {
      return [{ key: 'PAY-2', summary: 'Reconcile refunds', status: 'To Do', type: 'Relates', direction: 'inward' }];
    },
    async getIssueText(key) {
      assert.equal(key, 'PAY-1');
      reads.epic += 1;
      return { summary: PAY1.summary, description: PAY1.description };
    },
  };
}

/** The L1 steps after the plan recalled the decision, as `planSplit` stores them. */
async function recalledPlan(store) {
  await store.addMemory({
    projectKey: 'PAY',
    memType: 'decision',
    scope: 'project',
    text: DECISION,
    sourceIssue: 'PAY-1',
  });
  const plan = await applyMemoriesToPlan(
    { projectKey: 'PAY', epicKey: 'PAY-1', goal: GOAL, steps: L1.map((row) => ({ ...row })) },
    { store },
  );
  assert.equal(plan.usedMemory.length, 1, 'the decision was recalled');
  return plan.steps;
}

test('the planner appends the recalled decision as a raw "Memory <id>" line on the draft-spec input', async () => {
  const steps = await recalledPlan(createMemoryStore());
  const draft = steps.find((row) => row.workerType === 'draft-spec');
  assert.match(draft.input, /\nMemory \S+ \(confidence 0\.\d\d, scope project\): A refund is idempotent/);
  const split = splitRecallLines(draft.input);
  assert.equal(split.text, 'POST /refunds. The idempotency key is the payment id.');
  assert.deepEqual(split.decisions, [DECISION]);
});

test('draft-spec: a recalled decision is context in plain words, not a criterion', async () => {
  const steps = await recalledPlan(createMemoryStore());
  const row = steps.find((step) => step.workerType === 'draft-spec');
  const ctx = {
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL },
    store: { async listSteps() { return []; } },
    jira: jiraWithEpic(),
    llm: { disabled: true },
    now: () => 1,
    loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }),
  };
  const step = { stepId: 's1', runId: 'r1', idx: 1, attempt: 0, status: 'running', ...row };
  const withMemory = await draftSpecWorker(step, ctx);
  const without = await draftSpecWorker({ ...step, input: L1[1].input }, ctx);

  // Before: criterion 1 was "Memory c2748d4e-… (confidence 0.75, scope project): A refund is idempotent …".
  assert.deepEqual(withMemory.output.acceptanceCriteria, without.output.acceptanceCriteria);
  assert.equal(withMemory.output.acceptanceCriteria[0], 'A refund is idempotent on the payment id.');
  assert.equal(withMemory.output.proposal, 'POST /refunds. The idempotency key is the payment id.');
  assert.equal(withMemory.output.context, `Decision recorded for this project: ${DECISION}`);

  const comment = withMemory.effects[0];
  for (const text of [withMemory.output.description, comment.payload.bodyText, JSON.stringify(comment.payload.bodyAdf)]) {
    assert.doesNotMatch(text, RAW_RECALL);
  }
  assert.match(withMemory.output.description, /## Context\nDecision recorded for this project: A refund is idempotent/);
  // The lead reads these phrases in step output as new work or a question.
  assert.doesNotMatch(withMemory.output.description, /unknown dependency|linked bugs?\b|needs a decision/i);
});

test('draft-spec: a decision the agent copied into the input with a label is not a criterion', async () => {
  // Live, development 5.58.0 (2026-12-09), run 88735d8c on TMG-1: the agent
  // wrote the recalled decision into the step input itself, "Constraint:
  // An invoice CSV export only lists …", and TMG-5's first criterion read
  // "Constraint: An invoice CSV export only lists …", the same rule as the
  // Context line above it. On PAY the agent wrote "Constraint: Applied
  // decision — …" (run 1508d612).
  const steps = await recalledPlan(createMemoryStore());
  const row = steps.find((step) => step.workerType === 'draft-spec');
  const typed = `POST /refunds. The idempotency key is the payment id. Constraint: Applied decision — ${DECISION}`;
  const recallLine = row.input.split('\n').find((line) => line.startsWith('Memory '));
  const ctx = {
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL },
    llm: { disabled: true },
    now: () => 1,
    loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }),
  };
  const step = { stepId: 's1', runId: 'r1', idx: 1, attempt: 0, status: 'running', ...row };
  const plain = await draftSpecWorker(step, ctx);
  const copied = await draftSpecWorker({ ...step, input: `${typed}\n${recallLine}` }, ctx);

  // The copied words still rank the Epic's rules, so the order may move.
  // What may not appear: the label, or the decision as a criterion.
  assert.equal(copied.output.acceptanceCriteria.length, plain.output.acceptanceCriteria.length);
  for (const line of copied.output.acceptanceCriteria) {
    assert.doesNotMatch(line, /Constraint|Applied decision/);
    assert.notEqual(line, DECISION);
    assert.ok(plain.output.acceptanceCriteria.includes(line) || /^One ledger line|^The webhook|^A partial refund|^A refund is/.test(line), line);
  }
  assert.equal(copied.output.context, `Decision recorded for this project: ${DECISION}`);

  // Without a recalled decision the label still goes, and the rule stays.
  const unrecalled = await draftSpecWorker({ ...step, input: 'Export. Constraint: a partial refund cannot exceed the captured amount.' }, ctx);
  assert.equal(unrecalled.output.acceptanceCriteria[0], 'A partial refund cannot exceed the captured amount.');

  // Development 5.71.0 (TMG-1, 2026-12-10): the agent labelled the copied
  // decision "Note:". It is not a criterion either.
  const noted = await draftSpecWorker({ ...step, input: `POST /refunds. The idempotency key is the payment id. Note: ${DECISION}\n${recallLine}` }, ctx);
  assert.equal(noted.output.acceptanceCriteria.length, plain.output.acceptanceCriteria.length);
  for (const line of noted.output.acceptanceCriteria) {
    assert.doesNotMatch(line, /^Note\b/);
    assert.notEqual(line, DECISION);
  }
});

test('draft-spec: a lesson citation line on a text input is dropped from the spec', async () => {
  const lesson = 'Lesson 45848b91-5de7-4fb7-8c8e-77496c26c123 (confidence 0.80, scope project): last run failed on step "x", so moved the check-deps step to the front';
  const step = {
    stepId: 's1', runId: 'r1', idx: 1, attempt: 0, status: 'running',
    title: 'Draft the refund API', workerType: 'draft-spec', dependsOn: [0],
    input: `POST /refunds. The idempotency key is the payment id.\n${lesson}`,
  };
  const { output } = await draftSpecWorker(step, {
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL },
    llm: { disabled: true },
    now: () => 1,
    loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }),
  });
  assert.doesNotMatch(output.description, /Lesson 45848b91|confidence 0\.80/);
  assert.equal(output.context, '');
});

test('research: a recall line on a text input is not used as search words', () => {
  const run = { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL };
  const plain = { title: 'Find refund work', workerType: 'research', input: 'refund ledger' };
  const recalled = { ...plain, input: `refund ledger\nMemory c2748d4e-75ea (confidence 0.75, scope project): ${DECISION}` };
  assert.equal(resolveResearchJql(recalled, { run }), resolveResearchJql(plain, { run }));
});

test('replay of an unchanged L1 run with a recalled decision: every step would produce the same result', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  const steps = await recalledPlan(store);
  const run = await store.createRun({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, createdBy: 'acct' });
  const created = await store.createSteps(run.runId, steps);
  const jira = jiraWithEpic();
  const workers = { research: researchWorker, 'draft-spec': draftSpecWorker, 'check-deps': checkDepsWorker };

  // The live side, with the context the step worker builds
  // (src/worker/index.js): the Epic read once through ctx.loadEpic.
  for (const step of created) {
    const live = await workers[step.workerType](step, {
      run,
      store,
      jira,
      llm: { disabled: true },
      now: () => 1_700_000_000_000,
      attempt: 0,
      loadEpic: async () => jira.getIssueText(run.epicKey),
    });
    await store.updateStep(step.stepId, { status: 'done', output: live.output });
  }
  const draft = (await store.listSteps(run.runId)).find((step) => step.workerType === 'draft-spec');
  assert.doesNotMatch(draft.output.acceptanceCriteria.join('\n'), RAW_RECALL);

  const before = jira.reads.epic;
  const replay = await replayRun(run.runId, { store, jira, now: () => 1_700_000_000_000 });
  assert.deepEqual(replay.changedSteps, [], JSON.stringify(replay.steps.filter((step) => step.changed), null, 1));
  assert.equal(replay.duplicateWrites, 0);
  // One Epic read for the whole replay, not one per step.
  assert.equal(jira.reads.epic - before, 1);
});
