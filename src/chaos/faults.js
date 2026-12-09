/**
 * Simulator and development fault injection (novelty #7, chaos mode).
 *
 * Three faults, each consumed once:
 * - `kill-worker` stops a step after it has started and before its effects
 *   are queued. The step stays `running`. The watchdog is what retries it.
 * - `duplicate-effect` pushes the same `effect-queue` message a second time.
 *   The applier still applies that request key once.
 * - `jira-429` makes the next Jira call in the effect applier return HTTP 429.
 *   The existing retry path treats 429 as retryable. This module does not
 *   change the retry delay.
 *
 * A fault is armed for one run and stored on that run
 * (`run.budget.chaos.armed`, chaos/state.js). The `dev-dispatch` webtrigger
 * arms it; the step worker, the effect applier and the watchdog are other
 * Forge functions, and each reads the run it is working on. Before
 * 2026-12-09 the schedule was this module's memory, which another
 * function's process never saw (docs/chaos-proof.md).
 *
 * The gate is closed unless the caller passes an environment that is
 * explicitly the simulator or the Forge development environment:
 *
 * - `CONDUCTOR_FAULT_INJECTION=simulation` and `CONDUCTOR_SIMULATION=1`.
 *   The simulator sets both. A Forge install does not set `CONDUCTOR_SIMULATION`.
 * - `CONDUCTOR_FAULT_INJECTION=development` and `CONDUCTOR_APP_ENV=development`.
 *   Set those two Forge variables in development only, if a live demo needs
 *   the same switch. Do not set them in staging or production.
 *
 * `CONDUCTOR_APP_ENV=production` or `staging` closes the gate even when the
 * other variables are present. With the gate closed, `injectFault` stores
 * nothing, and the hooks return before they read the run, so a production
 * worker, queue push or Jira call reads and writes no more than before.
 *
 * @module chaos/faults
 */

import { MAX_ARMED_FAULTS } from './shape.js';
import { updateChaosState } from './state.js';

/** Forge variable / simulator env. Value is `simulation` or `development`. */
export const FAULT_INJECTION_ENV = 'CONDUCTOR_FAULT_INJECTION';

/**
 * Set to `1` by the simulator only. Production code never sets this.
 * Required together with `CONDUCTOR_FAULT_INJECTION=simulation`.
 */
export const SIMULATION_ENV = 'CONDUCTOR_SIMULATION';

/**
 * Name of the Forge environment this install is running in.
 * Fault injection accepts only `development`. `production` and `staging`
 * force the gate closed.
 */
export const APP_ENV = 'CONDUCTOR_APP_ENV';

/** Fault names the dev-dispatch body and the tests may arm. */
export const FAULT_TYPES = Object.freeze([
  'kill-worker',
  'duplicate-effect',
  'jira-429',
]);

/**
 * @param {Record<string, string|undefined>|null|undefined} env
 * @param {string} name
 * @returns {string}
 */
function readEnv(env, name) {
  if (!env || typeof env !== 'object') return '';
  const raw = env[name];
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * True only for the simulator or the development environment.
 *
 * Production and staging are refused first, before the mode is read, so a
 * copied variable cannot arm a fault there.
 *
 * @param {Record<string, string|undefined>} [env] Environment-like object.
 *   Defaults to `process.env`. Tests pass their own object and leave
 *   `process.env` alone.
 * @returns {boolean}
 */
export function isFaultInjectionEnabled(env = process.env) {
  const appEnv = readEnv(env, APP_ENV);
  if (appEnv === 'production' || appEnv === 'staging' || appEnv === 'prod') {
    return false;
  }
  const mode = readEnv(env, FAULT_INJECTION_ENV);
  if (mode === 'simulation') {
    const simulation = readEnv(env, SIMULATION_ENV);
    return simulation === '1' || simulation === 'true';
  }
  if (mode === 'development') {
    return appEnv === 'development';
  }
  return false;
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function nonEmpty(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Arm one fault on a run. A closed gate returns `{armed: false, reason:
 * 'disabled'}` and reads nothing, including when the type is unknown, so
 * callers cannot probe the feature by its error text while the flag is off.
 *
 * `runId` names the run the fault is for: arm after the plan is saved and
 * before it is dispatched. `stepId` or `requestKey` aims it; without one
 * it fires at the first matching hook of that run.
 *
 * @param {any} spec `{type, runId, stepId?, requestKey?, retryAfterSeconds?}`
 * @param {Record<string, string|undefined>} env
 * @param {{getRun: Function, updateRun: Function}} store
 * @returns {Promise<{armed: false, reason: string}|{armed: true, id: string, type: string, runId: string}>}
 */
export async function injectFault(spec, env, store) {
  if (!isFaultInjectionEnabled(env)) {
    return { armed: false, reason: 'disabled' };
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { armed: false, reason: 'invalid' };
  }
  const type = spec.type;
  if (!FAULT_TYPES.includes(type)) {
    return { armed: false, reason: 'unknown-type' };
  }
  if (!nonEmpty(spec.runId)) {
    return { armed: false, reason: 'run-required' };
  }
  const result = await updateChaosState(store, spec.runId, (state) => {
    if (state.armed.length >= MAX_ARMED_FAULTS) {
      return { changed: false, value: null };
    }
    /** @type {import('./shape.js').ArmedFault} */
    const fault = { id: `fault-${state.armed.length + state.fired.length + 1}`, type };
    if (nonEmpty(spec.stepId)) fault.stepId = spec.stepId;
    if (nonEmpty(spec.requestKey)) fault.requestKey = spec.requestKey;
    if (type === 'jira-429') {
      const retryAfter = spec.retryAfterSeconds;
      fault.retryAfterSeconds = Number.isInteger(retryAfter) && retryAfter >= 0 && retryAfter <= 60
        ? retryAfter
        : 1;
    }
    state.armed.push(fault);
    return { changed: true, value: fault };
  });
  if (!result) return { armed: false, reason: 'run-not-found' };
  if (!result.value) return { armed: false, reason: 'too-many-armed' };
  return { armed: true, id: result.value.id, type, runId: spec.runId };
}

/**
 * Fire the first armed fault of `type` on this run that `match` accepts:
 * it leaves `armed`, joins `fired` under `key`, and `injected` goes up, in
 * one write. Two functions that try at once cannot both fire it.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {string} runId
 * @param {'kill-worker'|'duplicate-effect'|'jira-429'} type
 * @param {string} key Step id of a kill, request key of the other two.
 * @param {Record<string, string|undefined>} env
 * @param {(fault: import('./shape.js').ArmedFault) => boolean} match
 * @returns {Promise<import('./shape.js').ArmedFault|null>}
 */
async function fire(store, runId, type, key, env, match) {
  if (!isFaultInjectionEnabled(env)) return null;
  if (!nonEmpty(runId) || !nonEmpty(key)) return null;
  const result = await updateChaosState(store, runId, (state) => {
    const index = state.armed.findIndex((fault) => fault.type === type && match(fault));
    if (index < 0) return { changed: false, value: null };
    const [fault] = state.armed.splice(index, 1);
    state.fired.push({ id: fault.id, type, key });
    state.injected += 1;
    return { changed: true, value: fault };
  });
  return result ? result.value : null;
}

/**
 * The kill hook for one running step. The step worker calls this from
 * `ctx.faultCheckpoint` after the worker has started its own reads.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {{stepId?: string, runId?: string}|null|undefined} step
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<import('./shape.js').ArmedFault|null>}
 */
export async function takeKillWorker(store, step, env) {
  const stepId = step && typeof step.stepId === 'string' ? step.stepId : '';
  const runId = step && typeof step.runId === 'string' ? step.runId : '';
  return fire(store, runId, 'kill-worker', stepId, env, (fault) => !fault.stepId || fault.stepId === stepId);
}

/**
 * The duplicate hook for one effect that was just pushed.
 * A fault with no `requestKey` matches the run's next effect. A fault that
 * names a key waits until that key is pushed.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {string} runId
 * @param {string} requestKey
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<import('./shape.js').ArmedFault|null>}
 */
export async function takeDuplicateEffect(store, runId, requestKey, env) {
  return fire(store, runId, 'duplicate-effect', requestKey, env,
    (fault) => !fault.requestKey || fault.requestKey === requestKey);
}

/**
 * The 429 hook for one Jira call inside the effect applier.
 * Same matching rule as {@link takeDuplicateEffect}.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {string} runId
 * @param {string} requestKey Effect being applied.
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<import('./shape.js').ArmedFault|null>}
 */
export async function takeJira429(store, runId, requestKey, env) {
  return fire(store, runId, 'jira-429', requestKey, env,
    (fault) => !fault.requestKey || fault.requestKey === requestKey);
}

/**
 * A `fetch` Response with status 429 and a `Retry-After` header.
 *
 * The effect applier already treats status 429 as retryable. The header is
 * what the retry waits on, capped at the queue maximum of 900 seconds. The
 * fault's own `retryAfterSeconds` stays in 0–60. A 429 with no header still
 * uses the applier's exponential backoff.
 *
 * @param {number} retryAfterSeconds
 * @returns {Response}
 */
export function jira429Response(retryAfterSeconds) {
  const seconds = Number.isInteger(retryAfterSeconds) && retryAfterSeconds >= 0
    ? retryAfterSeconds
    : 1;
  return new Response(
    JSON.stringify({
      errorMessages: ['Fault injection returned a Jira 429.'],
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(seconds),
      },
    },
  );
}
