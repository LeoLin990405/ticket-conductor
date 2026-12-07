/**
 * Copy for a failed step, from the 5.45.0 live rehearsal (run f0c1363b):
 * the blocked-run banner body and the failure lesson text.
 *
 * The lesson tests also pin the merge key. Only the text people read
 * changed; `cause` and `dedupeKey` are built from the raw error as before,
 * so a repeat of the same step and error still merges into the old lesson.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { blockedRunCopy, stepWhy } from '../frontend/status.js';
import { addLesson, listLessons, recordFailureLesson } from '../memory/lessons.js';
import { dedupeKeyFor, readableFailure } from '../memory/lessonText.js';
import { createMemoryStore } from '../store/index.js';

const LIVE_ERROR = 'Jira JQL search failed with HTTP 400: {"errorMessages":["Field \'nosuchfield\' does not exist or you do not have permission to view it."],"warningMessages":[]}';
// Longer than the 160 characters the old cause kept, so the stored cause
// is cut mid-word, as it was live.
const LONG_ERROR = 'Jira JQL search failed with HTTP 400: {"errorMessages":["Error in the JQL Query: The character \'%\' is a reserved JQL character. You must enclose it in a string or use the escape \'\\\\u0025\' instead. (line 1, character 37)"],"errors":{}}';
const RETRY = 'Retry step runs it again from the start. Jira changes it already made are not made a second time.';

/** @param {object} step @param {string} [runStatus] */
function banner(step, runStatus = 'blocked') {
  return blockedRunCopy({
    run: { status: runStatus },
    steps: [{ idx: 0, title: 'Search refunds with a broken query', childIssueKey: 'PAY-97', ...step }],
  });
}

/** @param {string} text @param {string} word */
function count(text, word) {
  return text.split(word).length - 1;
}

test('banner: a failed step reads "<name> failed", says failed once, and keeps the run title', () => {
  const copy = banner({ status: 'failed', error: { message: LIVE_ERROR } });
  assert.equal(copy.title, 'This run is blocked');
  assert.equal(
    copy.body,
    `0. Search refunds with a broken query failed and has no automatic retries left. Its child issue is PAY-97. ${RETRY}`,
  );
  assert.doesNotMatch(copy.body, /is failed/);
  assert.equal(count(copy.body, 'failed'), 1);
  assert.equal(banner({ status: 'failed' }, 'failed').title, 'This run failed');
});

test('banner: a blocked step still reads "<name> is blocked"', () => {
  const copy = banner({ status: 'blocked' });
  assert.equal(
    copy.body,
    `0. Search refunds with a broken query is blocked. It stopped before it could finish. Its child issue is PAY-97. ${RETRY}`,
  );
});

test('banner: a failed step with a coded reason does not repeat "failed"', () => {
  const codes = [
    ['EFFECT_APPLY_FAILED', 'A Jira write for this step did not go through.'],
    ['BUDGET_EXCEEDED', 'It used every tool call this step allows.'],
    ['WATCHDOG_ATTEMPTS_EXHAUSTED', 'It ran past its time limit on every try, so Ticket Conductor stopped retrying it.'],
  ];
  for (const [code, reason] of codes) {
    const failed = banner({ status: 'failed', error: { code, message: 'x' } });
    assert.equal(
      failed.body,
      `0. Search refunds with a broken query failed. ${reason} Its child issue is PAY-97. ${RETRY}`,
      code,
    );
    assert.equal(count(failed.body, 'failed'), 1, code);
    const blocked = banner({ status: 'blocked', error: { code, message: 'x' } });
    assert.match(blocked.body, new RegExp(`^0\\. Search refunds with a broken query is blocked\\. ${reason.replace(/[.]/g, '\\.')} `), code);
  }
});

test('banner: the step hover for a failed step is unchanged', () => {
  assert.equal(
    stepWhy({ status: 'failed', title: 'x', error: { message: LIVE_ERROR } }),
    'It failed and has no automatic retries left.',
  );
});

test('lesson: the live JQL failure reads once and plainly', async () => {
  const store = createMemoryStore();
  let now = 1000;
  const lesson = await recordFailureLesson({
    run: {
      runId: 'f0c1363b',
      projectKey: 'PAY',
      epicKey: 'PAY-1',
      goal: 'Plan and run this Epic: Ship payment refunds so a customer can get money back for a captured payment',
    },
    step: { title: 'Search refunds with a broken query', workerType: 'research' },
    error: new Error(LIVE_ERROR),
    kind: 'step-failed',
    store,
  }, { store, now: () => now++ });
  assert.equal(
    lesson.summary,
    'Last run failed on step "Search refunds with a broken query" (research): Jira JQL search failed with HTTP 400: Field \'nosuchfield\' does not exist or you do not have permission to view it. The goal was "Ship payment refunds so a customer can get money back for a captured payment".',
  );
  assert.equal(count(lesson.summary, 'nosuchfield'), 1);
  assert.equal(count(lesson.summary, ' failed'), 2, 'once for the step, once in Jira\'s operation');
  assert.doesNotMatch(lesson.summary, /[{}[\]…]|errorMessages|Plan and run this Epic/);
});

test('lesson: the merge key is still built from the raw error', async () => {
  const store = createMemoryStore();
  let now = 1000;
  const deps = { store, now: () => now++ };
  const run = { runId: 'r1', projectKey: 'PAY', epicKey: 'PAY-1', goal: 'Ship payment refunds' };
  const step = { title: 'Search refunds with a broken query', workerType: 'research' };
  const rawCause = `step "Search refunds with a broken query" (research) failed: ${LONG_ERROR.slice(0, 159)}…`;

  // A lesson stored by the old code: old summary, same cause.
  const old = await addLesson({
    projectKey: 'PAY',
    scope: 'project',
    epicKey: 'PAY-1',
    runId: 'r0',
    text: `Last run failed on ${rawCause} while working on "Ship payment refunds". Step "Search refunds with a broken query" (research) failed: ${LONG_ERROR.slice(0, 179)}…`,
    cause: rawCause,
    goal: 'Ship payment refunds',
    kind: 'step-failed',
    outcome: 'failed',
    workerType: 'research',
  }, deps);

  const first = await recordFailureLesson({ run, step, error: new Error(LONG_ERROR), kind: 'step-failed', store }, deps);
  assert.equal(first.cause, rawCause);
  assert.equal(first.dedupeKey, old.dedupeKey);
  assert.equal(first.dedupeKey, dedupeKeyFor({
    tier: first.tier,
    projectKey: 'PAY',
    kind: 'step-failed',
    workerType: 'research',
    cause: rawCause,
  }));
  assert.equal(first.op, 'edit', 'the new text edits the old head, not a new lesson');
  assert.ok(LONG_ERROR.length > 160 && rawCause.endsWith('…'));
  assert.equal(
    first.summary,
    'Last run failed on step "Search refunds with a broken query" (research): Jira JQL search failed with HTTP 400: Error in the JQL Query: The character \'%\' is a reserved JQL character. The goal was "Ship payment refunds".',
  );

  const again = await recordFailureLesson({ run, step, error: new Error(LONG_ERROR), kind: 'step-failed', store }, deps);
  assert.equal(again.op, 'noop');
  assert.equal(again.lessonId, first.lessonId);
  assert.equal((await listLessons({ projectKey: 'PAY' }, deps)).length, 1);

  const other = await recordFailureLesson({
    run,
    step,
    error: new Error('Jira JQL search failed with HTTP 400: {"errorMessages":["Another field is wrong."]}'),
    kind: 'step-failed',
    store,
  }, deps);
  assert.equal(other.op, 'add', 'a different error is still a different lesson');
});

test('lesson: an access failure keeps its cause and says the step once', async () => {
  const store = createMemoryStore();
  let now = 1000;
  const lesson = await recordFailureLesson({
    run: { runId: 'r2', projectKey: 'PAY', epicKey: 'PAY-1', goal: 'Ship payment refunds' },
    step: { title: 'Read billing', workerType: 'research' },
    error: 'Missing access to billing-api.',
    kind: 'step-failed',
    status: 'blocked',
    store,
  }, { store, now: () => now++ });
  assert.equal(lesson.cause, 'missing access to billing-api');
  assert.equal(
    lesson.summary,
    'Last run blocked on missing access to billing-api. Step "Read billing" (research) blocked. The goal was "Ship payment refunds".',
  );
});

test('readableFailure: cut bodies, errors objects, plain text, word-boundary clips', () => {
  // sources.js cuts the body at 180 characters, so the JSON may not parse.
  const cut = `Jira JQL search failed with HTTP 400: ${'{"errorMessages":["The value \'x\' does not exist for the field \'project\'.","Second"],"warningMessages":["a long warning that goes on"]}'.slice(0, 90)}`;
  assert.equal(readableFailure(cut), 'Jira JQL search failed with HTTP 400: The value \'x\' does not exist for the field \'project\'.');
  assert.equal(
    readableFailure('Jira create issue failed with HTTP 400: {"errorMessages":[],"errors":{"summary":"Summary is required."}}'),
    'Jira create issue failed with HTTP 400: Summary is required.',
  );
  assert.equal(readableFailure('JQL search failed with HTTP 503: Service Unavailable'), 'JQL search failed with HTTP 503: Service Unavailable');
  assert.equal(readableFailure('Jira JQL search failed with HTTP 500: {}'), 'Jira JQL search failed with HTTP 500');
  assert.equal(readableFailure('Worker returned nothing'), 'Worker returned nothing');

  const long = readableFailure(`Jira JQL search failed with HTTP 400: {"errorMessages":["${'refund ledger '.repeat(30)}end"]}`, 120);
  assert.ok(long.length <= 120, long);
  assert.match(long, / (refund|ledger)…$/, 'ends on a whole word');
});
