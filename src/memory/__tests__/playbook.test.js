/**
 * Learned playbooks stay on the memory entity as facts.
 *
 * The lead hook is covered by the playbook-reuse simulation. These tests
 * pin the store rules: only a done run with an explicit name is saved,
 * a second success with that name supersedes, and a bad template does
 * not replace a plan that already parsed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { planSplit } from '../../actions/index.js';
import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { recall } from '../index.js';
import {
  PLAYBOOK_NAME_MARK,
  buildPlaybookText,
  goalWithPlaybookName,
  parsePlaybook,
  savePlaybookFromRun,
  selectPlaybook,
  templateFromSteps,
} from '../playbook.js';

const NOW = 1_700_000_000_000;
const GOAL = 'Ship the billing close playbook';

/**
 * @returns {import('../../store/types.js').Store}
 */
function installStore() {
  const store = createMemoryStore({ now: () => NOW });
  setStore(store);
  return store;
}

/**
 * @param {object[]} steps
 * @param {object} [run]
 * @returns {object}
 */
function doneRun(steps, run = {}) {
  return {
    runId: 'run-1',
    status: 'done',
    projectKey: 'PAY',
    epicKey: 'PAY-1',
    goal: goalWithPlaybookName(GOAL, 'billing-close'),
    ...run,
    steps,
  };
}

const SAVED_STEPS = [
  {
    idx: 0,
    title: 'Research the saved shape',
    workerType: 'research',
    input: { text: 'refunds', apiKey: 'sk-live', childIssueKey: 'PAY-99' },
    dependsOn: [],
    childIssueKey: 'PAY-99',
    output: { summary: 'secret output' },
  },
  {
    idx: 1,
    title: 'Draft the saved shape',
    workerType: 'draft-spec',
    skill: 'draft-spec',
    input: 'spec',
    dependsOn: [0],
  },
  {
    idx: 2,
    title: 'Summarize the run',
    workerType: 'summarize',
    input: { auto: true },
    dependsOn: [1],
  },
];

test('a template keeps titles, workers, and edges and drops secrets', () => {
  const template = templateFromSteps(SAVED_STEPS);
  assert.equal(template.length, 2);
  assert.equal(template.some((step) => step.workerType === 'summarize'), false);
  assert.deepEqual(template.map((step) => step.workerType), ['research', 'draft-spec']);
  assert.deepEqual(template[1].dependsOn, [0]);
  assert.equal(JSON.stringify(template).includes('PAY-99'), false);
  assert.equal(JSON.stringify(template).includes('sk-live'), false);
  assert.equal(JSON.stringify(template).includes('secret output'), false);
  assert.equal(template[0].input.text, 'refunds');
  assert.equal(template[1].skill, 'draft-spec');
});

test('only a named done run is saved, and a new success supersedes', async () => {
  const store = installStore();
  try {
    for (const status of ['blocked', 'failed', 'awaiting-review', 'planning', 'running']) {
      const skipped = await savePlaybookFromRun({
        store,
        run: { ...doneRun(SAVED_STEPS), status, runId: `run-${status}` },
        steps: SAVED_STEPS,
        now: NOW,
      });
      assert.equal(skipped.saved, false);
      assert.equal(skipped.reason, 'not-done');
    }
    const unnamed = await savePlaybookFromRun({
      store,
      run: { ...doneRun(SAVED_STEPS), goal: GOAL, runId: 'run-unnamed' },
      steps: SAVED_STEPS,
      now: NOW,
    });
    assert.equal(unnamed.reason, 'unnamed');
    assert.equal((await store.listMemoriesByProject('PAY')).length, 0);

    const first = await savePlaybookFromRun({
      store,
      run: doneRun(SAVED_STEPS),
      steps: SAVED_STEPS,
      now: NOW,
    });
    assert.equal(first.saved, true);
    assert.equal(first.reason, 'created');
    const again = await savePlaybookFromRun({
      store,
      run: doneRun(SAVED_STEPS),
      steps: SAVED_STEPS,
      now: NOW,
    });
    assert.equal(again.saved, false);
    assert.equal(again.reason, 'already-saved');
    assert.equal((await store.listMemoriesByProject('PAY', { fresh: true })).length, 1);

    const second = await savePlaybookFromRun({
      store,
      run: doneRun(
        [{ idx: 0, title: 'Only the new shape', workerType: 'research', input: 'one', dependsOn: [] }],
        { runId: 'run-2' },
      ),
      steps: [{ idx: 0, title: 'Only the new shape', workerType: 'research', input: 'one', dependsOn: [] }],
      now: NOW,
    });
    assert.equal(second.reason, 'superseded');
    const rows = await store.listMemoriesByProject('PAY', { fresh: true });
    assert.equal(rows.length, 2);
    const old = rows.find((row) => row.memId === first.memId);
    const live = rows.find((row) => !row.supersededBy);
    assert.equal(old.supersededBy, second.memId);
    assert.equal(live.memId, second.memId);
    assert.equal(live.memType, 'fact');
    assert.equal(parsePlaybook(live).steps.length, 1);
    assert.equal(live.text.includes(PLAYBOOK_NAME_MARK), false);
  } finally {
    resetStore();
  }
});

test('lookup misses, expires, rejects a corrupt row, and will not guess between two names', async () => {
  const store = installStore();
  try {
    await savePlaybookFromRun({
      store,
      run: doneRun(SAVED_STEPS),
      steps: SAVED_STEPS,
      now: NOW,
    });
    const rows = await store.listMemoriesByProject('PAY', { fresh: true });
    const hit = selectPlaybook(rows, { name: 'billing-close', now: NOW });
    assert.equal(hit.hit, true);
    assert.equal(hit.reason, 'reused');
    const byGoal = selectPlaybook(rows, { goal: GOAL, now: NOW });
    assert.equal(byGoal.hit, true);
    assert.equal(byGoal.name, 'billing-close');
    assert.equal(selectPlaybook(rows, { name: 'missing', now: NOW }).reason, 'miss');

    await store.addMemory({
      projectKey: 'PAY',
      scope: 'project',
      memType: 'fact',
      text: 'Playbook billing-corrupt\n[Conductor playbook] {',
      sourceIssue: 'PAY-1',
      validUntil: 0,
      createdAt: NOW + 5,
    });
    const corrupt = selectPlaybook(
      await store.listMemoriesByProject('PAY', { fresh: true }),
      { name: 'billing-corrupt', now: NOW },
    );
    assert.equal(corrupt.hit, false);
    assert.equal(corrupt.reason, 'invalid');

    await store.addMemory({
      projectKey: 'PAY',
      scope: 'project',
      memType: 'fact',
      text: buildPlaybookText('billing-expired', {
        v: 1,
        name: 'billing-expired',
        goal: 'Expired goal',
        steps: [{ title: 'Old', workerType: 'research', dependsOn: [] }],
      }),
      sourceIssue: 'PAY-1',
      validUntil: NOW - 1,
      createdAt: NOW + 6,
    });
    const expired = selectPlaybook(
      await store.listMemoriesByProject('PAY', { fresh: true }),
      { name: 'billing-expired', now: NOW },
    );
    assert.equal(expired.reason, 'expired');
    assert.equal(expired.hit, false);

    await store.addMemory({
      projectKey: 'PAY',
      scope: 'project',
      memType: 'fact',
      text: buildPlaybookText('other-name', {
        v: 1,
        name: 'other-name',
        goal: GOAL,
        steps: [{ title: 'Other', workerType: 'check-deps', dependsOn: [] }],
      }),
      sourceIssue: 'PAY-1',
      validUntil: 0,
      createdAt: NOW + 7,
    });
    const ambiguous = selectPlaybook(
      await store.listMemoriesByProject('PAY', { fresh: true }),
      { goal: GOAL, now: NOW },
    );
    assert.equal(ambiguous.hit, false);
    assert.equal(ambiguous.reason, 'miss');

    const recalled = await recall({ projectKey: 'PAY', query: GOAL, k: 5 });
    assert.equal(recalled.some((memory) => memory.text.includes('[Conductor playbook]')), false);
  } finally {
    resetStore();
  }
});

test('plan-split reuses a named DAG and falls back when the template is unusable', async () => {
  const store = installStore();
  try {
    await savePlaybookFromRun({
      store,
      run: doneRun(SAVED_STEPS),
      steps: SAVED_STEPS,
      now: NOW,
    });
    const reused = await planSplit({
      epicKey: 'PAY-2',
      projectKey: 'PAY',
      goal: 'A different sentence',
      playbook: 'Billing Close',
      steps: [
        { title: 'Invented', workerType: 'check-deps', input: 'nope', dependsOn: [] },
      ],
    }, {}, { now: () => NOW });
    assert.equal(reused.ok, true);
    assert.equal(reused.playbook.applied, true);
    assert.equal(reused.playbook.reason, 'reused');
    assert.equal(reused.playbook.name, 'billing-close');
    assert.deepEqual(
      reused.steps.map((step) => ({ title: step.title, workerType: step.workerType, dependsOn: step.dependsOn })),
      [
        { title: 'Research the saved shape', workerType: 'research', dependsOn: [] },
        { title: 'Draft the saved shape', workerType: 'draft-spec', dependsOn: [0] },
      ],
    );
    assert.equal(reused.runId === 'run-1', false);
    assert.equal(JSON.stringify(reused.steps).includes('PAY-99'), false);
    assert.equal(JSON.stringify(reused.steps).includes('sk-live'), false);
    const storedRun = await store.getRun(reused.runId);
    assert.match(storedRun.goal, /\[Conductor playbook name\] billing-close/);

    const byGoal = await planSplit({
      epicKey: 'PAY-2',
      projectKey: 'PAY',
      goal: GOAL,
      steps: [
        { title: 'Invented again', workerType: 'check-deps', input: 'nope', dependsOn: [] },
      ],
    }, {}, { now: () => NOW });
    // The plan above did not finish, so it did not write a second fact.
    // The only live row for this goal is still billing-close.
    assert.equal(byGoal.playbook.applied, true);
    assert.equal(byGoal.playbook.name, 'billing-close');
    assert.equal(byGoal.steps.length, 2);

    await store.addMemory({
      projectKey: 'PAY',
      scope: 'project',
      memType: 'fact',
      text: buildPlaybookText('billing-cycle', {
        v: 1,
        name: 'billing-cycle',
        goal: 'Cycle',
        steps: [
          { title: 'A', workerType: 'research', dependsOn: [1] },
          { title: 'B', workerType: 'draft-spec', dependsOn: [0] },
        ],
      }),
      sourceIssue: 'PAY-1',
      validUntil: 0,
      createdAt: NOW + 3,
    });
    const fallback = await planSplit({
      epicKey: 'PAY-3',
      projectKey: 'PAY',
      goal: 'Keep the caller plan',
      playbook: 'billing-cycle',
      steps: [
        { title: 'Caller step', workerType: 'research', input: 'kept', dependsOn: [] },
      ],
    }, {}, { now: () => NOW });
    assert.equal(fallback.ok, true);
    assert.equal(fallback.playbook.applied, false);
    assert.equal(fallback.playbook.reason, 'invalid');
    assert.equal(fallback.steps.length, 1);
    assert.equal(fallback.steps[0].title, 'Caller step');
    assert.equal(fallback.steps[0].workerType, 'research');

    const missing = await planSplit({
      epicKey: 'PAY-3',
      projectKey: 'PAY',
      goal: 'Nothing saved under this name',
      playbook: 'does-not-exist',
      steps: [
        { title: 'Caller step', workerType: 'research', input: 'kept', dependsOn: [] },
      ],
    }, {}, { now: () => NOW });
    assert.equal(missing.ok, true);
    assert.equal(missing.playbook.reason, 'miss');
    assert.equal(missing.steps[0].title, 'Caller step');

    const named = (await store.listMemoriesByProject('PAY', { fresh: true }))
      .filter((memory) => parsePlaybook(memory)?.name === 'billing-close' && !memory.supersededBy);
    assert.equal(named.length, 1, 'planning does not write a second playbook');
  } finally {
    resetStore();
  }
});
