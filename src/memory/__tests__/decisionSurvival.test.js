/**
 * A recorded decision must stay readable however many lessons, lesson
 * versions and playbooks a project collects after it.
 *
 * Every project read takes the newest MEMORY_LIST_CAP (50) rows of the
 * `by-project` index. On main at 88454c4 a recorded decision shared those
 * 50 rows with failure lessons, every lesson version a person makes
 * (accept, upvote, edit), and playbooks. Live on PAY, decision c2748d4e
 * (2026-12-04) was out of the window by 2026-12-07.
 *
 * Recorded decisions now live under `<project>#decisions`
 * (decisionsKey), which only record-decision writes. Plan-time reads add
 * that partition. A decision recorded before this change, still in the
 * project partition, is moved there by the next write that would push it
 * out.
 *
 * The first test only counts rows. The survival tests fail on 88454c4:
 * the cycle that loses the decision is the one the count predicts.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { MEMORY_LIST_CAP } from '../../store/storeCore.js';
import { resetWorkerTypes } from '../../worker/index.js';
import { planSplit, recallMemory, recordDecision } from '../../actions/index.js';
import { loadRun } from '../../resolvers/panelData.js';
import { acceptLesson, listLessons, recordFailureLesson } from '../lessons.js';
import { goalWithPlaybookName, savePlaybookFromRun } from '../playbook.js';
import { record } from '../index.js';

const DECISION = 'A refund is idempotent on the payment id, and a duplicate refund request returns the original ledger line.';
const QUERY = 'Refunds are idempotent on the payment id.';
const REFUND_STEPS = [
  { title: 'Find refund work already on this epic', workerType: 'research', input: 'refunds', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds', dependsOn: [0] },
];
// Failure runs and playbooks are on another goal. Their words do not
// overlap the refund query, so a lesson cannot outrank the decision in
// recall's top 5: only the window can hide it.
const OTHER_GOAL = 'Print warehouse labels for the courier batch';
const LABEL_STEPS = [
  { title: 'Collect the label batch', workerType: 'research', input: 'labels', dependsOn: [] },
  { title: 'Draft the label printer change', workerType: 'draft-spec', input: 'printer', dependsOn: [0] },
];

/** A store whose clock moves one second per call, as a live site would. */
function installTickingStore() {
  let now = 1_765_000_000_000;
  const clock = () => (now += 1000);
  const store = createMemoryStore({ now: clock });
  setStore(store);
  return { store, clock };
}

function cleanUp() {
  resetStore();
  resetWorkerTypes();
}

/**
 * One failed run: a step fails with a new message, which is a new
 * proposed lesson (one row).
 */
async function failureRun(store, clock, index) {
  const run = await store.createRun({ epicKey: 'PAY-7', projectKey: 'PAY', goal: OTHER_GOAL, createdBy: 'acct' });
  return recordFailureLesson({
    store,
    run,
    step: { runId: run.runId, title: `Print label batch ${index}`, workerType: 'research' },
    error: new Error(`label printer ${index} timed out`),
  }, { now: clock });
}

/** A person accepts the newest failure lesson: one more version row. */
async function acceptNewest(store, clock, lessonId) {
  return acceptLesson({ projectKey: 'PAY', lessonId }, { store, now: clock });
}

/**
 * A named run finished and saved its playbook. Three names rotate, so
 * most saves supersede an older version (one row each either way).
 */
async function savePlaybook(store, clock, index) {
  const run = await store.createRun({
    epicKey: 'PAY-7',
    projectKey: 'PAY',
    goal: goalWithPlaybookName(OTHER_GOAL, `label-batch-${index % 3}`),
    createdBy: 'acct',
  });
  const saved = await savePlaybookFromRun({
    store,
    run: { ...run, status: 'done' },
    steps: LABEL_STEPS.map((step, idx) => ({ ...step, idx })),
    now: clock(),
  });
  assert.equal(saved.saved, true, `playbook ${index} saved`);
  return saved;
}

/** Filming-week mix: a failed run, its lesson accepted, a playbook saved. */
async function busyCycle(store, clock, index) {
  const lesson = await failureRun(store, clock, index);
  await acceptNewest(store, clock, lesson.lessonId);
  await savePlaybook(store, clock, index);
}

async function projectRowCount(store) {
  return (await store.listMemoriesByProject('PAY', { fresh: true, limit: 1000 })).length;
}

async function planRefunds() {
  return planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Ship the refunds API for payments', steps: REFUND_STEPS });
}

/** recall-memory and plan-split both still see the decision. */
async function assertDecisionReadable(store, memId, label) {
  const recalled = await recallMemory({ projectKey: 'PAY-1', query: QUERY });
  const recalledIds = recalled.memories.map((memory) => memory.memId);
  assert.ok(recalledIds.includes(memId), `${label}: recall-memory found the decision`);
  const shown = recalled.memories.find((memory) => memory.memId === memId);
  assert.equal(shown.projectKey, 'PAY', `${label}: recall shows the Jira project`);

  const planned = await planRefunds();
  assert.ok(
    planned.recalledMemories.some((memory) => memory.memId === memId),
    `${label}: plan-split recalled the decision`,
  );
  assert.ok(planned.usedMemory.includes(memId), `${label}: plan-split applied the decision`);
  const draft = (await store.listSteps(planned.runId)).find((step) => step.workerType === 'draft-spec');
  assert.match(JSON.stringify(draft.input), new RegExp(`Memory ${memId}`), `${label}: the draft step carries it`);
  return planned;
}

// Rows each operation adds to the project partition, the 50 rows every
// read takes. A decision stored there is gone once 50 newer rows exist,
// so it survives floor(49 / rows) cycles and is lost in the next one.
const COSTS = [
  { name: 'failed run, new message', rows: 1, cycle: (store, clock, index) => failureRun(store, clock, index) },
  {
    name: 'failed run + lesson accepted',
    // Was 2. The accept moves the replaced Proposed version to
    // `PAY#history` (historyKey), so only the new version stays.
    rows: 1,
    cycle: async (store, clock, index) => acceptNewest(store, clock, (await failureRun(store, clock, index)).lessonId),
  },
  { name: 'playbook saved', rows: 1, cycle: (store, clock, index) => savePlaybook(store, clock, index) },
  // Was 3, for the same reason.
  { name: 'failed run + accept + playbook', rows: 2, cycle: busyCycle },
];

/** Cycle in which a decision in the project partition leaves the window. */
function lostInCycle(rowsPerCycle) {
  return Math.floor((MEMORY_LIST_CAP - 1) / rowsPerCycle) + 1;
}

test('count: rows each filming-week operation adds to the 50-row project window', async (t) => {
  for (const cost of COSTS) {
    const { store, clock } = installTickingStore();
    try {
      const before = await projectRowCount(store);
      for (let index = 0; index < 4; index += 1) {
        await cost.cycle(store, clock, index);
      }
      const perCycle = ((await projectRowCount(store)) - before) / 4;
      assert.equal(perCycle, cost.rows, cost.name);
      t.diagnostic(`${cost.name}: ${perCycle} row(s) per cycle; a decision in the project partition is lost in cycle ${lostInCycle(perCycle)}`);
    } finally {
      cleanUp();
    }
  }
  // A repeat of the same failure is a no-op: it adds no row.
  const { store, clock } = installTickingStore();
  try {
    await failureRun(store, clock, 1);
    const before = await projectRowCount(store);
    await failureRun(store, clock, 1);
    assert.equal(await projectRowCount(store), before);
  } finally {
    cleanUp();
  }
  assert.equal(lostInCycle(3), 17);
  assert.equal(lostInCycle(2), 25);
  assert.equal(lostInCycle(1), 50);
});

test('a recorded decision survives three times the busy cycles that used to push it out', async () => {
  const { store, clock } = installTickingStore();
  try {
    const { memId } = await recordDecision({ epicKey: 'PAY-1', projectKey: 'PAY', text: DECISION, type: 'decision' });
    // 88454c4 lost the decision in cycle 17 (3 rows per cycle). Run 3x
    // that, and check after every cycle: 153 rows of lessons, lesson
    // versions and playbooks.
    const cycles = 3 * lostInCycle(3);
    for (let index = 0; index < cycles; index += 1) {
      await busyCycle(store, clock, index);
      await assertDecisionReadable(store, memId, `cycle ${index + 1}`);
    }
    // Replaced lesson versions now leave the project partition, so each
    // busy cycle adds 2 rows there, not 3.
    assert.ok((await projectRowCount(store)) >= cycles * 2);

    // Lessons tab still lists every failure lesson head it can read.
    const lessons = await listLessons({ projectKey: 'PAY' }, { store, now: clock });
    assert.ok(lessons.length > 0);

    // Panel Memory tab: a run on PAY-1 lists the decision as a memory of
    // its Epic, under the Jira project key.
    const planned = await planRefunds();
    const detail = await loadRun(planned.runId);
    assert.deepEqual(detail.usedMemory, [memId]);
    const listed = detail.memories.find((memory) => memory.memId === memId);
    assert.ok(listed, 'panel lists the decision');
    assert.equal(listed.projectKey, 'PAY');
  } finally {
    cleanUp();
  }
});

test('a decision under the project key from before this change stays readable and moves once', async () => {
  const { store, clock } = installTickingStore();
  try {
    // What record-decision wrote on 88454c4 (site: e24ad039): a decision
    // row in the project partition, no runId.
    const legacy = await store.addMemory({
      memId: 'e24ad039-legacy',
      projectKey: 'PAY',
      scope: 'project',
      memType: 'decision',
      text: DECISION,
      sourceIssue: 'PAY-1',
      validUntil: 0,
    });
    // Readable before any write, and listed once.
    const first = await recallMemory({ projectKey: 'PAY', query: QUERY });
    assert.deepEqual(first.memories.map((memory) => memory.memId), [legacy.memId]);

    const cycles = 3 * lostInCycle(3);
    for (let index = 0; index < cycles; index += 1) {
      await busyCycle(store, clock, index);
      await assertDecisionReadable(store, legacy.memId, `legacy cycle ${index + 1}`);
    }
    // Same memId, same text, same createdAt; one row in all, not a copy.
    const rows = await store.listMemoriesByProject('PAY', { fresh: true, limit: 1000 });
    assert.equal(rows.some((memory) => memory.memId === legacy.memId), false);
    const recalled = await recallMemory({ projectKey: 'PAY', query: QUERY });
    assert.deepEqual(recalled.memories.map((memory) => memory.memId), [legacy.memId]);
    assert.equal(recalled.memories[0].text, DECISION);
  } finally {
    cleanUp();
  }
});

test('a fact recorded by hand also moves an old decision before it can push it out', async () => {
  const { store } = installTickingStore();
  try {
    const legacy = await store.addMemory({
      projectKey: 'PAY', scope: 'project', memType: 'decision', text: DECISION, sourceIssue: 'PAY-1', validUntil: 0,
    });
    for (let index = 0; index < MEMORY_LIST_CAP + 5; index += 1) {
      await record({ projectKey: 'PAY', epicKey: 'PAY-2', type: 'fact', text: `Shipping label fact ${index}` });
    }
    const recalled = await recallMemory({ projectKey: 'PAY', query: QUERY });
    assert.ok(recalled.memories.some((memory) => memory.memId === legacy.memId));
  } finally {
    cleanUp();
  }
});

test('a failed move does not fail the lesson write; the decision stays readable and moves on the next write', async () => {
  const { store, clock } = installTickingStore();
  const realAdd = store.addMemory;
  let failMoves = 1;
  store.addMemory = async (memory) => {
    if (failMoves > 0 && memory.projectKey === 'PAY#decisions' && memory.memId === 'old-decision') {
      failMoves -= 1;
      throw new Error('KVS 500');
    }
    return realAdd(memory);
  };
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await realAdd({
      memId: 'old-decision', projectKey: 'PAY', scope: 'project', memType: 'decision', text: DECISION, sourceIssue: 'PAY-1', validUntil: 0,
    });
    const lesson = await failureRun(store, clock, 1);
    assert.equal(lesson.op, 'add', 'the lesson was still written');
    assert.match(warnings.join('\n'), /could not move decision old-decision/);
    const inProject = await store.listMemoriesByProject('PAY', { fresh: true });
    assert.ok(inProject.some((memory) => memory.memId === 'old-decision'), 'still in the project partition');
    assert.ok((await recallMemory({ projectKey: 'PAY', query: QUERY })).memories.some((memory) => memory.memId === 'old-decision'));

    await failureRun(store, clock, 2);
    const moved = await store.listMemoriesByProject('PAY#decisions', { fresh: true });
    assert.deepEqual(moved.map((memory) => memory.memId), ['old-decision']);
  } finally {
    console.warn = warn;
    cleanUp();
  }
});

test('a decision write-back stored for a run stays in the project partition', async () => {
  // Only record-decision rows (no runId) move. A summarize decision has a
  // run id and exists only with CONDUCTOR_LLM on; it keeps its old place.
  const { store } = installTickingStore();
  try {
    const run = await store.createRun({ epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Refunds', createdBy: 'acct' });
    await store.addMemory({ projectKey: 'PAY', scope: 'project', memType: 'decision', text: DECISION, sourceIssue: 'PAY-1', runId: run.runId });
    await failureRun(store, () => Date.now(), 1);
    assert.deepEqual(await store.listMemoriesByProject('PAY#decisions', { fresh: true }), []);
  } finally {
    cleanUp();
  }
});
