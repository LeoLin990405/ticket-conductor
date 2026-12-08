import assert from 'node:assert/strict';
import test from 'node:test';

import {
  POLL_MAX_MS,
  POLL_MIN_MS,
  initialPollState,
  isPollActive,
  nextPollDelayMs,
  pollSnapshot,
  pollTimerKey,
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

test('a quiet active run keeps polling at the 30 second cap', () => {
  // The panel re-arms its timer only when pollTimerKey changes (the effect
  // dependency in src/frontend/index.jsx). Seen live on 2026-12-08, run
  // 512d12c7: before this key counted loads, a quiet run awaiting approval
  // polled six times and then stopped, so moving the gate to Done did not
  // show up until Refresh.
  for (const status of ['running', 'awaiting-review']) {
    let state = reducePollState(initialPollState(), { type: 'snapshot', status, fingerprint: 'same' });
    const waits = [];
    for (let poll = 0; poll < 10; poll += 1) {
      const before = pollTimerKey(state);
      const delay = nextPollDelayMs({
        status: state.status,
        consecutiveErrors: state.errors,
        changed: state.changed,
        previousDelayMs: state.delayMs,
      });
      waits.push(delay);
      state = reducePollState(state, { type: 'snapshot', status, fingerprint: 'same', scheduledDelayMs: delay });
      assert.notEqual(pollTimerKey(state), before, `${status}: timer not re-armed after poll ${poll + 1}`);
    }
    assert.deepEqual(waits, [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000, 30000]);
  }
});

test('a failed load at the cap re-arms the timer too', () => {
  let state = reducePollState(initialPollState(), { type: 'snapshot', status: 'running', fingerprint: 'f' });
  state = reducePollState(state, { type: 'snapshot', status: 'running', fingerprint: 'f', scheduledDelayMs: POLL_MAX_MS });
  state = reducePollState(state, { type: 'error', scheduledDelayMs: POLL_MAX_MS });
  const before = pollTimerKey(state);
  state = reducePollState(state, { type: 'error', scheduledDelayMs: POLL_MAX_MS });
  // errors 1 -> 2 changes the key already; the load count changes it as well.
  assert.notEqual(pollTimerKey(state), before);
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

/**
 * A done run's `getRun` detail with the automatic summary step at `summary`.
 * The run is marked done first and the summary step runs after it, so the
 * panel sees this between the two (seen live on 2026-12-08, run 5b2bc708).
 *
 * @param {string|null} summary
 */
function doneRunDetail(summary) {
  const steps = [
    { stepId: 's0', idx: 0, status: 'done', attempt: 1, workerType: 'research' },
    { stepId: 's1', idx: 1, status: 'done', attempt: 1, workerType: 'approval' },
  ];
  if (summary) {
    steps.push({ stepId: 'r-summarize', idx: 2, status: summary, attempt: 1, workerType: 'summarize' });
  }
  return { run: { runId: 'r', status: 'done' }, steps, effects: [], timeline: [] };
}

test('a done run keeps polling while its summary step has not finished', () => {
  for (const summary of ['queued', 'waiting', 'running']) {
    assert.equal(isPollActive(doneRunDetail(summary)), true, summary);
  }
  for (const summary of ['done', 'failed', 'blocked', null]) {
    assert.equal(isPollActive(doneRunDetail(summary)), false, String(summary));
  }
  // Blocked and failed runs never get a summary step. A stray one does not
  // restart polling on them.
  for (const status of ['blocked', 'failed', 'planning']) {
    const detail = doneRunDetail('running');
    assert.equal(isPollActive({ ...detail, run: { runId: 'r', status } }), false, status);
  }
  assert.equal(isPollActive({ run: { runId: 'r', status: 'running' }, steps: [] }), true);
  assert.equal(isPollActive(null), false);

  // The panel at the end of a run: the gate is approved, the run is done,
  // and the summary is still running. It polls until the summary is done.
  let state = initialPollState();
  const fold = (detail, scheduledDelayMs) => {
    const snapshot = pollSnapshot(detail);
    state = reducePollState(state, {
      type: 'snapshot',
      status: snapshot.status,
      fingerprint: snapshot.fingerprint,
      active: snapshot.active,
      scheduledDelayMs,
    });
    return nextPollDelayMs(state);
  };
  assert.equal(pollSnapshot(doneRunDetail('running')).status, 'done');
  assert.equal(fold(doneRunDetail('running')), POLL_MIN_MS);
  assert.equal(fold(doneRunDetail('running'), POLL_MIN_MS), POLL_MIN_MS * 2);
  assert.equal(fold(doneRunDetail('done'), POLL_MIN_MS * 2), null);

  // A failed load while the summary runs backs off like any active run.
  state = reducePollState(initialPollState(), {
    type: 'snapshot',
    status: 'done',
    fingerprint: 'x',
    active: true,
  });
  state = reducePollState(state, { type: 'error', scheduledDelayMs: POLL_MIN_MS });
  assert.equal(state.active, true);
  assert.equal(nextPollDelayMs(state), POLL_MIN_MS * 2);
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

test('Refresh shows the newest run unless the person picked an older one', async () => {
  const { RUN_CHOICES_MAX, pinnedRunAfterPick, runToShow } = await import('../poll.js');
  assert.equal(RUN_CHOICES_MAX, 20);
  const before = [{ runId: 'r1' }, { runId: 'r0' }];
  // Shot 2 on 2026-12-07: the panel loaded r1, then Rovo saved r2. Refresh
  // used to pass the run on screen (r1) and kept it.
  const after = [{ runId: 'r2' }, { runId: 'r1' }, { runId: 'r0' }];
  // First load: nothing picked, the newest run.
  assert.equal(runToShow(before, '').runId, 'r1');
  // Refresh with nothing picked follows the newest run.
  assert.equal(runToShow(after, '').runId, 'r2');
  // An older run picked under "Runs on this Epic" stays on Refresh.
  const pinned = pinnedRunAfterPick('r0', before);
  assert.equal(pinned, 'r0');
  assert.equal(runToShow(after, pinned).runId, 'r0');
  // Picking the newest run means "follow the newest".
  assert.equal(pinnedRunAfterPick('r1', before), '');
  assert.equal(runToShow(after, pinnedRunAfterPick('r1', before)).runId, 'r2');
  // A pinned run that is no longer listed falls back to the newest.
  assert.equal(runToShow(after, 'gone').runId, 'r2');
  assert.equal(runToShow([], 'r0'), undefined);
  assert.equal(pinnedRunAfterPick('', after), '');
});

test('the panel wires Refresh to the picked run, not the run on screen', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  const refresh = source.slice(source.indexOf('async function refresh()'), source.indexOf('async function operateLesson('));
  assert.match(refresh, /load\(issueKey, pinned\)/);
  assert.doesNotMatch(refresh, /load\(issueKey, detail\?\.run\?\.runId\)/);
  const showRun = source.slice(source.indexOf('async function showRun('), source.indexOf('async function onFork('));
  assert.match(showRun, /pinnedRunId\.current = pinnedRunAfterPick\(runId, runs\)/);
  assert.match(source, /runs\.slice\(0, RUN_CHOICES_MAX\)/);
  assert.doesNotMatch(source, /const RUN_CHOICES_MAX = 6/);
});
