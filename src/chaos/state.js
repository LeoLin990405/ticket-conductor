/**
 * The chaos drill's state, stored on the run (novelty #7).
 *
 * Before, the armed faults and the "waiting to heal" marks lived in the
 * memory of one Node process (`faults.js`). The `dev-dispatch` webtrigger
 * armed a fault in its own function; the step worker, the effect applier
 * and the watchdog are three other Forge functions, so a live drill could
 * not see it (docs/chaos-proof.md). Now everything the drill needs is on
 * `run.budget.chaos`, the `any` value the three counters already use, so
 * every function that holds the run id sees the same state:
 *
 * - `injected`, `healed`, `duplicateWrites`: the counters, as before.
 * - `armed`: faults waiting for their hook, oldest first. Each is
 *   `{id, type}` plus `stepId` or `requestKey` when aimed, and
 *   `retryAfterSeconds` for a 429.
 * - `fired`: faults that fired, `{id, type, key}`, where `key` is the step
 *   id of a kill and the request key of a duplicate or a 429; `healed`
 *   once its recovery happened, and `writes`, how many Jira mutations of
 *   that request key completed while the drill watched it.
 *
 * Both lists are absent until a fault is armed, so a run without a drill
 * stores the same bytes as before. Only code behind the fault gate writes
 * here, so production and staging never read or write this state.
 *
 * Writes are read, change, write with `expectedUpdatedAt`, retried on a
 * conflict, inside the in-process `chaos:<runId>` lock. Two functions that
 * take the same armed fault at once cannot both win the write, so a fault
 * fires once. Other budget writers keep the lists (`applyRunBudget`).
 *
 * @module chaos/state
 */

import { takePendingEffectDeduped, noteEffectDeduped } from '../effects/metrics.js';
import { withLock } from '../run/locks.js';
import { applyRunBudget, readStoredEffectDeduped } from '../run/budget.js';
import { chaosValue, readChaosState } from './shape.js';

export {
  MAX_ARMED_FAULTS,
  MAX_FIRED_FAULTS,
  chaosValue,
  readArmedFault,
  readChaosState,
  readFiredFault,
} from './shape.js';

/** Tries of one compare-and-swap write before giving up. @constant {number} */
const WRITE_TRIES = 5;


/**
 * @param {unknown} value
 * @returns {value is string}
 */
function nonEmpty(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * True for an error the store throws when `expectedUpdatedAt` no longer
 * matches.
 *
 * @param {any} error
 * @returns {boolean}
 */
function isConflict(error) {
  return Boolean(error) && (error.name === 'ConflictError' || error.code === 'CONFLICT');
}

/**
 * Read the run, let `change` edit its drill state, and store it.
 *
 * `change` gets a fresh copy of the state on every try and returns
 * `{changed, value}`. With `changed` false nothing is written. A conflict
 * with another writer reads the run again and retries.
 *
 * @template T
 * @param {{getRun: Function, updateRun: Function}} store
 * @param {string} runId
 * @param {(state: ChaosState, run: any) => {changed: boolean, value: T}} change
 * @returns {Promise<{run: any, value: T}|null>} Null when the run is
 *   missing or every try conflicted.
 */
export async function updateChaosState(store, runId, change) {
  if (!nonEmpty(runId) || !store || typeof store.getRun !== 'function' || typeof store.updateRun !== 'function') {
    return null;
  }
  return withLock(`chaos:${runId}`, async () => {
    for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
      const run = await store.getRun(runId);
      if (!run) return null;
      const state = readChaosState(run.budget);
      const { changed, value } = change(state, run);
      if (!changed) return { run, value };
      // The dedupe tally rides on this write, as it did on the counter
      // write. A failed write puts it back.
      const pending = takePendingEffectDeduped(runId);
      try {
        // `now` is omitted on purpose: this write must not move `elapsedMs`.
        const budget = applyRunBudget(run.budget, { startedAt: run.createdAt });
        budget.chaos = chaosValue(state);
        const deduped = readStoredEffectDeduped(run.budget) + pending;
        if (deduped > 0) budget.effects = { deduped };
        const options = typeof run.updatedAt === 'number' ? { expectedUpdatedAt: run.updatedAt } : undefined;
        const updated = await store.updateRun(runId, { budget }, options);
        return { run: updated, value };
      } catch (error) {
        if (pending > 0) noteEffectDeduped(runId, pending);
        if (!isConflict(error)) throw error;
      }
    }
    return null;
  });
}
