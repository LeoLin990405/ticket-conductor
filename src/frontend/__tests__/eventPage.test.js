import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTimeline } from '../../recorder/timeline.js';
import { contiguousEventSeq, mergeEventPage, withEventPage } from '../poll.js';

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
