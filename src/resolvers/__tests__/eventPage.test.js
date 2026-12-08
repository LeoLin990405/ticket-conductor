import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { withEventPage } from '../../frontend/poll.js';
import { loadRun, readAfterSeq } from '../panelData.js';

// One frozen clock for the store and for the ETA, which reads Date.now.
// Two loads a millisecond apart would otherwise differ in `finishAt`.
const NOW = 1_796_709_537_000;

async function runWithEvents(count) {
  mock.method(Date, 'now', () => NOW);
  const store = createMemoryStore({ now: () => NOW });
  setStore(store);
  const run = await store.createRun({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Refunds',
    createdBy: 'account-demo',
  });
  for (let i = 0; i < count; i += 1) {
    await store.appendEvent({ runId: run.runId, kind: 'plan.created', detail: { i } });
  }
  return { store, run };
}

test('loadRun with afterSeq returns only newer events and no timeline', async () => {
  try {
    const { run } = await runWithEvents(4);
    const full = await loadRun(run.runId);
    const page = await loadRun(run.runId, { afterSeq: 1 });
    assert.deepEqual(page.events.map((event) => event.seq), [2, 3]);
    assert.equal(page.eventsAfterSeq, 1);
    assert.equal('timeline' in page, false);
    assert.equal('eventsAfterSeq' in full, false);
    // Everything but the events is the same full read.
    const { events: _e, eventsAfterSeq: _a, ...pageRest } = page;
    const { events: _f, timeline: _t, ...fullRest } = full;
    assert.deepEqual(pageRest, fullRest);
    // The panel merge rebuilds what the full read returned. Both sides go
    // through JSON, as the full answer does over `invoke`: the timeline
    // built in the panel has `stepId: undefined` where JSON has no key,
    // which renders the same.
    const wire = (value) => JSON.parse(JSON.stringify(value));
    const held = wire({ ...full, events: full.events.slice(0, 2) });
    assert.deepEqual(wire(withEventPage(held, wire(page))), wire(full));
  } finally {
    resetStore();
    mock.restoreAll();
  }
});

test('a missing or bad afterSeq is a full load', async () => {
  try {
    const { run } = await runWithEvents(2);
    const full = await loadRun(run.runId);
    for (const afterSeq of [undefined, null, -1, 1.5, '1', {}]) {
      assert.equal(readAfterSeq(afterSeq), undefined);
      assert.deepEqual(await loadRun(run.runId, { afterSeq }), full);
    }
    assert.equal(readAfterSeq(0), 0);
  } finally {
    resetStore();
    mock.restoreAll();
  }
});
