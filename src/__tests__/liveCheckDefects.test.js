/**
 * Defects found by the live check of #148 on development 5.46.0
 * (2026-12-07, docs/milestones.md "#148 copy fixes, merged and checked
 * live"). `CONDUCTOR_LLM` is off, so every text below comes from built-in
 * rules. The comment above each test quotes the live text before the fix.
 *
 * Only Jira and the store are faked. The workers and the action parser are
 * the real functions.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { parsePlanSteps, planSplit } from '../actions/index.js';
import { recordFailureLesson } from '../memory/lessons.js';
import { dedupeKeyFor } from '../memory/lessonText.js';
import { createMemoryStore } from '../store/index.js';
import { stepCriteria } from '../worker/content.js';
import { checkDepsWorker, draftSpecWorker } from '../worker/workerTypes.js';

const seed = JSON.parse(readFileSync(new URL('../../demo/seed.json', import.meta.url), 'utf8'));
const PAY1 = seed.issues.find((issue) => issue.ref === 'epic-refunds');
const PLAN = seed.demo.planSteps;
/** The goal docs/RECORDING.md types for every PAY-1 plan. It ends with a full stop. */
const RECORDING_GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/**
 * @param {{goal?: string, withEpic?: boolean, links?: Record<string, any[]>}} [options]
 */
function pay1Ctx({ goal = RECORDING_GOAL, withEpic = true, links = {} } = {}) {
  return {
    run: { runId: 'f70cb77e', epicKey: 'PAY-1', projectKey: 'PAY', goal, status: 'running' },
    store: { async listSteps() { return []; } },
    jira: {
      async searchIssues() { return []; },
      async getIssueLinks(/** @type {string} */ key) { return links[key] ?? []; },
    },
    llm: { disabled: true },
    now: () => 1_700_000_000_000,
    ...(withEpic ? { loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }) } : {}),
  };
}

/** @param {number} idx */
function planStep(idx) {
  return { stepId: `s${idx}`, runId: 'f70cb77e', idx, attempt: 0, status: 'running', dependsOn: [], ...PLAN[idx] };
}

// Defect 1. Before (L3, run 2d8cc062): '… The goal was "Refunds are
// idempotent on the payment id, with one ledger line and a webhook that
// keeps the original line.".'
test('lesson: a goal that ends with a full stop is quoted without it', async () => {
  const store = createMemoryStore();
  let now = 1000;
  const deps = { store, now: () => now++ };
  const step = { title: 'Search refunds with a broken query', workerType: 'research' };
  const error = new Error('Jira JQL search failed with HTTP 400: {"errorMessages":["Error in the JQL Query: Expecting a field name but got \'AND\'."]}');
  const lesson = await recordFailureLesson({
    run: { runId: '2d8cc062', projectKey: 'PAY', epicKey: 'PAY-1', goal: RECORDING_GOAL },
    step,
    error,
    kind: 'step-failed',
    store,
  }, deps);
  assert.ok(
    lesson.summary.endsWith('The goal was "Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line".'),
    lesson.summary,
  );
  assert.doesNotMatch(lesson.summary, /\."\./);

  // The merge key does not read the goal: a run with the same error and the
  // goal typed without its full stop updates the same lesson.
  const same = await recordFailureLesson({
    run: { runId: 'r2', projectKey: 'PAY', epicKey: 'PAY-1', goal: RECORDING_GOAL.slice(0, -1) },
    step,
    error,
    kind: 'step-failed',
    store,
  }, deps);
  assert.equal(same.dedupeKey, lesson.dedupeKey);
  assert.equal(same.lessonId, lesson.lessonId);
  assert.equal(same.cause, lesson.cause);
  assert.equal(lesson.dedupeKey, dedupeKeyFor({
    tier: lesson.tier,
    projectKey: 'PAY',
    kind: 'step-failed',
    workerType: 'research',
    cause: lesson.cause,
  }));
});

test('lesson: a question mark at the end of the goal stays', async () => {
  const store = createMemoryStore();
  const lesson = await recordFailureLesson({
    run: { runId: 'r3', projectKey: 'PAY', epicKey: 'PAY-1', goal: 'Can refunds go out this week?' },
    step: { title: 'Read billing', workerType: 'research' },
    error: 'Missing access to billing-api.',
    kind: 'step-failed',
    status: 'blocked',
    store,
  }, { store, now: () => 1 });
  assert.ok(lesson.summary.endsWith('The goal was "Can refunds go out this week?".'), lesson.summary);
});

test('lesson: the watchdog text does not double the goal\'s full stop either', async () => {
  const store = createMemoryStore();
  const lesson = await recordFailureLesson({
    run: { runId: 'r4', projectKey: 'PAY', epicKey: 'PAY-1', goal: 'Ship payment refunds.' },
    step: { title: 'Find refund work', workerType: 'research' },
    kind: 'watchdog-retry',
    store,
  }, { store, now: () => 1 });
  assert.match(lesson.summary, /while working on "Ship payment refunds"\. The watchdog retried it\.$/);
  assert.equal(lesson.cause, 'stuck step "Find refund work" (research)');
});

// Defect 2. Before (PAY-103, "Draft the refund API", run f70cb77e):
//   - A partial refund cannot exceed the captured amount.
//   - Refunds are idempotent on the payment id, with one ledger line and a
//     webhook that keeps the original line.        <- the run goal
//   - A refund is idempotent on the payment id.     <- the same rule again
test('draft-spec: the goal is not a criterion and no rule is listed twice', async () => {
  const { output, effects } = await draftSpecWorker(planStep(1), pay1Ctx());
  assert.deepEqual(output.acceptanceCriteria, [
    'A partial refund cannot exceed the captured amount.',
    'A refund is idempotent on the payment id.',
    'The webhook refund.succeeded must keep the original ledger line when it is delivered twice.',
  ]);
  assert.ok(!effects[0].payload.bodyText.includes(RECORDING_GOAL), effects[0].payload.bodyText);
  // The ledger spec keeps what it had.
  const ledger = (await draftSpecWorker(planStep(3), pay1Ctx())).output.acceptanceCriteria;
  assert.deepEqual(ledger, [
    'One ledger line per successful refund.',
    'A duplicate request returns the original line.',
    'The webhook refund.succeeded must keep the original ledger line when it is delivered twice.',
  ]);
});

test('stepCriteria: "Refunds are" and "A refund is" are one rule', () => {
  const lines = stepCriteria('', ['Refunds are idempotent on the payment id.', 'A refund is idempotent on the payment id.', 'A partial refund cannot exceed the captured amount.'], 'refund API', 3);
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.equal(lines.filter((line) => /idempotent/.test(line)).length, 1, lines.join('\n'));
  assert.ok(lines.includes('A partial refund cannot exceed the captured amount.'));
});

test('stepCriteria: the goal is listed only when there is no other line', () => {
  // No Epic description and a step input with no rule: the goal is all the
  // spec has, so it stays rather than leaving the spec with no criteria.
  assert.deepEqual(stepCriteria('POST /refunds.', [RECORDING_GOAL], 'Draft the refund API', 3, RECORDING_GOAL), [RECORDING_GOAL]);
  // Anything else pushes it out, wherever it ranks.
  assert.deepEqual(
    stepCriteria('A partial refund cannot exceed the captured amount.', [RECORDING_GOAL], 'Draft the refund API', 3, RECORDING_GOAL),
    ['A partial refund cannot exceed the captured amount.'],
  );
  // The agent's instruction and case do not hide it.
  assert.deepEqual(
    stepCriteria('One rule must hold.', [RECORDING_GOAL.toLowerCase()], 'x', 3, `Plan and run this Epic: ${RECORDING_GOAL}`.replace(/^Plan and run this Epic: /, '')),
    ['One rule must hold.'],
  );
});

test('draft-spec without the Epic description still has a criterion', async () => {
  const step = { ...planStep(1), input: 'POST /refunds.' };
  const { output } = await draftSpecWorker(step, pay1Ctx({ withEpic: false }));
  assert.deepEqual(output.acceptanceCriteria, [RECORDING_GOAL]);
});

// Defect 3. Before (PAY-110, the wave-2 spawn for PAY-21): "No linked
// issues on PAY-21." and nothing after it.
test('check-deps on an issue with no links says what it checked', async () => {
  const spawn = {
    stepId: 's7', runId: 'f70cb77e', idx: 7, attempt: 0, status: 'running', dependsOn: [],
    title: 'Check the unknown dependency in PAY-21', workerType: 'check-deps', input: { issueKey: 'PAY-21' },
  };
  const { output, effects } = await checkDepsWorker(spawn, pay1Ctx());
  assert.equal(output.issueKey, 'PAY-21');
  assert.equal(output.summary, 'No linked issues on PAY-21. No dependency is recorded for it in Jira yet.');
  assert.match(effects[0].payload.bodyText, /^Dependencies\n\nNo linked issues on PAY-21\. No dependency is recorded for it in Jira yet\.\n/);
  // The lead spawns a check for any step summary that says "unknown
  // dependency"; this sentence must not start that loop again.
  assert.doesNotMatch(output.summary, /unknown dependency|linked bugs?|needs a decision/i);
});

test('check-deps on an issue with a subject and no links keeps its subject sentence', async () => {
  const { output } = await checkDepsWorker(planStep(2), pay1Ctx({ links: { 'PAY-1': [] } }));
  assert.equal(output.summary, 'No linked issues on PAY-1. Nothing linked blocks "capture".');
});

// Item 4. The Plan split card read only "[{" (development 5.45.0). The card
// shows what the agent passed before the handler runs, so the handler
// cannot change it. If a person confirms such a card, the refusal now says
// what arrived instead of a JSON parser position.
test('plan-split: a cut-off stepsJson is refused and quoted', async () => {
  assert.throws(() => parsePlanSteps('[{'), /^StoreValidationError: stepsJson is not valid JSON: it is only "\[\{", so the plan was cut off$/);
  assert.throws(() => parsePlanSteps(' [{"title" '), /it is only "\[\{"title"", so the plan was cut off/);
  // Other bad text keeps the parser's own reason.
  assert.throws(() => parsePlanSteps('not json'), /stepsJson is not valid JSON: Unexpected token/);
  assert.throws(() => parsePlanSteps('[{"title":"A","workerType":"research","input":"x","dependsOn":[]'), /stepsJson is not valid JSON: Expected/);
  await assert.rejects(
    () => planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: RECORDING_GOAL, stepsJson: '[{' }),
    /stepsJson is not valid JSON: it is only "\[\{", so the plan was cut off\. Send stepsJson as one JSON string, for example \[\{"title".*No run was stored\.$/,
  );
});
