import assert from 'node:assert/strict';
import test from 'node:test';

import {
  dependencyIndent,
  graphRowCopy,
  hasSeveralWaves,
  layoutDependencyGraph,
  planRowAfter,
  planRowContext,
} from '../graph.js';
import { awaitingReviewCopy, lozengeAppearance, stepWhy } from '../status.js';

test('layout indents a chain and a diamond, and skips summarize', () => {
  const nodes = layoutDependencyGraph([
    { stepId: 'a', idx: 0, title: 'Research A', workerType: 'research', status: 'done', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'Research B', workerType: 'research', status: 'running', dependsOn: [] },
    { stepId: 'c', idx: 2, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0, 1] },
    { stepId: 'd', idx: 3, title: 'Check', workerType: 'check-deps', status: 'waiting', dependsOn: [2] },
    { stepId: 's', idx: 4, title: 'Summarize', workerType: 'summarize', status: 'queued', dependsOn: [] },
  ]);

  assert.deepEqual(nodes.map((node) => [node.idx, node.depth, node.status]), [
    [0, 0, 'done'],
    [1, 0, 'running'],
    [2, 1, 'waiting'],
    [3, 2, 'waiting'],
  ]);
  assert.equal(dependencyIndent(0), '');
  assert.equal(dependencyIndent(2), '· · ');
  assert.equal(lozengeAppearance('waiting'), 'new');
});

test('layout order stays put when only status or why changes', () => {
  const planned = [
    { stepId: 'c', idx: 2, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0, 1], wave: 2, why: '' },
    { stepId: 'a', idx: 0, title: 'Research A', workerType: 'research', status: 'done', dependsOn: [], wave: 2 },
    { stepId: 'b', idx: 1, title: 'Research B', workerType: 'research', status: 'running', dependsOn: [], wave: 1 },
    { stepId: 's', idx: 3, title: 'Summarize', workerType: 'summarize', status: 'queued', dependsOn: [], wave: 9 },
  ];
  const first = layoutDependencyGraph(planned);
  const refreshed = layoutDependencyGraph([...planned].reverse().map((step) => ({
    ...step,
    status: step.status === 'done' ? 'failed' : 'running',
    why: 'Lesson les-1: last run blocked on billing, so added a check-deps step first',
    error: { code: 'WATCHDOG_ATTEMPTS_EXHAUSTED', message: 'deadline passed' },
    attempt: 3,
  })));

  const shape = (nodes) => nodes.map((node) => ({
    stepId: node.stepId,
    idx: node.idx,
    depth: node.depth,
    wave: node.wave,
    title: node.title,
    dependsOn: node.dependsOn,
  }));
  assert.deepEqual(shape(first), shape(refreshed));
  // Wave is shown, not sorted. Idx 0 (wave 2) stays before idx 1 (wave 1).
  assert.deepEqual(first.map((node) => node.idx), [0, 1, 2]);
  assert.deepEqual(first.map((node) => node.wave), [2, 1, 2]);
  assert.deepEqual(first.map((node) => node.status), ['done', 'running', 'waiting']);
  assert.deepEqual(refreshed.map((node) => node.status), ['failed', 'running', 'running']);
  assert.ok(refreshed.every((node) => node.workerType !== 'summarize'));
});

test('plan rows read as steps, and show the wave only when there are several', () => {
  const nodes = layoutDependencyGraph([
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0] },
    { stepId: 'c', idx: 2, title: 'Check', workerType: 'check-deps', status: 'waiting', dependsOn: [0, 1] },
  ]);
  assert.equal(hasSeveralWaves(nodes), false);
  assert.deepEqual(nodes.map((node) => graphRowCopy(node, hasSeveralWaves(nodes))), [
    { label: 'Step 0: Research', after: 'finished' },
    { label: '· Step 1: Draft', after: 'waits for step 0' },
    { label: '· · Step 2: Check', after: 'waits for steps 0, 1' },
  ]);

  const waved = layoutDependencyGraph([
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [], wave: 1 },
    { stepId: 'b', idx: 1, title: 'Follow-up', workerType: 'research', status: 'queued', dependsOn: [0], wave: 2 },
  ]);
  assert.equal(hasSeveralWaves(waved), true);
  assert.equal(graphRowCopy(waved[1], true).label, '· Wave 2 · Step 1: Follow-up');
  assert.equal(graphRowCopy({ idx: 3, title: '', depth: 0, wave: 1, dependsOn: [] }).label, 'Step 3');
  assert.equal(hasSeveralWaves(null), false);
});

/**
 * @param {Array<object>} steps
 * @param {object} [run]
 * @param {Array<object>} [events]
 */
function hints(steps, run = { status: 'running' }, events = []) {
  const nodes = layoutDependencyGraph(steps);
  const context = planRowContext(nodes, run, events);
  return Object.fromEntries(nodes.map((node) => [node.idx, graphRowCopy(node, false, context).after]));
}

test('each step state gets a hint that matches it', () => {
  const after = hints([
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'Queued', workerType: 'research', status: 'queued', dependsOn: [0], attempt: 0 },
    { stepId: 'c', idx: 2, title: 'Queued again', workerType: 'research', status: 'queued', dependsOn: [], attempt: 2 },
    { stepId: 'd', idx: 3, title: 'Running', workerType: 'research', status: 'running', dependsOn: [0], attempt: 0 },
    { stepId: 'e', idx: 4, title: 'Running again', workerType: 'research', status: 'running', dependsOn: [], attempt: 1 },
    { stepId: 'f', idx: 5, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0, 3, 4] },
    { stepId: 'g', idx: 6, title: 'Blocked', workerType: 'research', status: 'blocked', dependsOn: [] },
    { stepId: 'h', idx: 7, title: 'Failed', workerType: 'research', status: 'failed', dependsOn: [], attempt: 3 },
  ]);
  assert.deepEqual(after, {
    0: 'finished',
    1: 'queued to run',
    2: 'queued to run again (retry 2)',
    3: 'running now',
    4: 'running again (retry 1)',
    // Step 0 is done, so only the two unfinished steps are named.
    5: 'waits for steps 3, 4',
    6: 'stopped, see the banner above',
    7: 'stopped, see the banner above',
  });
  assert.ok(Object.values(after).every((text) => !/right away/.test(text)));
  assert.doesNotMatch(after[0], /start/);
});

test('a waiting step names one step, and reads "about to start" once none is left', () => {
  const after = hints([
    { stepId: 'a', idx: 0, title: 'A', workerType: 'research', status: 'done', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'B', workerType: 'research', status: 'running', dependsOn: [] },
    { stepId: 'c', idx: 2, title: 'C', workerType: 'draft-spec', status: 'waiting', dependsOn: [1] },
    { stepId: 'd', idx: 3, title: 'D', workerType: 'draft-spec', status: 'waiting', dependsOn: [0] },
  ]);
  assert.equal(after[2], 'waits for step 1');
  assert.equal(after[3], 'about to start');
  // Without a context the row still lists every dependency.
  assert.equal(planRowAfter({ status: 'waiting', dependsOn: [0, 1] }), 'waits for steps 0, 1');
});

test('a waiting approval gate says it waits for a person, like the banner', () => {
  // Seen live on 2026-12-06 (run 5c9ad233 on PAY-2): this row read "starts right away".
  const gate = {
    stepId: 'g', idx: 2, title: 'Approve the refund change', workerType: 'approval',
    status: 'waiting', dependsOn: [], childIssueKey: 'PAY-69',
  };
  const steps = [
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'Apply', workerType: 'jira-update', status: 'waiting', dependsOn: [0, 2] },
    gate,
  ];
  const after = hints(steps);
  assert.equal(after[2], 'waits for a person to move PAY-69 to Done');
  assert.equal(after[1], 'waits for step 2');
  const banner = awaitingReviewCopy({ run: { status: 'running' }, steps });
  assert.match(banner.gate.body, /Move PAY-69 to Done/);
  assert.equal(stepWhy(gate), 'Move PAY-69 to Done to approve "Approve the refund change".');

  const noIssue = hints([{ ...gate, childIssueKey: undefined }]);
  assert.equal(noIssue[2], 'waits for a person, its issue is not created yet');

  // A blast gate can also wait on steps first.
  const gated = hints([
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'running', dependsOn: [] },
    { ...gate, dependsOn: [0] },
  ]);
  assert.equal(gated[2], 'waits for step 0, then for a person');

  // An approved gate is just done.
  assert.equal(hints([{ ...gate, status: 'done' }])[2], 'finished');
});

test('before Dispatch, queued rows say what starts them', () => {
  const after = hints([
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'queued', dependsOn: [] },
    { stepId: 'b', idx: 1, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0] },
  ], { status: 'planning' });
  assert.deepEqual(after, {
    0: 'starts after you confirm the Dispatch run card',
    1: 'waits for step 0',
  });
});

test('a forked run marks its copied steps, and only those', () => {
  const run = { status: 'running', forkedFromRunId: 'run-old', forkedFromStepIdx: 1 };
  const events = [
    { kind: 'step.succeeded', stepIdx: 0, detail: { copiedFromRunId: 'run-old' } },
    { kind: 'run.forked', stepIdx: 1, detail: { forkedFromRunId: 'run-old', stepIdx: 1, edited: true, rerun: [1, 2] } },
  ];
  const steps = [
    { stepId: 'a', idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [], childIssueKey: 'PAY-10' },
    { stepId: 'b', idx: 1, title: 'Draft', workerType: 'draft-spec', status: 'done', dependsOn: [0] },
    { stepId: 'c', idx: 2, title: 'Check', workerType: 'check-deps', status: 'running', dependsOn: [1] },
  ];
  assert.deepEqual(hints(steps, run, events), {
    0: 'copied from the earlier run, not run again',
    // Step 1 was re-run in this run with new input, so it is not "copied".
    1: 'finished',
    2: 'running now',
  });
  // Without the fork event, nothing claims to be copied.
  assert.equal(hints(steps, run, [])[0], 'finished');
  // A run that is not a fork ignores a stray event.
  assert.equal(hints(steps, { status: 'running' }, events)[0], 'finished');
});

test('queued and running retries read the same in the hint and the hover', () => {
  assert.equal(stepWhy({ status: 'queued', attempt: 2 }), 'Queued to run again (retry 2).');
  assert.equal(stepWhy({ status: 'running', attempt: 2 }), 'Running again (retry 2).');
  assert.equal(planRowAfter({ status: 'queued', attempt: 2 }), 'queued to run again (retry 2)');
  assert.equal(planRowAfter({ status: 'running', attempt: 2 }), 'running again (retry 2)');
});
