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
import { resetFaultInjection } from '../../src/chaos/faults.js';
import { childIssueUpdated } from '../../src/triggers/childIssueUpdated.js';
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
  // Drop a fault left behind by a world that did not close. The schedule is
  // process memory, and scenarios in this file share one process.
  resetFaultInjection();
  const seed = loadSeed();
  const clock = createClock();
  const bus = createQueueBus(clock);
  const sdk = createSimulationKvs();
  // The Jira fake is built before `runtime` exists. The callback reads this
  // holder, which is assigned once the runtime bag is ready. A transition
  // cannot happen before `createWorld` returns, so the holder is set.
  /** @type {object|null} */
  let runtimeRef = null;
  const jira = createFakeJira({
    issues: seedJiraIssues(seed, { poison: options.poison }),
    failSearch: options.failSearch,
    onIssueUpdated: (event) => {
      if (!runtimeRef) {
        return undefined;
      }
      // Same function the manifest names. `leadDependencies` is the
      // in-memory queue and store, so a gate approval releases the next
      // step onto this world's bus.
      return childIssueUpdated(event, { leadDependencies: runtimeRef });
    },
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

  const env = { ...(options.env ?? {}) };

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
    // The fault gate reads this object. Scenarios leave it empty, so the
    // hooks stay off and do not push a second effect or wrap Jira.
    env,
  });

  /**
   * @param {{runId: string, stepId: string, attempt: number}} payload
   */
  async function enqueueStep(payload) {
    const queue = new bus.Queue({ key: 'step-queue' });
    return queue.push({ body: payload });
  }

  function enqueue(input) {
    return enqueueEffect(input, {
      store,
      queue: effectQueue,
      sleep: async () => {},
      env,
    });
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
  runtimeRef = runtime;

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
    /**
     * Move an issue the way a person would, through the fake transition
     * endpoint. The fake then runs `childIssueUpdated`. `actor` is the
     * account id copied onto that product event.
     *
     * The board only has To Do (11), In Progress (21), and Done (31).
     *
     * @param {string} issueKey
     * @param {string} toStatusName
     * @param {{actor?: string}} [transitionOptions]
     * @returns {Promise<{ok: boolean, status: number, trigger: object|null}>}
     */
    async transitionIssue(issueKey, toStatusName, transitionOptions = {}) {
      const wanted = String(toStatusName ?? '').trim().toLowerCase();
      const transitionId = wanted === 'done'
        ? '31'
        : wanted === 'to do'
          ? '11'
          : wanted === 'in progress'
            ? '21'
            : '';
      if (!transitionId) {
        throw new Error(
          `simulation board has no transition to "${toStatusName}" (To Do, In Progress, Done)`,
        );
      }
      const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (typeof transitionOptions.actor === 'string' && transitionOptions.actor.length > 0) {
        headers['x-atlassian-account-id'] = transitionOptions.actor;
      }
      const eventsBefore = jira.productEvents.length;
      const response = await jira.requestJira(
        `/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ transition: { id: transitionId } }),
        },
      );
      // A 404 does not deliver a product event. Do not report an older one.
      const delivered = jira.productEvents.length > eventsBefore
        ? jira.productEvents.at(-1)
        : null;
      return {
        ok: response.ok === true,
        status: response.status,
        trigger: delivered && typeof delivered.result === 'object' ? delivered.result : null,
      };
    },
    async close() {
      resetFaultInjection();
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
