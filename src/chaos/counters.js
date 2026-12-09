/**
 * Chaos counters on the run the panel already reads (novelty #7).
 *
 * The three numbers live on `run.budget.chaos`, the existing `any`
 * attribute, next to the drill's `armed` and `fired` lists
 * (chaos/state.js). There is no new entity, scope, queue, or step status.
 * Every write here happens only when the fault gate is open and something
 * actually changes. Production and staging read and write nothing here.
 *
 * What each number means
 * ----------------------
 * - `injected` — a fault fired. A kill stopped the worker, a duplicate
 *   queue message was pushed, or the applier returned an injected 429.
 *   Arming a fault that never fires does not count. `faults.js` counts it
 *   in the same write that takes the fault.
 * - `healed` — the matching recovery. The watchdog retried a killed step,
 *   the applier dropped a duplicate request key that was already applied,
 *   or the effect retry applied after the injected 429.
 * - `duplicateWrites` — a Jira mutation completed twice for a request key
 *   the drill attacked. The duplicate-effect path is supposed to leave this
 *   at 0. The applier still skips a row that is already `applied`.
 *
 * Each recovery is found by the fault's `fired` entry on the run, so the
 * function that heals (the watchdog, the applier) does not need the memory
 * of the function where the fault fired.
 *
 * @module chaos/counters
 */

import { isFaultInjectionEnabled } from './faults.js';
import { updateChaosState } from './state.js';

/**
 * Run a counter update without letting it change the caller's outcome.
 * A lost counter must not fail a kill, retry an effect, or undo a
 * watchdog retry. The caller still awaits it so the number is stored
 * before the handler returns.
 *
 * @param {{warn?: Function, error?: Function}|null|undefined} logger
 * @param {() => Promise<unknown>} task
 * @returns {Promise<unknown>}
 */
export async function safeChaos(logger, task) {
  try {
    return await task();
  } catch (error) {
    const warn = logger && typeof logger.warn === 'function' ? logger.warn : null;
    if (warn) {
      warn.call(logger, 'Chaos counter was not stored', error);
    }
    return null;
  }
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function nonEmpty(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Mark the first open fault of `type` with this key healed.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {string} runId
 * @param {'kill-worker'|'duplicate-effect'} type
 * @param {string} key
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<any|null>} The stored run, or null when nothing healed.
 */
async function heal(store, runId, type, key, env) {
  if (!isFaultInjectionEnabled(env)) return null;
  if (!nonEmpty(runId) || !nonEmpty(key)) return null;
  const result = await updateChaosState(store, runId, (state) => {
    const fault = state.fired.find((item) => item.type === type && item.key === key && !item.healed);
    if (!fault) return { changed: false, value: false };
    fault.healed = true;
    state.healed += 1;
    return { changed: true, value: true };
  });
  return result && result.value ? result.run : null;
}

/**
 * The watchdog retried a step that a kill had left `running`.
 * A normal stuck step has no `fired` kill, so nothing is written.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {{stepId?: string, runId?: string}|null|undefined} step
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<any|null>}
 */
export async function recordKillHealed(store, step, env) {
  return heal(store, step?.runId ?? '', 'kill-worker', step?.stepId ?? '', env);
}

/**
 * The applier saw an already-applied request key and did not call Jira.
 * Only a key that a duplicate fault pushed counts. An ordinary
 * at-least-once redelivery is not a heal.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {{requestKey?: string, runId?: string}|null|undefined} effect
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<any|null>}
 */
export async function recordDuplicateHealed(store, effect, env) {
  return heal(store, effect?.runId ?? '', 'duplicate-effect', effect?.requestKey ?? '', env);
}

/**
 * One Jira mutation just finished for this request key.
 *
 * Only keys a duplicate or a 429 fault fired on are watched. The first
 * completed mutation of such a key is counted on its `fired` entry; a
 * second one is a duplicate write. The first one after an injected 429 is
 * that fault's heal. A key the drill did not touch writes nothing.
 *
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {{requestKey?: string, runId?: string}|null|undefined} effect
 * @param {Record<string, string|undefined>} env
 * @returns {Promise<any|null>}
 */
export async function recordJiraWrite(store, effect, env) {
  if (!isFaultInjectionEnabled(env)) return null;
  const requestKey = effect?.requestKey;
  const runId = effect?.runId;
  if (!nonEmpty(requestKey) || !nonEmpty(runId)) return null;
  const result = await updateChaosState(store, runId, (state) => {
    const watched = state.fired.filter((item) => item.key === requestKey && item.type !== 'kill-worker');
    if (watched.length === 0) return { changed: false, value: false };
    const writes = Math.max(...watched.map((item) => item.writes ?? 0)) + 1;
    for (const item of watched) {
      item.writes = writes;
      if (item.type === 'jira-429' && !item.healed) {
        item.healed = true;
        state.healed += 1;
      }
    }
    if (writes > 1) state.duplicateWrites += 1;
    return { changed: true, value: true };
  });
  return result && result.value ? result.run : null;
}
