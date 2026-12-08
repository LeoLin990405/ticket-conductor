/**
 * Locks the KVS reads production makes outside the queue scenarios.
 *
 * `liveReads.mjs` measures each source on one finished demo run with the
 * simulation's billed-bytes counter. These caps are that measurement plus
 * about 15 percent. A new read in the panel, the watchdog, a Rovo status or
 * recall call, or the product trigger fails here before it reaches the
 * free tier. Print the table with `node tests/simulation/liveReads.mjs`.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { POLL_MAX_MS, POLL_MIN_MS } from '../../src/frontend/poll.js';
import { measureLiveReads, simulatePollLoads } from './liveReads.mjs';

/**
 * Measured on 2026-12-07 (one demo run on PAY-1, no older runs, empty
 * memory pools). Bytes are billed reads with the 1 KiB floor.
 *
 * @type {Record<string, number>}
 */
const LIVE_READ_CAPS = Object.freeze({
  'panel: getRunsForIssue': 2_000,
  'panel: getRun': 66_000,
  'panel: load (first load = Refresh = one poll)': 68_000,
  'panel: load, Epic with no run': 1_024,
  'rovo: get-run-status by runId': 34_000,
  'rovo: get-run-status by epicKey': 34_000,
  'rovo: recall-memory': 2_048,
  'watchdog: off-tick pass': 0,
  'watchdog: idle on-tick pass (gate only)': 1_024,
  'watchdog: active on-tick pass, nothing stuck': 6_144,
  'trigger: unrelated issue updated': 1_024,
});

test('live read sources stay within their measured cost', async () => {
  const rows = await measureLiveReads();
  const byOp = Object.fromEntries(rows.map((row) => [row.op, row]));
  for (const [op, cap] of Object.entries(LIVE_READ_CAPS)) {
    assert.ok(byOp[op], `no measurement for ${op}`);
    assert.ok(
      byOp[op].bytes <= cap,
      `${op} read ${byOp[op].bytes} bytes, cap ${cap}`,
    );
  }
  // The idle watchdog reads only the gate key, and only on the scan tick.
  assert.equal(byOp['watchdog: off-tick pass'].ops, 0);
  assert.equal(byOp['watchdog: idle on-tick pass (gate only)'].ops, 1);
});

test('a quiet running run polls six times and then the timer stops', () => {
  // This is the panel as it is today, not a target. The timer effect only
  // re-runs when a dependency changes; at the 30 second cap nothing does.
  const loads = simulatePollLoads({ untilMs: 60 * 60 * 1000 });
  assert.deepEqual(loads, [0, 2_000, 6_000, 14_000, 30_000, 60_000, 90_000]);
  assert.equal(POLL_MIN_MS, 2_000);
  assert.equal(POLL_MAX_MS, 30_000);
});

test('a finished run does not poll at all', () => {
  for (const status of ['done', 'blocked', 'failed', 'planning']) {
    assert.deepEqual(simulatePollLoads({ status, untilMs: 60 * 60 * 1000 }), [0]);
  }
});

test('a run that changes every 20 seconds polls about every 7 seconds', () => {
  const loads = simulatePollLoads({
    changesAtMs: Array.from({ length: 15 }, (_, index) => (index + 1) * 20_000),
    untilMs: 10 * 60 * 1000,
  });
  // 56 polls over the 5 minutes of changes plus the 90 second quiet tail.
  assert.equal(loads.length - 1, 56);
});
