/**
 * Retry-window math for the watchdog.
 *
 * These tests do not start a run. They lock three decisions:
 * every built-in worker type shares the 12 minute claim, a later retry
 * doubles that window up to 48 minutes, and jitter only shortens it.
 *
 * @module watchdog/tests/timeouts
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { RETRY_DEADLINE_MS } from '../constants.js';
import {
  DEFAULT_WORKER_RETRY_BASE_MS,
  MAX_WATCHDOG_RETRY_MS,
  WATCHDOG_JITTER_RATIO,
  WORKER_RETRY_BASE_MS,
  watchdogRetryDelayMs,
  workerRetryBaseMs,
} from '../timeouts.js';

test('every built-in worker type uses the 12 minute claim as its retry base', () => {
  for (const workerType of ['research', 'draft-spec', 'check-deps', 'summarize', 'approval']) {
    assert.equal(workerRetryBaseMs(workerType), RETRY_DEADLINE_MS, workerType);
    assert.equal(WORKER_RETRY_BASE_MS[workerType], RETRY_DEADLINE_MS, workerType);
  }
  assert.equal(workerRetryBaseMs('risk-review'), DEFAULT_WORKER_RETRY_BASE_MS);
  assert.equal(workerRetryBaseMs(''), DEFAULT_WORKER_RETRY_BASE_MS);
  assert.equal(workerRetryBaseMs(undefined), DEFAULT_WORKER_RETRY_BASE_MS);
  assert.equal(DEFAULT_WORKER_RETRY_BASE_MS, RETRY_DEADLINE_MS);
});

test('retry delays double and then stop at 48 minutes', () => {
  assert.equal(
    watchdogRetryDelayMs({ workerType: 'research', nextAttempt: 1, random: () => 0 }),
    RETRY_DEADLINE_MS,
  );
  assert.equal(
    watchdogRetryDelayMs({ workerType: 'draft-spec', nextAttempt: 2, random: () => 0 }),
    RETRY_DEADLINE_MS * 2,
  );
  assert.equal(
    watchdogRetryDelayMs({ workerType: 'check-deps', nextAttempt: 3, random: () => 0 }),
    MAX_WATCHDOG_RETRY_MS,
  );
  assert.equal(
    watchdogRetryDelayMs({ workerType: 'summarize', nextAttempt: 9, random: () => 0 }),
    MAX_WATCHDOG_RETRY_MS,
  );
  assert.equal(MAX_WATCHDOG_RETRY_MS, RETRY_DEADLINE_MS * 4);
});

test('jitter shortens the window and never lengthens it', () => {
  const full = watchdogRetryDelayMs({
    workerType: 'research',
    nextAttempt: 2,
    random: () => 0,
  });
  const shortest = watchdogRetryDelayMs({
    workerType: 'research',
    nextAttempt: 2,
    random: () => 1,
  });
  const middle = watchdogRetryDelayMs({
    workerType: 'research',
    nextAttempt: 2,
    random: () => 0.5,
  });
  assert.equal(full, RETRY_DEADLINE_MS * 2);
  assert.equal(shortest, Math.floor(full * (1 - WATCHDOG_JITTER_RATIO)));
  assert.ok(shortest < middle && middle < full);
  assert.ok(shortest >= Math.floor(full * 0.9));
  // A draw that is not a finite number leaves the full backoff in place.
  assert.equal(
    watchdogRetryDelayMs({ workerType: 'research', nextAttempt: 1, random: () => Number.NaN }),
    RETRY_DEADLINE_MS,
  );
});
