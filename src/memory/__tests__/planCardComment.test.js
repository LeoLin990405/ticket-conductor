/**
 * The `[Conductor plan]` Epic comment and the lesson citation, as people
 * read them. Dress rehearsal on development 5.46.0, 2026-12-07, shot 13
 * (run b275baf4): the comment printed the lesson and memory UUIDs and
 * Jira's raw JSON error, and said "failed" twice:
 *
 *   Used lessons: 45848b91-…
 *   Lesson 45848b91-… (confidence 0.80, scope project): last run failed on
 *   step "…" (research) failed: Jira JQL search failed with HTTP 400:
 *   {"errorMessages":[…]}, so moved the check-deps step to the front
 *   Used memories: c2748d4e-…
 *
 * What stays as it was, and is asserted here:
 * - the lesson `cause` and `dedupeKey` (the merge key) keep the raw error;
 * - `planCard` keeps its machine lines with ids (the panel parses them);
 * - L1 (which already has a check-deps step) gets that step moved to the
 *   front, not a fourth step. That is the design since #35; the runbook's
 *   shot 13 "four rows" expectation was written for a plan without one.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  acceptLesson,
  applyMemoriesToPlan,
  listLessons,
  recordFailureLesson,
} from '../lessons.js';
import {
  buildPlanCardComment,
  dedupeKeyFor,
  PLAN_CARD_HEADER,
  readableCause,
} from '../lessonText.js';
import { createMemoryStore } from '../../store/index.js';

const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';
// The error the shot 4 run (L3, mistyped query) failed with live.
const JQL_ERROR = 'Jira JQL search failed with HTTP 400: {"errorMessages":["Error in the JQL Query: Expecting a field name but got \'AND\' at line 1, character 18."],"errors":{}}';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// docs/RECORDING.md, line L1: three steps, the third is check-deps and
// starts with the run.
const L1_STEPS = [
  { title: 'Find refund work already on this Epic', workerType: 'research', input: 'project = PAY AND labels = refunds ORDER BY created ASC', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds. The idempotency key is the payment id.', dependsOn: [0] },
  { title: 'Check the payment capture dependency', workerType: 'check-deps', input: 'Refunds require a captured payment. Name the blocking issue in PAY.', dependsOn: [] },
];

/**
 * The shot 4 lesson, accepted (shot 12), plus one saved decision.
 *
 * @returns {Promise<{store: object, lessonId: string, memId: string}>}
 */
async function acceptedShot4Lesson() {
  const store = createMemoryStore();
  const run = await store.createRun({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: GOAL,
    createdBy: 'account-1',
  });
  const lesson = await recordFailureLesson({
    store,
    run,
    step: { runId: run.runId, title: 'Search refunds with a mistyped query', workerType: 'research' },
    status: 'failed',
    error: { message: JQL_ERROR },
  });
  // Accepting writes a new version; the plan cites that version's id.
  const accepted = await acceptLesson({ lessonId: lesson.lessonId, projectKey: 'PAY' }, { store });
  const memory = await store.addMemory({
    projectKey: 'PAY',
    scope: 'project',
    memType: 'decision',
    text: 'A refund is idempotent on the payment id.',
    sourceIssue: 'PAY-1',
  });
  return { store, lessonId: accepted.lessonId, memId: memory.memId };
}

test('readableCause names the failed step and drops the raw error; other causes are unchanged', () => {
  assert.equal(
    readableCause(`step "Search refunds with a mistyped query" (research) failed: ${JQL_ERROR}`),
    'step "Search refunds with a mistyped query" (research)',
  );
  assert.equal(
    readableCause('step "Draft "v2" spec" (draft-spec) blocked: Jira 500'),
    'step "Draft "v2" spec" (draft-spec)',
  );
  assert.equal(readableCause('missing access to billing-api'), 'missing access to billing-api');
  assert.equal(readableCause('stuck step "Draft the refund API" (draft-spec)'), 'stuck step "Draft the refund API" (draft-spec)');
  assert.equal(readableCause('draft-spec needs a person'), 'draft-spec needs a person');
});

test('shot 13: L1 after the accepted lesson keeps 3 rows with check-deps moved to step 0', async () => {
  const { store, lessonId, memId } = await acceptedShot4Lesson();
  const plan = await applyMemoriesToPlan({
    projectKey: 'PAY',
    epicKey: 'PAY-1',
    goal: GOAL,
    steps: L1_STEPS,
    maxSteps: 8,
  }, { store });

  // Moved, not added: L1 already has a check-deps step.
  assert.deepEqual(
    plan.steps.map((step) => [step.title, step.workerType, step.dependsOn]),
    [
      ['Check the payment capture dependency', 'check-deps', []],
      ['Find refund work already on this Epic', 'research', [0]],
      ['Draft the refund API', 'draft-spec', [0, 1]],
    ],
  );
  assert.deepEqual(plan.usedLessons, [lessonId]);
  assert.deepEqual(plan.usedMemory, [memId]);

  // The machine lines keep their ids. The panel strips the prefix.
  assert.equal(
    plan.planCard,
    [
      `Used lessons: ${lessonId}`,
      `Lesson ${lessonId} (confidence 0.80, scope project): last run failed on step "Search refunds with a mistyped query" (research), so moved the check-deps step to the front and made the other steps wait for it`,
      `Used memories: ${memId}`,
    ].join('\n'),
  );
  assert.doesNotMatch(plan.planCard, /errorMessages|HTTP 400|\) failed:/);

  // The Epic comment reads as sentences, with no ids and no JSON.
  const comment = buildPlanCardComment(plan.planCard);
  assert.equal(
    comment.bodyText,
    [
      PLAN_CARD_HEADER,
      'A past lesson changed this plan before it was saved.',
      'Past lesson (this project, confidence 0.80): Last run failed on step "Search refunds with a mistyped query" (research), so moved the check-deps step to the front and made the other steps wait for it.',
      'The plan also reused 1 saved memory as a step constraint. The Memory tab of the Ticket Conductor panel on this Epic lists it.',
    ].join('\n'),
  );
  assert.doesNotMatch(comment.bodyText, UUID);
  assert.doesNotMatch(JSON.stringify(comment.bodyAdf), UUID);
  assert.equal(comment.bodyAdf.content[0].type, 'heading');
  assert.equal(comment.bodyAdf.content[0].content[0].text, PLAN_CARD_HEADER);
  assert.equal(comment.bodyAdf.content.length, 4);
});

test('the lesson merge key still carries the raw error', async () => {
  const { store } = await acceptedShot4Lesson();
  const [lesson] = await listLessons({ projectKey: 'PAY' }, { store });
  assert.match(lesson.cause, /^step "Search refunds with a mistyped query" \(research\) failed: Jira JQL search failed with HTTP 400: \{"errorMessages"/);
  assert.equal(
    lesson.dedupeKey,
    dedupeKeyFor({
      tier: 'project',
      projectKey: 'PAY',
      kind: 'step-failed',
      workerType: 'research',
      cause: lesson.cause,
    }),
  );
});

test('a plan without check-deps gets a new step 0 titled after the readable cause', async () => {
  const { store } = await acceptedShot4Lesson();
  const plan = await applyMemoriesToPlan({
    projectKey: 'PAY',
    epicKey: 'PAY-1',
    goal: GOAL,
    steps: L1_STEPS.slice(0, 2),
    maxSteps: 8,
  }, { store });
  assert.equal(plan.steps.length, 3);
  assert.equal(plan.steps[0].workerType, 'check-deps');
  assert.equal(
    plan.steps[0].title,
    'Check dependencies: step "Search refunds with a mistyped query" (research)',
  );
  assert.equal(
    plan.steps[0].input.note,
    'Last run failed on step "Search refunds with a mistyped query" (research).',
  );
  assert.deepEqual(plan.steps.map((step) => step.dependsOn), [[], [0], [0, 1]]);
});

test('plan comment: several lessons and memories are counted, other lines are kept', () => {
  const comment = buildPlanCardComment([
    'Used lessons: les-1, les-2',
    'Lesson les-1 (confidence 0.80, scope project): last run blocked on missing access to billing-api, so added a check-deps step first',
    'Lesson les-2 (confidence 0.70, scope global): last run needed a watchdog retry on stuck step "Draft" (draft-spec), so the check-deps step cites this lesson.',
    'Used memories: mem-1, mem-2',
    'Something the code adds later.',
  ].join('\n'));
  assert.equal(
    comment.bodyText,
    [
      PLAN_CARD_HEADER,
      '2 past lessons changed this plan before it was saved.',
      'Past lesson (this project, confidence 0.80): Last run blocked on missing access to billing-api, so added a check-deps step first.',
      'Past lesson (all projects, confidence 0.70): Last run needed a watchdog retry on stuck step "Draft" (draft-spec), so the check-deps step cites this lesson.',
      'The plan also reused 2 saved memories as step constraints. The Memory tab of the Ticket Conductor panel on this Epic lists them.',
      'Something the code adds later.',
    ].join('\n'),
  );
  assert.doesNotMatch(comment.bodyText, /les-1|les-2|mem-1|mem-2/);
});
