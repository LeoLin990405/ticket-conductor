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

import { FULL_EVENT_READ_EVERY, POLL_MAX_MS, POLL_MIN_MS } from '../../src/frontend/poll.js';
import { measureLiveReads, measurePollSession, simulatePollLoads } from './liveReads.mjs';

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
  // 2,048 measured on main 88454c4. fix/decision-survival adds one read of
  // the project's recorded decisions (`PAY#decisions`, 1 KiB floor when
  // empty), so recall reads 3,072 once both are merged.
  'rovo: recall-memory': 3_072,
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

test('a quiet running run backs off to 30 seconds and keeps polling', () => {
  // Before pollTimerKey counted loads, the timer stopped after the sixth
  // poll (at 90 s here; seen live on 2026-12-08, run 512d12c7, where the
  // gate approval did not show up until Refresh).
  const loads = simulatePollLoads({ untilMs: 60 * 60 * 1000 });
  assert.deepEqual(loads.slice(0, 8), [0, 2_000, 6_000, 14_000, 30_000, 60_000, 90_000, 120_000]);
  // 4 polls to reach the cap, then one every 30 s up to the hour.
  assert.equal(loads.length - 1, 123);
  assert.equal(loads.at(-1), 60 * 60 * 1000);
  for (let index = 5; index < loads.length; index += 1) {
    assert.equal(loads[index] - loads[index - 1], 30_000);
  }
  assert.equal(POLL_MIN_MS, 2_000);
  assert.equal(POLL_MAX_MS, 30_000);
});

test('a finished run does not poll at all', () => {
  for (const status of ['done', 'blocked', 'failed']) {
    assert.deepEqual(simulatePollLoads({ status, untilMs: 60 * 60 * 1000 }), [0]);
  }
});

test('a saved plan polls four times in 30 seconds after a load, then stops', () => {
  // Before, a planning run never polled, and a Refresh pressed just before
  // the run started left the panel on the saved plan (run 841b2397).
  assert.deepEqual(
    simulatePollLoads({ status: 'planning', untilMs: 60 * 60 * 1000 }),
    [0, 2_000, 6_000, 14_000, 30_000],
  );
});

test('a run that changes every 20 seconds polls about every 7 seconds', () => {
  const loads = simulatePollLoads({
    changesAtMs: Array.from({ length: 15 }, (_, index) => (index + 1) * 20_000),
    untilMs: 10 * 60 * 1000,
  });
  // 56 polls over the 5 minutes of changes and the first 90 quiet seconds,
  // then one every 30 s to the 10 minute mark.
  assert.equal(loads.length - 1, 62);
});

test('a poll that reads only new events shows the same panel and reads less', async () => {
  const session = await measurePollSession();
  assert.deepEqual(session.mismatches, []);
  assert.ok(session.polls >= FULL_EVENT_READ_EVERY, `only ${session.polls} polls`);
  // The tenth poll of the same run reads every event again.
  assert.equal(session.safetyNetReads, 1);
  // Measured 2026-12-08: getRun per poll 25673 B before, 17048 B after
  // (34% less), 4 reads each (the memory list is warm 2 s apart).
  assert.ok(
    session.pollBytes <= session.fullBytes * 0.75,
    `afterSeq polls read ${session.pollBytes} of ${session.fullBytes} bytes`,
  );
  assert.equal(session.pollOps, session.fullOps, 'same number of reads, fewer bytes');
});

test('a late event, a run switch, Refresh, and a fork all end equal to a full read', async () => {
  // Seq 3 is dropped from the held list once, as if the index had not
  // returned it yet: the next poll must ask again from 3. In between, the
  // person picks the finished run A, picks B again, presses Refresh, forks
  // A (the panel follows the fork), and picks B again.
  const session = await measurePollSession({
    gapAt: 3,
    script: { 4: 'pick-a', 5: 'pick-b', 7: 'refresh', 9: 'fork', 10: 'pick-b' },
  });
  assert.equal(session.gapUsed, true);
  assert.deepEqual(session.mismatches, []);
  const reads = session.shownRuns;
  assert.ok(reads.some((entry) => /^poll 1\.0:B:after2:/.test(entry)), reads.join(' | '));
  for (const prefix of ['first:B:full', 'pick-a:A:full', 'pick-b:B:full', 'refresh:B:full', 'fork:fork:full']) {
    assert.ok(reads.some((entry) => entry.startsWith(prefix)), `${prefix} missing in ${reads.join(' | ')}`);
  }
  assert.ok(session.pollBytes < session.fullBytes);
});
