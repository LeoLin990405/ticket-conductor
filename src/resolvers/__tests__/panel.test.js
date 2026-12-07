import assert from 'node:assert/strict';
import test from 'node:test';

import { STEP_DEADLINE_MS } from '../../run/dependencies.js';
import { plannedRequestKey } from '../../blast/preview.js';
import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { applyBlastGate } from '../../run/approval.js';
import { RUN_CHOICES_MAX } from '../../frontend/poll.js';
import { RUNS_LISTED, issueKeyFrom, loadRun, loadRunsForIssue } from '../panelData.js';

test('issueKeyFrom prefers the payload and falls back to the Forge context', () => {
  assert.equal(issueKeyFrom({ payload: { issueKey: 'PAY-1' } }), 'PAY-1');
  assert.equal(issueKeyFrom({
    context: { extension: { issue: { key: 'PAY-2' } } },
  }), 'PAY-2');
  assert.equal(issueKeyFrom({}), '');
});

test('loadRunsForIssue and loadRun return the epic run, steps, and effects', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  try {
    const run = await store.createRun({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      createdBy: 'acct',
    });
    await store.createSteps(run.runId, [
      { title: 'Research', workerType: 'research' },
    ]);
    await store.putEffectIfAbsent({
      requestKey: 'effect-1',
      runId: run.runId,
      kind: 'comment',
      payload: { issueKey: 'PAY-1', bodyText: 'hello' },
    });
    await store.addMemory({
      projectKey: 'PAY',
      memType: 'decision',
      text: 'Keep the ledger',
      sourceIssue: 'PAY-1',
      runId: run.runId,
    });

    const listed = await loadRunsForIssue('PAY-1');
    assert.equal(listed.runs.length, 1);
    assert.equal(listed.runs[0].goal, 'Ship refunds');

    const detail = await loadRun(run.runId);
    assert.equal(detail.steps.length, 1);
    assert.deepEqual(detail.events, []);
    assert.deepEqual(detail.timeline, []);
    assert.equal(detail.effects.length, 1);
    assert.equal(detail.effects[0].kind, 'comment');
    assert.equal(detail.memories[0].memType, 'decision');
    assert.deepEqual(detail.schedule.criticalPath.indexes, [0]);
    assert.equal(detail.schedule.eta.remainingMs, STEP_DEADLINE_MS);
    assert.equal(detail.schedule.budgetOutlook.over, false);
    assert.equal(Object.hasOwn(detail.run, 'criticalPath'), false);
    assert.deepEqual(detail.chaos, { injected: 0, healed: 0, duplicateWrites: 0 });
    assert.deepEqual(detail.effectMetrics, { applied: 0, deduped: 0, retried: 0 });
    assert.equal(Object.hasOwn(detail.run.budget, 'chaos'), false);
    assert.equal(detail.blast.title, 'Blast radius: what this run changes in Jira');
    assert.equal(detail.blast.appearance, 'information');
    assert.equal(
      detail.blast.summary,
      'This run will make 1 new child issue, 2 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave.',
    );
    assert.equal(typeof detail.blast.rows[0].cells[0].content, 'string');
    assert.deepEqual(await loadRunsForIssue(''), { issueKey: '', runs: [] });
  } finally {
    resetStore();
  }
});

test('loadRun counts made and left from the effects it already read', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  try {
    const run = await store.createRun({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      createdBy: 'acct',
    });
    const [step] = await store.createSteps(run.runId, [
      { title: 'Research', workerType: 'research' },
    ]);
    await store.updateRun(run.runId, { status: 'running' });
    await store.putEffectIfAbsent({
      requestKey: plannedRequestKey({
        runId: run.runId,
        stepId: step.stepId,
        kind: 'createIssue',
        discriminator: 'child-issue',
      }),
      runId: run.runId,
      stepId: step.stepId,
      kind: 'createIssue',
      payload: { summary: 'Research' },
      status: 'applied',
    });

    const reads = [];
    const listEffects = store.listEffectsByRun.bind(store);
    store.listEffectsByRun = (...args) => {
      reads.push(args[0]);
      return listEffects(...args);
    };
    const detail = await loadRun(run.runId);
    assert.equal(
      detail.blast.summary,
      'This run has made 1 child issue so far; 2 comments (1 only if the run finishes) are still to come. The lead also posts one progress comment on the Epic for each wave.',
    );
    // One effects read, the one the panel already made.
    assert.deepEqual(reads, [run.runId]);
  } finally {
    resetStore();
  }
});

test('"Runs on this Epic" lists every run the one list query reads', async () => {
  // The list showed 6 runs while the runbook said 20 (dress rehearsal
  // 2026-12-07). The query already read 20, so the panel now lists them all.
  assert.equal(RUNS_LISTED, 20);
  assert.equal(RUN_CHOICES_MAX, RUNS_LISTED);
  let clock = 1_700_000_000_000;
  const store = createMemoryStore({ now: () => clock });
  setStore(store);
  try {
    for (let index = 0; index < 25; index += 1) {
      clock += 1000;
      await store.createRun({
        epicKey: 'PAY-1',
        projectKey: 'PAY',
        goal: `Run ${index}`,
        createdBy: 'acct',
      });
    }
    const queries = [];
    const listRuns = (key, options) => {
      queries.push(options);
      return store.listRunsByEpic(key, options);
    };
    const listed = await loadRunsForIssue('PAY-1', listRuns);
    assert.equal(listed.runs.length, 20);
    assert.equal(listed.runs[0].goal, 'Run 24');
    assert.equal(listed.runs[19].goal, 'Run 5');
    // Still one query with a limit of 20: no extra KVS read.
    assert.deepEqual(queries, [{ limit: 20 }]);
  } finally {
    resetStore();
  }
});

test('the card on a stored gated plan says which step is the gate and how to approve it', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  try {
    const run = await store.createRun({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      createdBy: 'acct',
    });
    // L4: six independent steps score 6, so plan split appends the gate
    // before the steps are stored (`createPlan` in src/actions/index.js).
    const drafts = Array.from({ length: 6 }, (_, idx) => ({
      title: `Refund step ${idx}`,
      workerType: 'research',
      dependsOn: [],
    }));
    const gated = applyBlastGate({ run, steps: drafts });
    assert.equal(gated.inserted, true);
    const stored = await store.createSteps(run.runId, gated.steps);
    const gate = stored.find((step) => step.workerType === 'approval');
    assert.equal(gate.idx, 6);

    // Saved, not started. Before the fix `gateNote` was '' here: the card
    // is recomputed from stored steps, which already hold the gate.
    let detail = await loadRun(run.runId);
    assert.equal(detail.blast.appearance, 'warning');
    assert.equal(
      detail.blast.gateNote,
      'Step 6 ("Approve blast radius") is the approval gate. Steps 0, 1, 2, 3, 4 and 5 wait for a person to approve it first. To approve, move its child issue to Done; that issue is created when the run starts.',
    );

    // After Dispatch the gate has its child issue.
    await store.updateRun(run.runId, { status: 'awaiting-review' });
    await store.updateStep(gate.stepId, { status: 'waiting', childIssueKey: 'PAY-122' });
    detail = await loadRun(run.runId);
    assert.equal(detail.blast.appearance, 'warning');
    assert.match(detail.blast.gateNote, /^Step 6 \("Approve blast radius"\) is the approval gate\. Steps 0, 1, 2, 3, 4 and 5 wait for a person to approve it first\. To approve, move PAY-122 to Done\.$/);

    // Approved. The six steps still score 6, so `buildGate` asks for a gate
    // again; the stored gate wins and the note does not say they still wait.
    await store.updateRun(run.runId, { status: 'running' });
    await store.updateStep(gate.stepId, { status: 'done' });
    detail = await loadRun(run.runId);
    assert.equal(detail.blast.appearance, 'information');
    assert.equal(
      detail.blast.gateNote,
      'Step 6 ("Approve blast radius") was approved: PAY-122 was moved to Done, so steps 0, 1, 2, 3, 4 and 5 could start.',
    );
  } finally {
    resetStore();
  }
});
