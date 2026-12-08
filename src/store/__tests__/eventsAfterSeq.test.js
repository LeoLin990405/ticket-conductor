import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryBackend } from '../memoryAdapter.js';
import { createStoreFromBackend } from '../storeCore.js';
import { StoreValidationError } from '../errors.js';

function countingStore() {
  const backend = createMemoryBackend();
  const queries = [];
  const wrapped = {
    ...backend,
    async query(entity, index, options) {
      queries.push({ entity, index, range: options.range });
      return backend.query(entity, index, options);
    },
  };
  return { store: createStoreFromBackend(wrapped), queries };
}

test('listEventsByRun afterSeq returns only the later events, oldest first', async () => {
  const { store, queries } = countingStore();
  for (let i = 0; i < 5; i += 1) {
    await store.appendEvent({ runId: 'r1', kind: 'plan.created', detail: { i } });
  }
  const all = await store.listEventsByRun('r1');
  const later = await store.listEventsByRun('r1', { afterSeq: 2 });
  assert.deepEqual(later.map((event) => event.seq), [3, 4]);
  assert.deepEqual(later, all.slice(3));
  assert.deepEqual(await store.listEventsByRun('r1', { afterSeq: 4 }), []);
  // Without afterSeq the query is the same as before: gte 0.
  const reads = queries.filter((query) => query.entity === 'event');
  assert.deepEqual(reads.at(-3).range, { op: 'gte', value: 0 });
  assert.deepEqual(reads.at(-2).range, { op: 'gt', value: 2 });
});

test('listEventsByRun refuses an afterSeq that is not a non-negative integer', async () => {
  const { store } = countingStore();
  for (const afterSeq of [-1, 1.5, '2']) {
    await assert.rejects(
      store.listEventsByRun('r1', { afterSeq }),
      StoreValidationError,
    );
  }
});
