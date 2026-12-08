import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTimeline } from '../../recorder/timeline.js';
import {
  FULL_EVENT_READ_EVERY,
  contiguousEventSeq,
  eventReadPlan,
  mergeEventPage,
  withEventPage,
} from '../poll.js';

const event = (seq) => ({ eventId: `r#${seq}`, runId: 'r', seq, kind: 'plan.created', at: 1000 + seq * 10 });

test('contiguousEventSeq stops before the first gap', () => {
  assert.equal(contiguousEventSeq(undefined), -1);
  assert.equal(contiguousEventSeq([]), -1);
  assert.equal(contiguousEventSeq([event(1), event(2)]), -1);
  assert.equal(contiguousEventSeq([event(0), event(1), event(2)]), 2);
  assert.equal(contiguousEventSeq([event(2), event(0), event(1)]), 2);
  assert.equal(contiguousEventSeq([event(0), event(1), event(3), event(4)]), 1);
});

test('mergeEventPage keeps held events up to afterSeq and takes the rest from the page', () => {
  const held = [event(0), event(1), event(3)];
  const merged = mergeEventPage(held, { eventsAfterSeq: 1, events: [event(2), event(3), event(4)] });
  assert.deepEqual(merged.map((item) => item.seq), [0, 1, 2, 3, 4]);
  // A full answer (no eventsAfterSeq) replaces the held list.
  assert.deepEqual(mergeEventPage(held, { events: [event(0)] }), [event(0)]);
  // An empty page leaves the held prefix.
  assert.deepEqual(mergeEventPage(held, { eventsAfterSeq: 1, events: [] }), [event(0), event(1)]);
});

test('withEventPage rebuilds the timeline from the merged events', () => {
  const held = { run: { runId: 'r' }, events: [event(0), event(1)] };
  const page = { run: { runId: 'r', status: 'running' }, steps: [], eventsAfterSeq: 1, events: [event(2)] };
  const shown = withEventPage(held, page);
  const all = [event(0), event(1), event(2)];
  assert.deepEqual(shown, { run: page.run, steps: [], events: all, timeline: buildTimeline(all) });
  // A full answer passes through untouched.
  const full = { run: { runId: 'r' }, events: all, timeline: buildTimeline(all) };
  assert.equal(withEventPage(held, full), full);
  assert.equal(withEventPage(held, null), null);
});

test('eventReadPlan reads every event unless it is a timed poll of the active run on screen', () => {
  const held = { run: { runId: 'r', status: 'running' }, events: [event(0), event(1), event(2)] };
  assert.deepEqual(eventReadPlan({ scheduled: true, held, runId: 'r' }), { afterSeq: 2, pollsSinceFull: 1 });
  // Not a timed poll: first load, Refresh, a pick, a fork, Retry.
  assert.deepEqual(eventReadPlan({ scheduled: false, held, runId: 'r' }), { afterSeq: -1, pollsSinceFull: 0 });
  // Another run than the one on screen.
  assert.deepEqual(eventReadPlan({ scheduled: true, held, runId: 'other' }), { afterSeq: -1, pollsSinceFull: 0 });
  // Nothing held yet, or no seq 0.
  assert.deepEqual(eventReadPlan({ scheduled: true, held: null, runId: 'r' }), { afterSeq: -1, pollsSinceFull: 0 });
  assert.deepEqual(
    eventReadPlan({ scheduled: true, held: { ...held, events: [event(1)] }, runId: 'r' }),
    { afterSeq: -1, pollsSinceFull: 0 },
  );
  // A held run that is done, blocked, or failed: the next load is full, so
  // a run that comes back to running starts from a full read.
  for (const status of ['done', 'blocked', 'failed', 'planning']) {
    assert.equal(eventReadPlan({ scheduled: true, held: { ...held, run: { runId: 'r', status } }, runId: 'r' }).afterSeq, -1);
  }
  assert.equal(eventReadPlan({ scheduled: true, held: { ...held, run: { runId: 'r', status: 'awaiting-review' } }, runId: 'r' }).afterSeq, 2);
  // A done run whose summary step is still running keeps reading only new
  // events, like an active run, until the summary ends.
  const summarizing = {
    ...held,
    run: { runId: 'r', status: 'done' },
    steps: [{ stepId: 'r-summarize', idx: 3, status: 'running', workerType: 'summarize' }],
  };
  assert.equal(eventReadPlan({ scheduled: true, held: summarizing, runId: 'r' }).afterSeq, 2);
  const summarized = { ...summarizing, steps: [{ ...summarizing.steps[0], status: 'done' }] };
  assert.equal(eventReadPlan({ scheduled: true, held: summarized, runId: 'r' }).afterSeq, -1);
});

test('every tenth timed poll is a full events read', () => {
  const held = { run: { runId: 'r', status: 'running' }, events: [event(0)] };
  let pollsSinceFull = 0;
  const kinds = [];
  for (let poll = 1; poll <= 2 * FULL_EVENT_READ_EVERY; poll += 1) {
    const plan = eventReadPlan({ scheduled: true, held, runId: 'r', pollsSinceFull });
    kinds.push(plan.afterSeq < 0 ? 'full' : 'page');
    pollsSinceFull = plan.pollsSinceFull;
  }
  assert.equal(FULL_EVENT_READ_EVERY, 10);
  assert.deepEqual(kinds.map((kind, index) => (kind === 'full' ? index + 1 : null)).filter(Boolean), [10, 20]);
});
