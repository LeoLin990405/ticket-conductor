import assert from 'node:assert/strict';
import test from 'node:test';

import { dependencyIndent, graphRowCopy, hasSeveralWaves, layoutDependencyGraph } from '../graph.js';
import { lozengeAppearance } from '../status.js';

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
    { label: 'Step 0: Research', after: 'starts right away' },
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
