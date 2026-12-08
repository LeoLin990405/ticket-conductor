/**
 * Planning recall follows the `recall-memory` rule: a planner lesson is
 * returned only when a person accepted it.
 *
 * Live check of main b92b452 on development (2026-12-07, runs R1 a9a69b88
 * and R2 1596e4c0, line L1 of docs/RECORDING.md): the Rovo reply named a
 * stale "watchdog retry" lesson and not decision c2748d4e. Before #155 the
 * watchdog had written 12 Proposed "watchdog retry" lessons on PAY for
 * plans that were saved and never started. Each one quotes the run goal.
 *
 * `plan-split` called `recall` without `acceptedLessonsOnly`, so its
 * `recalledMemories` (which the prompts tell the agent to mention) held
 * Proposed and Rejected lessons, scored on their full stored text, envelope
 * JSON included. With the fixture below, before this change:
 *
 *   recalledMemories: 2
 *    - lesson  "Last run needed a watchdog retry on stuck step "Summarize
 *               refund risks" (research) while working on "Refunds are
 *               idempotent on the payment id, …" … [Conductor lesson] {…}"
 *               (985 bytes)
 *    - decision "A refund is idempotent on the payment id; …" (107 bytes)
 *
 * The lesson ranked first because it repeats every goal word. Only one fit
 * the 1536-byte budget, so the decision still came second here: Proposed
 * lessons led the list, they did not push the decision out of it.
 *
 * Only the store and the effect queue are faked.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { planSplit, recallMemory } from '../actions/index.js';
import { resetEffectDependencies, setEffectQueue } from '../effects/index.js';
import { LESSON_PREFIX } from '../memory/lessonText.js';
import { acceptLesson, recordFailureLesson, rejectLesson } from '../memory/lessons.js';
import { createMemoryStore, resetStore, setStore } from '../store/index.js';

/** The goal every PAY-1 line in docs/RECORDING.md states. */
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/** Decision c2748d4e as recorded on PAY on 2026-12-04 (text as the card quoted it). */
const DECISION = 'A refund is idempotent on the payment id; a repeat request returns the original refund and its ledger line.';

/** Line L1: three steps, step 2 waits for step 1, step 3 starts with the run. */
const L1 = JSON.stringify([
  { title: 'Find refund work already on this Epic', workerType: 'research', input: 'project = PAY AND labels = refunds ORDER BY created ASC', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds. The idempotency key is the payment id.', dependsOn: [0] },
  { title: 'Check the payment capture dependency', workerType: 'check-deps', input: 'Refunds require a captured payment. Name the blocking issue in PAY.', dependsOn: [] },
]);

/** Twelve step titles from saved-only PAY-1 plans, one stale lesson each. */
const STUCK_STEPS = [
  ['Find refund work already on this Epic', 'research'],
  ['Draft the refund API', 'draft-spec'],
  ['Check the payment capture dependency', 'check-deps'],
  ['Draft the ledger rule', 'draft-spec'],
  ['Check the duplicate webhook bug', 'check-deps'],
  ['List decisions to remember', 'research'],
  ['Search refunds with a broken query', 'research'],
  ['Approve blast radius', 'approval'],
  ['Find refund issues', 'research'],
  ['Draft the webhook rule', 'draft-spec'],
  ['Check the ledger dependency', 'check-deps'],
  ['Summarize refund risks', 'research'],
];

/**
 * PAY as the live check found it: the decision from 12-04, then 12 Proposed
 * watchdog lessons that quote the goal, newer than the decision.
 */
async function payWithStaleLessons() {
  let now = Date.parse('2026-12-04T10:00:00Z');
  const clock = () => now;
  const store = createMemoryStore({ now: clock });
  setStore(store);
  setEffectQueue({ async push() { return { ok: true }; } });
  const decision = await store.addMemory({
    projectKey: 'PAY',
    memType: 'decision',
    scope: 'project',
    text: DECISION,
    sourceIssue: 'PAY-1',
  });
  const lessons = [];
  for (const [index, [title, workerType]] of STUCK_STEPS.entries()) {
    now += 60_000;
    lessons.push(await recordFailureLesson({
      run: { runId: `saved-${index}`, projectKey: 'PAY', epicKey: 'PAY-1', goal: GOAL },
      step: { title, workerType },
      kind: 'watchdog-retry',
      store,
    }, { store, now: clock }));
  }
  now += 60_000;
  return {
    store,
    decision,
    lessons,
    deps: { store, now: clock },
    tick() { now += 60_000; },
  };
}

function cleanup() {
  resetEffectDependencies();
  resetStore();
}

test('plan-split recall: 12 proposed watchdog lessons and a rejected one do not reach the agent; the decision does', async () => {
  try {
    const pay = await payWithStaleLessons();
    assert.equal(pay.lessons.length, 12);
    assert.ok(pay.lessons.every((lesson) => lesson.rawStatus === 'proposed'));
    assert.ok(pay.lessons.every((lesson) => lesson.summary.includes('Refunds are idempotent on the payment id')));
    // A rejected lesson is no better than a proposed one.
    await rejectLesson({ projectKey: 'PAY', lessonId: pay.lessons[11].lessonId }, pay.deps);
    pay.tick();

    const planned = await planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, stepsJson: L1 });

    assert.deepEqual(
      planned.recalledMemories.map((memory) => [memory.memType, memory.memId]),
      [['decision', pay.decision.memId]],
    );
    const agentText = JSON.stringify(planned.recalledMemories);
    assert.doesNotMatch(agentText, /watchdog/i);
    assert.equal(agentText.includes(LESSON_PREFIX), false);

    // Unchanged: no lesson changed the plan, and the decision is the one
    // "Memory …" line on the draft-spec input (the spec's Context line).
    assert.deepEqual(planned.usedLessons, []);
    assert.deepEqual(planned.usedMemory, [pay.decision.memId]);
    assert.match(planned.steps[1].input, new RegExp(`Memory ${pay.decision.memId} \\(confidence 0\\.75, scope project\\): A refund is idempotent`));
    for (const step of planned.steps) {
      assert.doesNotMatch(String(step.input), /watchdog/i);
    }

    // The two Rovo reads now agree.
    const recalled = await recallMemory({ projectKey: 'PAY', query: GOAL });
    assert.deepEqual(
      recalled.memories.map((memory) => memory.memId),
      planned.recalledMemories.map((memory) => memory.memId),
    );
  } finally {
    cleanup();
  }
});

test('plan-split recall: an accepted lesson still changes the plan and is recalled as prose next to the decision', async () => {
  try {
    const pay = await payWithStaleLessons();
    // Shot 4: the L3 run failed on the broken JQL, and a person accepts it.
    const failed = await recordFailureLesson({
      run: { runId: 'l3-run', projectKey: 'PAY', epicKey: 'PAY-1', goal: GOAL },
      step: { title: 'Search refunds with a broken query', workerType: 'research' },
      error: new Error('Jira JQL search failed with HTTP 400: Error in the JQL Query: Expecting a field name but got \'AND\'.'),
      kind: 'step-failed',
    }, pay.deps);
    pay.tick();
    const accepted = await acceptLesson({ projectKey: 'PAY', lessonId: failed.lessonId }, pay.deps);
    assert.equal(accepted.status, 'accepted');
    pay.tick();

    const planned = await planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, stepsJson: L1 });

    // The lesson path is the same as before: the accepted lesson is applied
    // and cited, and the decision is still a constraint on the draft-spec.
    assert.deepEqual(planned.usedLessons, [accepted.lessonId]);
    assert.match(planned.planCard, new RegExp(`Used lessons: ${accepted.lessonId}`));
    assert.deepEqual(planned.usedMemory, [pay.decision.memId]);

    const byId = new Map(planned.recalledMemories.map((memory) => [memory.memId, memory]));
    assert.ok(byId.has(pay.decision.memId), 'decision recalled');
    assert.ok(byId.has(accepted.lessonId), 'accepted lesson recalled');
    assert.equal(planned.recalledMemories.length, 2);
    const lesson = byId.get(accepted.lessonId);
    assert.equal(lesson.memType, 'lesson');
    assert.equal(lesson.text.includes(LESSON_PREFIX), false);
    assert.equal(lesson.scope, 'project');
    assert.doesNotMatch(JSON.stringify(planned.recalledMemories), /watchdog/i);
  } finally {
    cleanup();
  }
});
