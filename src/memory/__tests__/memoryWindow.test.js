/**
 * The memory read window and the applied notes that used to fill it.
 *
 * Every memory read takes the newest MEMORY_LIST_CAP (50) rows of a
 * project from the `by-project` index. Each plan that cited a decision
 * wrote one applied note into the same project, so 50 plans that used a
 * decision pushed that decision out of the window. Live on PAY, decision
 * c2748d4e (recorded 2026-12-04) was no longer recalled on 2026-12-07,
 * even with its exact wording.
 *
 * Applied notes now go to `<project>#applied` (appliedNotesKey). These
 * tests fail on main at b92b452.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { appliedMemoryLine } from '../../frontend/status.js';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { MEMORY_LIST_CAP } from '../../store/storeCore.js';
import { resetWorkerTypes } from '../../worker/index.js';
import { planSplit, recallMemory, recordDecision } from '../../actions/index.js';
import { loadRun } from '../../resolvers/panelData.js';
import { appliedNotesKey, buildAppliedText, decisionsKey, isAppliedNote } from '../lessonText.js';

const DECISION = 'A refund is idempotent on the payment id, and a duplicate refund request returns the original ledger line.';
const QUERY = 'Refunds are idempotent on the payment id.';
const STEPS = [
  { title: 'Find refund work already on this epic', workerType: 'research', input: 'refunds', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds', dependsOn: [0] },
];

/** A store whose clock moves one second per call, as a live site would. */
function installTickingStore() {
  let now = 1_765_000_000_000;
  const store = createMemoryStore({ now: () => (now += 1000) });
  setStore(store);
  return store;
}

async function planRefunds() {
  return planSplit({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Ship the refunds API for payments',
    steps: STEPS,
  });
}

test('a decision cited by more than 50 plans is still recalled and still shapes the next plan', async () => {
  const store = installTickingStore();
  try {
    const { memId } = await recordDecision({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      text: DECISION,
      type: 'decision',
    });
    const plans = MEMORY_LIST_CAP + 10;
    for (let index = 0; index < plans; index += 1) {
      const planned = await planRefunds();
      // Every one of these plans used the decision. On main the 51st plan
      // no longer did: the 50 notes before it filled the window.
      assert.ok(
        planned.recalledMemories.some((memory) => memory.memId === memId),
        `plan ${index + 1} recalled the decision`,
      );
    }

    // recall-memory, with the exact input the live Debug response showed
    // (after the issue key fix, "PAY-1" reads PAY).
    for (const projectKey of ['PAY', 'PAY-1']) {
      const recalled = await recallMemory({ projectKey, query: QUERY });
      assert.deepEqual(recalled.memories.map((memory) => memory.memId), [memId], projectKey);
    }

    // The next plan still puts the decision on the draft-spec step. The
    // worker turns that line into the "Decision recorded for this project"
    // Context line.
    const next = await planRefunds();
    const draft = (await store.listSteps(next.runId)).find((step) => step.workerType === 'draft-spec');
    assert.match(JSON.stringify(draft.input), new RegExp(`Memory ${memId}`));

    // Where the rows are: the project partition is empty. The decision is
    // under `PAY#decisions` (see decisionSurvival.test.js). The notes, one
    // per plan, are in their own partition, which recall never reads.
    const project = await store.listMemoriesByProject('PAY', { fresh: true, limit: 1000 });
    assert.deepEqual(project.map((memory) => memory.memId), []);
    const decisions = await store.listMemoriesByProject(decisionsKey('PAY'), { fresh: true, limit: 1000 });
    assert.deepEqual(decisions.map((memory) => memory.memId), [memId]);
    const notes = await store.listMemoriesByProject(appliedNotesKey('PAY'), { fresh: true, limit: 1000 });
    assert.equal(notes.length, plans + 1);
    assert.ok(notes.every((memory) => isAppliedNote(memory) && memory.memType === 'fact'));
  } finally {
    resetStore();
    resetWorkerTypes();
  }
});

test('the window is still the newest 50 project rows for facts and lessons; recorded decisions have their own 50', async () => {
  // These are the limits that stay. Facts, lessons, lesson versions and
  // playbooks share the project's 50 newest rows. Recorded decisions moved
  // to `PAY#decisions`, which holds the 50 newest decisions.
  const store = installTickingStore();
  try {
    const { memId } = await recordDecision({ epicKey: 'PAY-1', projectKey: 'PAY', text: DECISION, type: 'decision' });
    const oldFact = await store.addMemory({
      projectKey: 'PAY', scope: 'project', memType: 'fact', text: 'Refunds post to the payment ledger.', sourceIssue: 'PAY-1',
    });
    for (let index = 0; index < MEMORY_LIST_CAP; index += 1) {
      await store.addMemory({ projectKey: 'PAY', scope: 'project', memType: 'fact', text: `Shipping label fact ${index}`, sourceIssue: 'PAY-2' });
    }
    const recalled = await recallMemory({ projectKey: 'PAY', query: 'Refunds are idempotent on the payment ledger.' });
    const ids = recalled.memories.map((memory) => memory.memId);
    assert.ok(ids.includes(memId), 'the decision is read from its own partition');
    assert.equal(ids.includes(oldFact.memId), false, 'an old fact still leaves the window');

    for (let index = 0; index < MEMORY_LIST_CAP; index += 1) {
      await recordDecision({ epicKey: 'PAY-2', projectKey: 'PAY', text: `Shipping label decision ${index}`, type: 'decision' });
    }
    const after = await recallMemory({ projectKey: 'PAY', query: QUERY });
    assert.equal(after.memories.some((memory) => memory.memId === memId), false, '50 newer decisions hide it');
  } finally {
    resetStore();
  }
});

test('the panel reads a run\'s citations from the notes partition, and older notes from the project', async () => {
  const store = installTickingStore();
  try {
    const { memId } = await recordDecision({ epicKey: 'PAY-1', projectKey: 'PAY', text: DECISION, type: 'decision' });

    // A run planned before this change: its note is in the project itself.
    const legacyRun = await store.createRun({ epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Old refunds plan', createdBy: 'acct' });
    await store.addMemory({
      projectKey: 'PAY',
      scope: 'project',
      memType: 'fact',
      text: buildAppliedText({ memId, kind: 'memory', how: `applied memory ${memId} (legacy)`, citation: `applied memory ${memId} (legacy)` }),
      sourceIssue: 'PAY-1',
      runId: legacyRun.runId,
      validUntil: 0,
    });

    const first = await planRefunds();
    // Later plans write more notes after the first run's.
    for (let index = 0; index < 3; index += 1) {
      await planRefunds();
    }

    const detail = await loadRun(first.runId);
    assert.deepEqual(detail.usedMemory, [memId]);
    assert.equal(detail.appliedMemories.length, 1);
    assert.match(detail.appliedMemories[0].how, new RegExp(`applied memory ${memId}`));
    assert.doesNotMatch(detail.appliedMemories[0].how, /legacy/);
    // The note keeps the memory's type, so the Memory tab names the kind.
    assert.equal(detail.appliedMemories[0].memType, 'decision');
    assert.match(appliedMemoryLine(detail.appliedMemories[0]), /^Decision \(this project\), added as a constraint on "/);

    const legacy = await loadRun(legacyRun.runId);
    assert.deepEqual(legacy.usedMemory, [memId]);
    assert.match(legacy.appliedMemories[0].how, /legacy/);
    // A note from before the type was stored keeps the generic word.
    assert.equal(legacy.appliedMemories[0].memType, undefined);
  } finally {
    resetStore();
    resetWorkerTypes();
  }
});

test('listMemoriesByProject since reads forward from a time, oldest first', async () => {
  let now = 1_000;
  const store = createMemoryStore({ now: () => (now += 10) });
  for (let index = 0; index < 5; index += 1) {
    await store.addMemory({ projectKey: 'PAY#applied', memType: 'fact', text: `note ${index}` });
  }
  const rows = await store.listMemoriesByProject('PAY#applied', { since: 1_030, limit: 2 });
  assert.deepEqual(rows.map((memory) => memory.text), ['note 2', 'note 3']);
  const newest = await store.listMemoriesByProject('PAY#applied', { limit: 2 });
  assert.deepEqual(newest.map((memory) => memory.text), ['note 4', 'note 3']);
  await assert.rejects(store.listMemoriesByProject('PAY', { since: 'yesterday' }), /since must be a finite number/);
});
