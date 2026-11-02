/**
 * One simulated Forge installation.
 *
 * The world installs the real store adapter on top of {@link createSimulationKvs},
 * points the effects queue and the step queue at the in-memory bus, and hands
 * the real action functions, step worker, and watchdog that bus. `fetch` is
 * replaced so a stray network call fails the scenario.
 *
 * Rovo invocation goes through the same functions the manifest names
 * (`planSplit`, `dispatchRun`, and the rest). The Forge action wrapper only
 * forwards `(payload, context)`. There is no Forge container here, so the
 * simulator passes the in-memory runtime as the third argument those
 * functions already accept in tests. Errors are returned as
 * `{ok:false, error, code}`, which is what `actionHandler` does at the
 * boundary.
 *
 * @module tests/simulation/world
 */

import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  dispatchRun,
  forkRun,
  getRunStatus,
  planSplit,
  recallMemory,
  recordDecision,
  replayRun,
} from '../../src/actions/index.js';
import { handoffGoal } from '../../src/actions/handoff.js';
import {
  configureEffects,
  effectApplierHandler,
  enqueueEffect,
  resetEffectDependencies,
} from '../../src/effects/index.js';
import { resetMemory } from '../../src/memory/index.js';
import { resetLocks } from '../../src/run/locks.js';
import { resetStore, setStore, createForgeStore } from '../../src/store/index.js';
import { resetLlmCache } from '../../src/worker/llm.js';
import { resetWorkerTypes, stepWorkerHandler } from '../../src/worker/index.js';
import { resetSkillModel } from '../../src/skills/index.js';
import { createWatchdog } from '../../src/watchdog/index.js';

import {
  createClock,
  createFakeConfluence,
  createFakeJira,
  createFakeLlm,
  createQueueBus,
  createSimulationKvs,
  createWorkerJira,
  DEMO_PAGES,
  seedJiraIssues,
} from './fakes.mjs';

const silentLogger = {
  info() {},
  warn() {},
  error() {},
};

/**
 * Action key in the manifest → the function that implements it.
 * The keys are what another agent (and `rovo:mcp`) invoke.
 */
const ROVO_ACTIONS = Object.freeze({
  'plan-split': planSplit,
  'dispatch-run': dispatchRun,
  'get-run-status': getRunStatus,
  'recall-memory': recallMemory,
  'record-decision': recordDecision,
  'replay-run': replayRun,
  'fork-run': forkRun,
});

/**
 * @returns {object}
 */
export function loadSeed() {
  const url = new URL('../../demo/seed.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * @param {object} [options]
 * @param {boolean} [options.poison] Copy the injection strings onto seeded issues.
 * @param {boolean} [options.failSearch] Research search throws the billing-api error.
 * @param {{mode?: string, error?: string, reply?: Function}|null} [options.llm]
 *   `null` installs `{disabled:true}` so workers stay on the template and do
 *   not call `chat`. Omit it for the same default.
 * @param {Record<string, string>} [options.env]
 */
export async function createWorld(options = {}) {
  const seed = loadSeed();
  const clock = createClock();
  const bus = createQueueBus(clock);
  const sdk = createSimulationKvs();
  const jira = createFakeJira({
    issues: seedJiraIssues(seed, { poison: options.poison }),
    failSearch: options.failSearch,
  });
  const confluence = createFakeConfluence({ pages: [...DEMO_PAGES] });
  const llm = options.llm
    ? createFakeLlm(options.llm)
    : { disabled: true, calls: [] };

  let sequence = 0;
  const store = createForgeStore({
    sdk,
    now: () => clock.now,
    newId: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
  });
  setStore(store);

  const effectQueue = {
    async push(event) {
      const queue = new bus.Queue({ key: 'effect-queue' });
      return queue.push(event);
    },
  };
  configureEffects({
    store,
    queue: effectQueue,
    requestJira: jira.requestJira,
    logger: silentLogger,
    now: () => clock.now,
  });

  const env = { ...(options.env ?? {}) };

  /**
   * @param {{runId: string, stepId: string, attempt: number}} payload
   */
  async function enqueueStep(payload) {
    const queue = new bus.Queue({ key: 'step-queue' });
    return queue.push({ body: payload });
  }

  function enqueue(input) {
    return enqueueEffect(input, { store, queue: effectQueue, sleep: async () => {} });
  }

  const runtime = {
    store,
    enqueueEffect: enqueue,
    enqueueStep,
    jira: createWorkerJira(jira),
    confluence,
    llm,
    now: () => clock.now,
    logger: silentLogger,
    sleep: async () => {},
    env,
    allowLeadLlm: true,
  };

  const watchdog = createWatchdog({
    store,
    pushStep: async (body) => {
      const queue = new bus.Queue({ key: 'step-queue' });
      return queue.push({ body });
    },
    pushEffect: async (body) => {
      const queue = new bus.Queue({ key: 'effect-queue' });
      return queue.push({ body });
    },
    enqueueEffect: enqueue,
    now: () => clock.now,
    logger: silentLogger,
    env,
  });

  const previousFetch = globalThis.fetch;
  /** @type {string[]} */
  const fetches = [];
  globalThis.fetch = async (input) => {
    const target = typeof input === 'string' ? input : String(input?.url ?? input);
    fetches.push(target);
    throw new Error(`simulation forbids fetch(${target}). Ticket text is data.`);
  };

  return {
    seed,
    clock,
    bus,
    sdk,
    store,
    jira,
    confluence,
    llm,
    runtime,
    watchdog,
    env,
    fetches,
    /**
     * Call one Rovo action the way another agent would, against this world.
     *
     * @param {string} key Manifest action key, such as `plan-split`.
     * @param {Record<string, unknown>} payload
     * @param {Record<string, unknown>} [context]
     */
    async invoke(key, payload, context = { principal: { accountId: 'account-demo' } }) {
      const handler = ROVO_ACTIONS[key];
      if (!handler) {
        return { ok: false, error: `unknown action ${key}`, code: 'UNKNOWN_ACTION' };
      }
      try {
        const result = await handler(payload, context, runtime);
        if (result && typeof result === 'object' && result.ok === false) return result;
        return result;
      } catch (error) {
        const normalized = error instanceof Error ? error : new Error(String(error));
        return {
          ok: false,
          error: normalized.message,
          code: /** @type {any} */ (normalized).code ?? 'ERROR',
        };
      }
    },
    /**
     * Another agent hands a goal to Conductor: recall, plan, dispatch, status.
     *
     * @param {Record<string, unknown>} input
     */
    handoff(input) {
      return handoffGoal(input, { principal: { accountId: 'account-demo' } }, runtime);
    },
    async drainEffects() {
      let guard = 0;
      while (bus.ready('effect-queue') > 0) {
        guard += 1;
        if (guard > 80) {
          throw new Error(`effect-queue did not drain (${bus.size('effect-queue')} left)`);
        }
        await effectApplierHandler(bus.shift('effect-queue'));
      }
    },
    /**
     * Apply every ready effect, then one ready step, and repeat.
     * Effects go first so a child issue exists before the worker comments.
     *
     * @returns {Promise<object[]>}
     */
    async drain() {
      /** @type {object[]} */
      const stepResults = [];
      let guard = 0;
      while (bus.ready('effect-queue') > 0 || bus.ready('step-queue') > 0) {
        guard += 1;
        if (guard > 120) {
          throw new Error(
            `queues did not drain (effects=${bus.size('effect-queue')} steps=${bus.size('step-queue')})`,
          );
        }
        if (bus.ready('effect-queue') > 0) {
          await effectApplierHandler(bus.shift('effect-queue'));
        } else {
          stepResults.push(await stepWorkerHandler(bus.shift('step-queue'), runtime));
        }
      }
      return stepResults;
    },
    async close() {
      resetWorkerTypes();
      resetLocks();
      resetStore();
      resetEffectDependencies();
      resetMemory();
      resetLlmCache();
      resetSkillModel();
      globalThis.fetch = previousFetch;
    },
  };
}

/**
 * Queue scenarios so they do not overlap the process-wide store singleton.
 *
 * @param {string} name
 * @param {() => Promise<void>} fn
 */
let chain = Promise.resolve();
export function testSerial(name, fn) {
  const run = chain.then(() => fn());
  chain = run.then(() => {}, () => {});
  test(name, () => run);
}
