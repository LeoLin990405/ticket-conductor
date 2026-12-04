/**
 * The development webtrigger's `undoRun` body.
 *
 * Undo has no Rovo action and no panel button. docs/VIDEO.md films the board
 * after an off-camera undo, and until 2026-12-04 nothing outside the
 * simulator could start one. This body is that trigger, for development
 * only, and it previews unless told otherwise.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { APP_ENV } from '../../chaos/faults.js';
import {
  effectApplierHandler,
  enqueueEffect,
  resetEffectDependencies,
  setEffectQueue,
  setEffectStore,
} from '../../effects/index.js';
import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { devDispatchWebtrigger } from '../devDispatch.js';

const KEYS = ['DEV_WEBTRIGGER_SECRET', APP_ENV];

function withEnv(next) {
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) {
    if (next[key] === undefined) delete process.env[key];
    else process.env[key] = next[key];
  }
  return () => {
    for (const key of KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
}

function call(body) {
  return devDispatchWebtrigger({
    headers: { 'x-dev-secret': 'test-secret' },
    body: JSON.stringify(body),
  }).then((reply) => ({ status: reply.statusCode, body: JSON.parse(reply.body) }));
}

async function seedAppliedChild(store, queue) {
  const run = await store.createRun({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Ship refunds',
    createdBy: 'acct',
  });
  const [step] = await store.createSteps(run.runId, [
    { title: 'Research', workerType: 'research', input: 'refunds' },
  ]);
  const { requestKey } = await enqueueEffect({
    runId: run.runId,
    stepId: step.stepId,
    kind: 'createIssue',
    payload: { projectKey: 'PAY', parentKey: 'PAY-1', summary: 'Research', issueType: 'Sub-task' },
    discriminator: 'child-issue',
  }, { store, queue });
  await effectApplierHandler(
    { body: { requestKey } },
    {
      store,
      queue,
      logger: null,
      requestJira: async () => new Response(JSON.stringify({ key: 'PAY-9' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  );
  return run;
}

test('undoRun is refused unless CONDUCTOR_APP_ENV is development', async () => {
  for (const appEnv of [undefined, 'production', 'staging']) {
    const restore = withEnv({ DEV_WEBTRIGGER_SECRET: 'test-secret', [APP_ENV]: appEnv });
    try {
      const reply = await call({ undoRun: { runId: 'any', dryRun: false } });
      assert.deepEqual(reply.body, { ok: false, reason: 'disabled' }, String(appEnv));
    } finally {
      restore();
    }
  }
});

test('undoRun previews by default, queues only on dryRun false, and a second call adds nothing', async () => {
  const store = createMemoryStore();
  /** @type {object[]} */
  const pushed = [];
  const queue = { async push(event) { pushed.push(event); return { jobId: `job-${pushed.length}` }; } };
  setStore(store);
  setEffectStore(store);
  setEffectQueue(queue);
  const restore = withEnv({ DEV_WEBTRIGGER_SECRET: 'test-secret', [APP_ENV]: 'development' });
  try {
    const run = await seedAppliedChild(store, queue);
    const before = pushed.length;

    const missing = await call({ undoRun: { runId: 'nope' } });
    assert.equal(missing.status, 404);

    const preview = await call({ undoRun: { runId: run.runId } });
    assert.equal(preview.body.dryRun, true);
    assert.equal(preview.body.compensations.length, 1);
    assert.equal(preview.body.compensations[0].kind, 'closeIssue');
    assert.equal(pushed.length, before, 'a preview queues nothing');

    const real = await call({ undoRun: { runId: run.runId, dryRun: false } });
    assert.equal(real.body.dryRun, false);
    assert.equal(real.body.queued, 1);
    assert.equal(real.body.created, 1);
    assert.equal(pushed.length, before + 1);

    const again = await call({ undoRun: { runId: run.runId, dryRun: false } });
    assert.equal(again.body.created, 0, 'same undo request key: no second row');
    assert.equal(pushed.length, before + 1, 'and no second queue message');
  } finally {
    restore();
    resetEffectDependencies();
    resetStore();
  }
});
