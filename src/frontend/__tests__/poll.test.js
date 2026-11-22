import assert from 'node:assert/strict';
import test from 'node:test';

import {
  POLL_MAX_MS,
  POLL_MIN_MS,
  initialPollState,
  nextPollDelayMs,
  pollSnapshot,
  reducePollState,
} from '../poll.js';

test('poll waits are 2s to 30s', () => {
  assert.equal(POLL_MIN_MS, 2000);
  assert.equal(POLL_MAX_MS, 30000);
});

test('an active run starts short, backs off, and resets when the snapshot changes', () => {
  let state = reducePollState(initialPollState(), {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
  });
  assert.equal(nextPollDelayMs(state), POLL_MIN_MS);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
    scheduledDelayMs: POLL_MIN_MS,
  });
  assert.equal(state.changed, false);
  assert.equal(nextPollDelayMs(state), POLL_MIN_MS * 2);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
    scheduledDelayMs: 16000,
  });
  assert.equal(nextPollDelayMs(state), 30000);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
    scheduledDelayMs: POLL_MAX_MS,
  });
  assert.equal(nextPollDelayMs(state), POLL_MAX_MS);

  // The lead pause is still active, and a new reason starts the short wait.
  state = reducePollState(state, {
    type: 'snapshot',
    status: 'awaiting-review',
    fingerprint: 'b',
    scheduledDelayMs: POLL_MAX_MS,
  });
  assert.equal(state.changed, true);
  assert.equal(nextPollDelayMs(state), POLL_MIN_MS);
});

test('terminal runs, planning, and an empty epic stop polling', () => {
  for (const status of ['done', 'blocked', 'failed', 'planning', null]) {
    const state = reducePollState(initialPollState(), {
      type: 'snapshot',
      status,
      fingerprint: status ? 'x' : '',
    });
    assert.equal(nextPollDelayMs(state), null, String(status));
    assert.equal(nextPollDelayMs({
      status,
      consecutiveErrors: 3,
      changed: true,
      previousDelayMs: POLL_MIN_MS,
    }), null, String(status));
  }
});

test('load errors back off and never shorten the wait already in use', () => {
  const unknown = reducePollState(initialPollState(), {
    type: 'error',
  });
  assert.equal(unknown.status, undefined);
  assert.equal(unknown.errors, 1);
  assert.equal(nextPollDelayMs(unknown), POLL_MIN_MS * 2);

  const third = nextPollDelayMs({
    status: undefined,
    consecutiveErrors: 3,
    previousDelayMs: null,
  });
  assert.equal(third, POLL_MIN_MS * 8);

  assert.equal(nextPollDelayMs({
    status: undefined,
    consecutiveErrors: 8,
    previousDelayMs: null,
  }), POLL_MAX_MS);

  let state = reducePollState(initialPollState(), {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
  });
  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
    scheduledDelayMs: 16000,
  });
  state = reducePollState(state, {
    type: 'error',
    scheduledDelayMs: 16000,
  });
  assert.equal(state.errors, 1);
  assert.equal(state.status, 'running');
  // Double the 16s already waited, not the 4s a single error would use
  // from the minimum. Capped at 30s.
  assert.equal(nextPollDelayMs(state), POLL_MAX_MS);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'a',
    scheduledDelayMs: POLL_MAX_MS,
  });
  assert.equal(state.errors, 0);
  assert.equal(nextPollDelayMs(state), POLL_MAX_MS);
});

test('a run that becomes active after the first load starts polling', () => {
  let state = reducePollState(initialPollState(), {
    type: 'snapshot',
    status: 'planning',
    fingerprint: 'plan',
  });
  assert.equal(nextPollDelayMs(state), null);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'running',
    fingerprint: 'go',
  });
  assert.equal(state.changed, true);
  assert.equal(nextPollDelayMs(state), POLL_MIN_MS);

  state = reducePollState(state, {
    type: 'snapshot',
    status: 'done',
    fingerprint: 'stop',
    scheduledDelayMs: POLL_MIN_MS,
  });
  assert.equal(nextPollDelayMs(state), null);
});

test('the poll fingerprint ignores order and follows visible why text', () => {
  const detail = {
    run: {
      runId: 'run-1',
      status: 'running',
      ledger: { lastDecision: { why: 'later' } },
    },
    steps: [
      { stepId: 'b', idx: 1, status: 'queued', attempt: 0, workerType: 'draft-spec' },
      {
        stepId: 'a',
        idx: 0,
        status: 'running',
        attempt: 1,
        workerType: 'research',
        childIssueKey: 'PAY-1',
      },
    ],
    effects: [
      { requestKey: 'k2', status: 'pending' },
      { requestKey: 'k1', status: 'applied' },
    ],
    timeline: [{ eventId: 'e1' }],
  };
  const again = pollSnapshot({
    ...detail,
    steps: [...detail.steps].reverse(),
    effects: [...detail.effects].reverse(),
  });
  const first = pollSnapshot(detail);
  assert.equal(first.status, 'running');
  assert.equal(first.fingerprint, again.fingerprint);

  const retried = pollSnapshot({
    ...detail,
    steps: detail.steps.map((step) => (
      step.stepId === 'a' ? { ...step, attempt: 2 } : step
    )),
  });
  assert.notEqual(retried.fingerprint, first.fingerprint);

  const cited = pollSnapshot({
    ...detail,
    steps: detail.steps.map((step) => (
      step.stepId === 'b'
        ? { ...step, input: { citation: 'Lesson les-1: check billing first' } }
        : step
    )),
  });
  assert.notEqual(cited.fingerprint, first.fingerprint);

  assert.equal(pollSnapshot(null).status, null);
  assert.equal(pollSnapshot({ run: null, steps: [] }).fingerprint, '');
});
