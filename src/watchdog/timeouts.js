/**
 * Watchdog retry windows (WP4).
 *
 * The step worker still claims every step with one 12 minute deadline
 * (`deadlineFor` in `src/run/stateMachine.js`). Chaos recovery, the critical
 * path, and the run budget all assume that claim. This module does not
 * change it.
 *
 * What changes is the deadline the watchdog writes when it re-queues a step
 * that already missed a window:
 *
 * 1. Look up a base by `workerType`. Every built-in type uses the same 12
 *    minute claim. An unknown skill name uses that default too. Shorter
 *    bases would be an unmeasured SLO, and they would let the watchdog
 *    retry a step before the worker's own claim had expired.
 * 2. Double the base for each later retry. The attempt stored on the retry
 *    is 1, then 2, then 3. The delays are 12, 24, and 48 minutes.
 * 3. Cap the delay at 48 minutes, which is the last retry this budget can
 *    schedule (`MAX_STEP_ATTEMPTS` is 3).
 * 4. Optionally shorten that delay by up to 10 percent. The delay is never
 *    longer than the backoff, so a caller that waits the full window still
 *    sees the step as stuck. A draw of 0 leaves the delay exact. The
 *    simulator and the unit tests draw 0 so `deadlineAt` does not move and
 *    the KVS byte totals stay put. The production trigger passes
 *    `Math.random`.
 *
 * Effect retries are a different clock. They stay at 5, 10, 20, and 40
 * seconds in `src/effects/applier.js`. Those seconds are locked by the
 * effect-throughput scenario, and a 429 with `Retry-After` replaces them.
 *
 * @module watchdog/timeouts
 */

import { RETRY_DEADLINE_MS } from './constants.js';

/**
 * First retry window for each built-in worker type.
 *
 * The numbers match on purpose. The map is the worker-type hook: a later
 * change edits one entry and its test, and does not hunt for a hardcoded
 * `now + 12 minutes` in the retry path. `approval` is listed so a gate that
 * somehow reached this function would still get the claim window. The
 * watchdog skips gates before it asks for a delay.
 *
 * @constant {Readonly<Record<string, number>>}
 */
export const WORKER_RETRY_BASE_MS = Object.freeze({
  research: RETRY_DEADLINE_MS,
  'draft-spec': RETRY_DEADLINE_MS,
  'check-deps': RETRY_DEADLINE_MS,
  summarize: RETRY_DEADLINE_MS,
  approval: RETRY_DEADLINE_MS,
});

/**
 * Base used when the step names a skill or any other type that is not in
 * {@link WORKER_RETRY_BASE_MS}. Same 12 minute claim, so a new skill file
 * does not get a shorter leash by accident.
 *
 * @constant {number}
 */
export const DEFAULT_WORKER_RETRY_BASE_MS = RETRY_DEADLINE_MS;

/**
 * Longest delay a retry may write. Three doublings of the 12 minute base
 * land on this cap at the last scheduled attempt.
 *
 * @constant {number}
 */
export const MAX_WATCHDOG_RETRY_MS = RETRY_DEADLINE_MS * 4;

/**
 * Fraction of the backoff that jitter may remove. `0.1` means the stored
 * deadline is between 90 percent and 100 percent of the backoff.
 *
 * @constant {number}
 */
export const WATCHDOG_JITTER_RATIO = 0.1;

/** Shortest delay written onto a step. A zero window would retry immediately. */
const MIN_WATCHDOG_RETRY_MS = 1000;

/**
 * Base retry window for one worker type, before backoff and jitter.
 *
 * @param {unknown} workerType
 * @returns {number} Milliseconds.
 */
export function workerRetryBaseMs(workerType) {
  if (typeof workerType === 'string' && Object.hasOwn(WORKER_RETRY_BASE_MS, workerType)) {
    return WORKER_RETRY_BASE_MS[workerType];
  }
  return DEFAULT_WORKER_RETRY_BASE_MS;
}

/**
 * Clamp a jitter draw into the closed unit interval.
 *
 * `Math.random` returns `[0, 1)`. Tests may pass `0` (no jitter) or `1`
 * (the full 10 percent shorter). Anything that is not a finite number is
 * treated as no jitter, so a bad clock cannot collapse the deadline.
 *
 * @param {unknown} draw
 * @returns {number}
 */
function unitDraw(draw) {
  if (typeof draw !== 'number' || !Number.isFinite(draw)) {
    return 0;
  }
  if (draw <= 0) {
    return 0;
  }
  if (draw >= 1) {
    return 1;
  }
  return draw;
}

/**
 * How long the watchdog waits before it will retry this step again.
 *
 * `nextAttempt` is the attempt being scheduled (the stored attempt plus
 * one), not the attempt that just missed. Attempt 1 waits one base window.
 * Attempt 2 waits two. Attempt 3 waits four, which meets the cap.
 *
 * @param {{workerType?: unknown, nextAttempt: number, random?: () => number}} input
 * @returns {number} Delay in milliseconds, at least 1 second and at most
 *   {@link MAX_WATCHDOG_RETRY_MS}.
 */
export function watchdogRetryDelayMs(input) {
  const nextAttempt = Math.max(1, Math.floor(Number(input?.nextAttempt) || 1));
  const base = workerRetryBaseMs(input?.workerType);
  const exponential = Math.min(
    MAX_WATCHDOG_RETRY_MS,
    base * 2 ** (nextAttempt - 1),
  );
  const draw = unitDraw(typeof input?.random === 'function' ? input.random() : 0);
  const shortened = Math.floor(exponential * (1 - WATCHDOG_JITTER_RATIO * draw));
  return Math.max(MIN_WATCHDOG_RETRY_MS, Math.min(MAX_WATCHDOG_RETRY_MS, shortened));
}
