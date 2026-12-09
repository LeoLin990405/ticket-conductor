/**
 * Where an armed chaos fault can be seen (docs/chaos-proof.md).
 *
 * The `dev-dispatch` webtrigger arms a fault. The hooks that consume it run
 * in other Forge functions:
 *
 * - `takeKillWorker` in the `stepWorker` function (`step-queue` consumer);
 * - `takeJira429` in the `effectApplier` function (`effect-queue` consumer);
 * - `takeDuplicateEffect` in `enqueueEffect`, which runs in whichever
 *   function enqueues the effect;
 * - the kill's heal in the watchdog, the duplicate's heal in the applier.
 *
 * Until 2026-12-09 the schedule and the heal marks were module memory in
 * `src/chaos/faults.js`, so a fault armed by the webtrigger reached another
 * function only if Forge happened to run both in one warm Node process.
 * They are now stored on the run (`run.budget.chaos`, src/chaos/state.js).
 * These tests load a second, independent instance of the chaos modules,
 * which is what a cold start or another function's process sees, and show
 * that it fires the fault and records the heal through the shared store.
 *
 * Nothing here sets a Forge variable or calls Jira. The env objects are
 * plain objects passed in, except the webtrigger tests, which set and
 * restore `process.env` the same way `faults.test.js` does.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

import { devDispatchWebtrigger } from '../../dev/devDispatch.js';
import { enqueueEffect, resetEffectDependencies } from '../../effects/index.js';
import { readChaosCounters } from '../../run/budget.js';
import { createMemoryStore, getRun, resetStore, setStore } from '../../store/index.js';
import { APP_ENV, FAULT_INJECTION_ENV, injectFault } from '../faults.js';
import { readChaosState } from '../state.js';

const root = new URL('../../../', import.meta.url);

/** The development gate, as a plain object. Nothing reads process.env. */
const DEVELOPMENT = Object.freeze({
  [FAULT_INJECTION_ENV]: 'development',
  [APP_ENV]: 'development',
});

/**
 * A second, independent instance of a chaos module.
 *
 * Node caches an ES module by its URL. A different query string is a
 * different URL, so this import evaluates the file again with its own
 * module state. That is what a cold start, or a separate Node process for
 * another Forge function, sees.
 *
 * @param {string} file
 * @param {string} label Makes each call a new instance.
 */
async function freshModule(file, label) {
  return import(`../${file}?instance=${encodeURIComponent(label)}`);
}

/**
 * Set some `process.env` keys and return a function that puts them back.
 *
 * @param {Record<string, string|undefined>} next
 * @returns {() => void}
 */
function withProcessEnv(next) {
  const previous = Object.fromEntries(Object.keys(next).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

/**
 * @param {ReturnType<typeof createMemoryStore>} store
 */
async function plannedRun(store) {
  const run = await store.createRun({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Ship refunds',
    createdBy: 'acct',
  });
  const [step] = await store.createSteps(run.runId, [
    { title: 'Research', workerType: 'research', input: 'refunds' },
  ]);
  return { run, step };
}

test('a fault armed in one module instance fires in a fresh instance, once', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  const { run, step } = await plannedRun(store);
  assert.equal((await injectFault({ type: 'kill-worker', runId: run.runId }, DEVELOPMENT, store)).armed, true);
  assert.equal((await injectFault({ type: 'jira-429', runId: run.runId }, DEVELOPMENT, store)).armed, true);
  assert.equal((await injectFault({ type: 'duplicate-effect', runId: run.runId }, DEVELOPMENT, store)).armed, true);

  // Three other "functions": a worker, an applier, and whichever function
  // enqueues the effect. Each has its own module instance.
  const worker = await freshModule('faults.js', 'step-worker');
  const applier = await freshModule('faults.js', 'effect-applier');
  const enqueuer = await freshModule('faults.js', 'enqueue');
  assert.equal((await worker.takeKillWorker(store, step, DEVELOPMENT))?.type, 'kill-worker');
  assert.equal((await applier.takeJira429(store, run.runId, 'request-key-1', DEVELOPMENT))?.type, 'jira-429');
  assert.equal((await enqueuer.takeDuplicateEffect(store, run.runId, 'request-key-1', DEVELOPMENT))?.type, 'duplicate-effect');

  // Each fault fired once. A second take, in any instance, finds nothing.
  assert.equal(await worker.takeKillWorker(store, step, DEVELOPMENT), null);
  const again = await freshModule('faults.js', 'second-worker');
  assert.equal(await again.takeKillWorker(store, step, DEVELOPMENT), null);
  assert.equal(await again.takeJira429(store, run.runId, 'request-key-1', DEVELOPMENT), null);

  const stored = await store.getRun(run.runId);
  assert.deepEqual(readChaosCounters(stored.budget), { injected: 3, healed: 0, duplicateWrites: 0 });
  assert.deepEqual(readChaosState(stored.budget).armed, []);
});

test('the heal is recorded by a different instance from the one where the fault fired', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  const { run, step } = await plannedRun(store);
  await injectFault({ type: 'kill-worker', runId: run.runId }, DEVELOPMENT, store);
  await injectFault({ type: 'duplicate-effect', runId: run.runId }, DEVELOPMENT, store);
  const worker = await freshModule('faults.js', 'worker-heal');
  assert.ok(await worker.takeKillWorker(store, step, DEVELOPMENT));
  assert.ok(await worker.takeDuplicateEffect(store, run.runId, 'request-key-1', DEVELOPMENT));

  // The watchdog and the applier, in their own instances.
  const watchdog = await freshModule('counters.js', 'watchdog');
  const applier = await freshModule('counters.js', 'applier');
  assert.ok(await watchdog.recordKillHealed(store, step, DEVELOPMENT));
  assert.ok(await applier.recordDuplicateHealed(store, { runId: run.runId, requestKey: 'request-key-1' }, DEVELOPMENT));
  // Healing twice does not count twice.
  assert.equal(await watchdog.recordKillHealed(store, step, DEVELOPMENT), null);
  assert.deepEqual(readChaosCounters((await store.getRun(run.runId)).budget), { injected: 2, healed: 2, duplicateWrites: 0 });
});

test('the injectFault body arms and returns: it never plans or dispatches in the same call', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  const restore = withProcessEnv({
    DEV_WEBTRIGGER_SECRET: 'test-secret',
    [FAULT_INJECTION_ENV]: 'development',
    [APP_ENV]: 'development',
  });
  try {
    // A real run in planning, so a fall-through to startRun would change it.
    const { run } = await plannedRun(store);
    const reply = await devDispatchWebtrigger({
      headers: { 'x-dev-secret': 'test-secret' },
      body: JSON.stringify({
        injectFault: { type: 'duplicate-effect', runId: run.runId },
        runId: run.runId,
        plan: { epicKey: 'PAY-1', goal: 'x', stepsJson: '[]' },
      }),
    });
    assert.equal(reply.statusCode, 200);
    assert.deepEqual(JSON.parse(reply.body), {
      armed: true,
      id: 'fault-1',
      type: 'duplicate-effect',
      runId: run.runId,
    });

    // No dispatch: the run is still planning and no effect row exists.
    const after = await getRun(run.runId);
    assert.equal(after.status, 'planning');
    assert.deepEqual(await store.listEffectsByRun(run.runId), []);
    // The fault waits on the run, unconsumed, for a later call.
    assert.deepEqual(readChaosState(after.budget).armed, [{ id: 'fault-1', type: 'duplicate-effect' }]);
  } finally {
    restore();
    resetStore();
  }
});

test('duplicate-effect armed by the webtrigger fires in enqueueEffect and heals in another instance', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  const restore = withProcessEnv({
    DEV_WEBTRIGGER_SECRET: 'test-secret',
    [FAULT_INJECTION_ENV]: 'development',
    [APP_ENV]: 'development',
  });
  try {
    const { run, step } = await plannedRun(store);
    const armed = await devDispatchWebtrigger({
      headers: { 'x-dev-secret': 'test-secret' },
      body: JSON.stringify({ injectFault: { type: 'duplicate-effect', runId: run.runId } }),
    });
    assert.equal(JSON.parse(armed.body).armed, true);

    /** @type {unknown[]} */
    const pushed = [];
    const queue = async (event) => {
      pushed.push(event);
    };
    const { requestKey } = await enqueueEffect({
      runId: run.runId,
      stepId: step.stepId,
      kind: 'createIssue',
      payload: { projectKey: 'PAY', parentKey: 'PAY-1', summary: 'Research', issueType: 'Sub-task' },
      discriminator: 'child-issue',
    }, { store, queue, env: DEVELOPMENT });

    // One row, two queue messages, injected counted on the run.
    assert.equal(pushed.length, 2);
    assert.equal((await store.getRun(run.runId)).budget.chaos.injected, 1);

    // The applier claims the heal in its own process, from the run.
    const applier = await freshModule('counters.js', 'effect-applier-heal');
    assert.ok(await applier.recordDuplicateHealed(store, { runId: run.runId, requestKey }, DEVELOPMENT));
    assert.equal((await store.getRun(run.runId)).budget.chaos.healed, 1);
  } finally {
    restore();
    resetStore();
    resetEffectDependencies();
  }
});

test('each take hook is called from exactly one source file', () => {
  // If a hook moves, docs/chaos-proof.md moves with it.
  const callers = {
    takeKillWorker: ['src/worker/index.js'],
    takeJira429: ['src/effects/applier.js'],
    takeDuplicateEffect: ['src/effects/index.js'],
    injectFault: ['src/dev/devDispatch.js'],
  };
  // Every non-test source file under src/, except faults.js itself.
  const files = readdirSync(new URL('src/', root), { recursive: true })
    .filter((file) => file.endsWith('.js') && !file.includes('__tests__'))
    .map((file) => `src/${file.split('\\').join('/')}`)
    .filter((file) => file !== 'src/chaos/faults.js')
    .sort();
  for (const [hook, expected] of Object.entries(callers)) {
    const found = files.filter((file) => {
      const source = readFileSync(new URL(file, root), 'utf8');
      return new RegExp(`\\b${hook}\\(`).test(source);
    });
    assert.deepEqual(found, expected, `${hook} callers`);
  }
});

test('the webtrigger, both consumers, and the watchdog are four different Forge functions', () => {
  const manifest = parse(readFileSync(new URL('manifest.yml', root), 'utf8'));
  const modules = manifest.modules;
  const handlerOf = Object.fromEntries(modules.function.map((fn) => [fn.key, fn.handler]));
  const consumerFor = Object.fromEntries(modules.consumer.map((c) => [c.queue, c.function]));

  const armedIn = modules.webtrigger.find((w) => w.key === 'dev-dispatch').function;
  const killTakenIn = consumerFor['step-queue'];
  const rateLimitTakenIn = consumerFor['effect-queue'];
  const killHealedIn = modules.scheduledTrigger.find((s) => s.key === 'watchdog').function;

  assert.equal(armedIn, 'devDispatch');
  assert.equal(killTakenIn, 'stepWorker');
  assert.equal(rateLimitTakenIn, 'effectApplier');
  assert.equal(killHealedIn, 'watchdogHandler');

  const keys = [armedIn, killTakenIn, rateLimitTakenIn, killHealedIn];
  assert.equal(new Set(keys).size, 4, 'four function keys');
  const handlers = keys.map((key) => handlerOf[key]);
  assert.deepEqual(handlers, [
    'index.devDispatchWebtrigger',
    'index.stepWorkerHandler',
    'index.effectApplierHandler',
    'index.watchdogHandler',
  ]);
});
