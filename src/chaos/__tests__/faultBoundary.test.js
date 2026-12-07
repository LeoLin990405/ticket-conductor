/**
 * Where an armed chaos fault can be seen (docs/chaos-proof.md).
 *
 * `injectFault` stores the schedule in a module-level array in
 * `src/chaos/faults.js`. The `dev-dispatch` webtrigger arms it. The hooks
 * that consume it run in other places:
 *
 * - `takeKillWorker` in the `stepWorker` function (`step-queue` consumer);
 * - `takeJira429` in the `effectApplier` function (`effect-queue` consumer);
 * - `takeDuplicateEffect` in `enqueueEffect`, which runs in whichever
 *   function enqueues the effect. For a run started by a second
 *   `dev-dispatch` call that is `devDispatch` itself (`startRun` ->
 *   `enqueueEffect`).
 *
 * A Forge function cannot pass process memory to another invocation. Two
 * invocations share the array only when Forge runs both in the same warm
 * Node process. That is a runtime behaviour these tests cannot see, so they
 * pin the two ends of it:
 *
 * 1. Same module instance (the warm-process case): the fault fires.
 * 2. A fresh module instance (a cold start, or a different function's
 *    process): the fault is not there, and no take hook fires.
 *
 * They also pin the facts the finding rests on: the arming call returns
 * before it can plan or dispatch, the three hooks live in the files named
 * above, and the manifest gives the webtrigger, the two consumers, and the
 * watchdog four different function keys.
 *
 * Nothing here sets a Forge variable or calls Jira. The env objects are
 * plain objects passed in, except the webtrigger test, which sets and
 * restores `process.env` the same way `faults.test.js` does.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

import { devDispatchWebtrigger } from '../../dev/devDispatch.js';
import { enqueueEffect, resetEffectDependencies } from '../../effects/index.js';
import { createMemoryStore, getRun, resetStore, setStore } from '../../store/index.js';
import {
  APP_ENV,
  FAULT_INJECTION_ENV,
  faultInjectionResidue,
  injectFault,
  resetFaultInjection,
  takeDuplicateEffect,
  takeJira429,
  takeKillWorker,
} from '../faults.js';

const root = new URL('../../../', import.meta.url);

/** The development gate, as a plain object. Nothing reads process.env. */
const DEVELOPMENT = Object.freeze({
  [FAULT_INJECTION_ENV]: 'development',
  [APP_ENV]: 'development',
});

/**
 * A second, independent instance of `faults.js`.
 *
 * Node caches an ES module by its URL. A different query string is a
 * different URL, so this import evaluates the file again and gets its own
 * `pending` array. That is what a cold start, or a separate Node process
 * for another Forge function, sees: the same code with an empty schedule.
 *
 * @param {string} label Makes each call a new instance.
 * @returns {Promise<typeof import('../faults.js')>}
 */
async function freshFaultsModule(label) {
  return import(`../faults.js?instance=${encodeURIComponent(label)}`);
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

test('a fault armed in one module instance is not seen by a fresh instance', async () => {
  resetFaultInjection();
  try {
    // The webtrigger side: three faults in this process.
    assert.equal(injectFault({ type: 'kill-worker' }, DEVELOPMENT).armed, true);
    assert.equal(injectFault({ type: 'duplicate-effect' }, DEVELOPMENT).armed, true);
    assert.equal(injectFault({ type: 'jira-429' }, DEVELOPMENT).armed, true);
    assert.equal(faultInjectionResidue(), '3 armed, id counter 3');

    // The consumer side, as a cold process would load it. Same gate, same
    // code, empty schedule. None of the three hooks fires.
    const worker = await freshFaultsModule('step-worker');
    const applier = await freshFaultsModule('effect-applier');
    assert.equal(worker.faultInjectionResidue(), null);
    assert.equal(applier.faultInjectionResidue(), null);
    assert.equal(worker.takeKillWorker({ stepId: 'step-1' }, DEVELOPMENT), null);
    assert.equal(applier.takeJira429('request-key-1', DEVELOPMENT), null);
    assert.equal(applier.takeDuplicateEffect('request-key-1', DEVELOPMENT), null);

    // The arming instance still holds all three. Nothing was carried over
    // and nothing was consumed.
    assert.equal(faultInjectionResidue(), '3 armed, id counter 3');
  } finally {
    resetFaultInjection();
  }
});

test('a fault armed in the same module instance fires once (the warm-process case)', () => {
  resetFaultInjection();
  try {
    injectFault({ type: 'kill-worker' }, DEVELOPMENT);
    injectFault({ type: 'duplicate-effect' }, DEVELOPMENT);
    injectFault({ type: 'jira-429' }, DEVELOPMENT);

    assert.equal(takeKillWorker({ stepId: 'step-1' }, DEVELOPMENT)?.type, 'kill-worker');
    assert.equal(takeDuplicateEffect('request-key-1', DEVELOPMENT)?.type, 'duplicate-effect');
    assert.equal(takeJira429('request-key-1', DEVELOPMENT)?.type, 'jira-429');

    // Each fault is consumed once.
    assert.equal(takeKillWorker({ stepId: 'step-2' }, DEVELOPMENT), null);
    assert.equal(takeDuplicateEffect('request-key-2', DEVELOPMENT), null);
    assert.equal(takeJira429('request-key-2', DEVELOPMENT), null);
  } finally {
    resetFaultInjection();
  }
});

test('the injectFault body arms and returns: it never plans or dispatches in the same call', async () => {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  resetFaultInjection();
  const restore = withProcessEnv({
    DEV_WEBTRIGGER_SECRET: 'test-secret',
    [FAULT_INJECTION_ENV]: 'development',
    [APP_ENV]: 'development',
  });
  try {
    // A real run in planning, so a fall-through to startRun would change it.
    const run = await store.createRun({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      createdBy: 'acct',
    });
    await store.createSteps(run.runId, [
      { title: 'Research', workerType: 'research', input: 'refunds' },
    ]);

    const reply = await devDispatchWebtrigger({
      headers: { 'x-dev-secret': 'test-secret' },
      body: JSON.stringify({
        injectFault: { type: 'duplicate-effect' },
        runId: run.runId,
        plan: { epicKey: 'PAY-1', goal: 'x', stepsJson: '[]' },
      }),
    });
    assert.equal(reply.statusCode, 200);
    assert.deepEqual(JSON.parse(reply.body), {
      armed: true,
      id: 'fault-1',
      type: 'duplicate-effect',
    });

    // No dispatch: the run is still planning and no effect row exists.
    assert.equal((await getRun(run.runId)).status, 'planning');
    assert.deepEqual(await store.listEffectsByRun(run.runId), []);
    // The fault sits in this process, unconsumed, waiting for a later call.
    assert.equal(faultInjectionResidue(), '1 armed, id counter 1');
  } finally {
    restore();
    resetFaultInjection();
    resetStore();
  }
});

test('duplicate-effect armed by the webtrigger fires in a later enqueueEffect of the same instance only', async () => {
  // This is the one fault whose take can run in the devDispatch function:
  // a second dev-dispatch call ({runId}) runs startRun, and startRun calls
  // enqueueEffect for every child issue. The test calls enqueueEffect
  // directly with an injected queue so no Forge module is loaded.
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  resetFaultInjection();
  const restore = withProcessEnv({
    DEV_WEBTRIGGER_SECRET: 'test-secret',
    [FAULT_INJECTION_ENV]: 'development',
    [APP_ENV]: 'development',
  });
  try {
    const armed = await devDispatchWebtrigger({
      headers: { 'x-dev-secret': 'test-secret' },
      body: JSON.stringify({ injectFault: { type: 'duplicate-effect' } }),
    });
    assert.equal(JSON.parse(armed.body).armed, true);

    const run = await store.createRun({
      epicKey: 'PAY-1',
      projectKey: 'PAY',
      goal: 'Ship refunds',
      createdBy: 'acct',
    });
    const [step] = await store.createSteps(run.runId, [
      { title: 'Research', workerType: 'research', input: 'refunds' },
    ]);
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

    // Same process: one row, two queue messages, injected counted on the run.
    assert.equal(pushed.length, 2);
    assert.equal((await store.getRun(run.runId)).budget.chaos.injected, 1);
    assert.equal(faultInjectionResidue(), '1 duplicate marker(s), id counter 1');

    // The applier would claim the heal marker in its own process. A fresh
    // instance has no marker, so `healed` would not move there.
    const applier = await freshFaultsModule('effect-applier-heal');
    assert.equal(applier.claimDuplicateHeal(requestKey, DEVELOPMENT), null);
  } finally {
    restore();
    resetFaultInjection();
    resetEffectDependencies();
  }
});

test('each take hook is called from exactly one source file', () => {
  // If a hook moves, the finding in docs/chaos-proof.md moves with it.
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
