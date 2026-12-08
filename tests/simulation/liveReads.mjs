/**
 * Live KVS read measurement.
 *
 * The scenario budgets in `budget.mjs` cover what a run does on the queues.
 * Production also reads KVS from places the scenarios do not repeat: the
 * issue panel (first load, Refresh, every poll), the watchdog trigger on an
 * idle and an active site, the Rovo status and recall actions, and the
 * product trigger on an unrelated issue. This module builds one finished
 * demo run in a simulation world and measures each of those operations with
 * the same billed-bytes counter the scenarios use (1 KiB floor per get or
 * query page).
 *
 * Each operation starts after the clock moves past the one-minute memory
 * list cache, so a measurement is the cost on a cold Forge invocation. A
 * warm container that hits the cache reads less; the numbers are an upper
 * bound for that reason.
 *
 * Run it on its own with `node tests/simulation/liveReads.mjs` to print the
 * table. `liveReads.test.mjs` uses the same functions to lock the numbers.
 *
 * @module tests/simulation/liveReads
 */

import { pathToFileURL } from 'node:url';

import { loadRun, loadRunsForIssue } from '../../src/resolvers/panelData.js';
import { childIssueUpdated } from '../../src/triggers/childIssueUpdated.js';
import { markActive, shouldScan, SCAN_EVERY_MS } from '../../src/watchdog/gate.js';
import { effectApplierHandler } from '../../src/effects/index.js';
import {
  eventReadPlan,
  FULL_EVENT_READ_EVERY,
  initialPollState,
  nextPollDelayMs,
  pinnedRunAfterPick,
  reducePollState,
  runToShow,
  withEventPage,
} from '../../src/frontend/poll.js';
import { isRunning } from '../../src/frontend/status.js';
import { stepWorkerHandler } from '../../src/worker/index.js';
import { DEMO_KEYS } from './fakes.mjs';
import { createWorld } from './world.mjs';

/** Minutes the clock moves before each measurement. @constant {number} */
const COLD_GAP_MS = 61 * 1000;

/**
 * Billed reads for one async operation.
 *
 * @param {{sdk: {usage: () => {reads: number, readOps: number}}}} world
 * @param {() => Promise<unknown>} fn
 */
export async function measure(world, fn) {
  const before = world.sdk.usage();
  const result = await fn();
  const after = world.sdk.usage();
  return {
    bytes: after.reads - before.reads,
    ops: after.readOps - before.readOps,
    result,
  };
}

/**
 * One planned, dispatched, and drained demo run on PAY-1, with `extraRuns`
 * older finished runs on the same Epic so the runs list is not trivially
 * short (the live PAY-1 had many runs after the 12-07 rehearsals).
 *
 * @param {{extraRuns?: number, memories?: number}} [options]
 */
export async function buildLiveWorld(options = {}) {
  const world = await createWorld();
  const extraRuns = options.extraRuns ?? 0;
  const memories = options.memories ?? 0;
  for (let index = 0; index < memories; index += 1) {
    const recorded = await world.invoke('record-decision', {
      epicKey: DEMO_KEYS.refundsEpic,
      type: 'decision',
      text: `Refunds over 500 EUR need a second approver before the payout is released (${index}).`,
    });
    if (recorded.ok !== true) {
      throw new Error(`record-decision failed: ${JSON.stringify(recorded)}`);
    }
  }
  /** @type {string} */
  let runId = '';
  /** Billed reads of the last plan-split, dispatch-run, and drain. */
  let runBytes = 0;
  for (let index = 0; index <= extraRuns; index += 1) {
    const before = world.sdk.usage().reads;
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: `Refunds that are idempotent on the payment id (${index})`,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
        { title: 'Check capture links', workerType: 'check-deps', input: { issueKey: 'PAY-1' }, dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'idempotent on the payment id', dependsOn: [0, 1] },
      ],
    });
    if (planned.ok !== true) {
      throw new Error(`plan-split failed: ${JSON.stringify(planned)}`);
    }
    const dispatched = await world.invoke('dispatch-run', { runId: planned.runId });
    if (dispatched.ok !== true) {
      throw new Error(`dispatch-run failed: ${JSON.stringify(dispatched)}`);
    }
    await world.drain();
    runBytes = world.sdk.usage().reads - before;
    world.clock.advance(COLD_GAP_MS);
    runId = planned.runId;
  }
  return { world, runId, runBytes };
}

/**
 * The two resolver calls one panel load makes (`getRunsForIssue`, then
 * `getRun` for the run on screen). First load, Refresh, and every poll all
 * make this same pair.
 *
 * @param {string} issueKey
 */
export async function panelLoad(issueKey) {
  const listed = await loadRunsForIssue(issueKey);
  const wanted = listed.runs[0];
  return wanted ? loadRun(wanted.runId) : null;
}

/**
 * Measure every live read source on one world.
 *
 * @param {{extraRuns?: number, memories?: number}} [options]
 * @returns {Promise<Array<{op: string, bytes: number, ops: number}>>}
 */
export async function measureLiveReads(options = {}) {
  const { world, runId, runBytes } = await buildLiveWorld(options);
  /** @type {Array<{op: string, bytes: number, ops: number}>} */
  const rows = [{ op: 'run: plan-split + dispatch + drain (queues)', bytes: runBytes, ops: 0 }];
  /**
   * @param {string} op
   * @param {() => Promise<unknown>} fn
   */
  async function row(op, fn) {
    world.clock.advance(COLD_GAP_MS);
    const { bytes, ops } = await measure(world, fn);
    rows.push({ op, bytes, ops });
  }
  try {
    const runsOnly = async () => loadRunsForIssue(DEMO_KEYS.refundsEpic);
    await row('panel: getRunsForIssue', runsOnly);
    await row('panel: getRun', async () => loadRun(runId));
    await row('panel: load (first load = Refresh = one poll)', () => panelLoad(DEMO_KEYS.refundsEpic));
    await row('panel: load, Epic with no run', () => panelLoad(DEMO_KEYS.reconcileEpic));
    await row('rovo: get-run-status by runId', () => world.invoke('get-run-status', { runId }));
    await row('rovo: get-run-status by epicKey', () => world.invoke('get-run-status', { epicKey: DEMO_KEYS.refundsEpic }));
    await row('rovo: recall-memory', () => world.invoke('recall-memory', { projectKey: DEMO_KEYS.projectKey, query: 'refunds' }));

    // Watchdog. Two of the three 5-minute ticks in each 15-minute slot are
    // off-tick and return before any read.
    const slotStart = world.clock.now - (world.clock.now % SCAN_EVERY_MS);
    rows.push({
      op: 'watchdog: off-tick pass',
      ...(await measure(world, () => shouldScan({ now: slotStart + 5 * 60 * 1000 + 1, kvs: world.sdk.kvs }))),
    });
    // Idle: the gate window from the runs above has expired.
    world.clock.advance(3 * 60 * 60 * 1000);
    const idleTick = Math.ceil(world.clock.now / SCAN_EVERY_MS) * SCAN_EVERY_MS;
    world.clock.advance(idleTick - world.clock.now);
    rows.push({
      op: 'watchdog: idle on-tick pass (gate only)',
      ...(await measure(world, () => shouldScan({ now: world.clock.now, kvs: world.sdk.kvs }))),
    });
    // Active: the gate is open, nothing is stuck.
    await markActive({ now: world.clock.now, kvs: world.sdk.kvs });
    rows.push({
      op: 'watchdog: active on-tick pass, nothing stuck',
      ...(await measure(world, async () => {
        const gate = await shouldScan({ now: world.clock.now, kvs: world.sdk.kvs });
        return gate.scan ? world.watchdog.run() : gate;
      })),
    });
    await row('trigger: unrelated issue updated', () => childIssueUpdated(
      { issue: { key: 'PAY-3' }, eventType: 'avi:jira:updated:issue' },
      { leadDependencies: world.runtime },
    ));
    return rows.map(({ op, bytes, ops }) => ({ op, bytes, ops }));
  } finally {
    await world.close();
  }
}

/**
 * JSON copy, the way a value crosses `invoke` between resolver and panel.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
function overTheWire(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Watch run B with the panel open while it moves, the way
 * `src/frontend/index.jsx` loads. A finished run A sits on the same Epic.
 * After every queue message the panel makes one load. Most are timed
 * polls; a few are the other kinds of load, scripted by `script`:
 *
 * - `pick-a` / `pick-b`: a run picked under "Runs on this Epic";
 * - `refresh`: the Refresh button, following the newest run;
 * - `fork`: fork run A at step 0 and load the fork (it becomes newest, and
 *   the panel follows it until `pick-b`).
 *
 * Each load runs `loadRunsForIssue`, `runToShow`, and `eventReadPlan`
 * exactly as the panel does, then `loadRun` and `withEventPage`. Right
 * after it, a second panel makes a full `loadRun` of the same run. The two
 * must match field for field. `gapAt` drops that seq from the held events
 * once, as a late index would, to show the next poll reads from the gap.
 *
 * @param {{gapAt?: number, script?: Record<number, string>, pollsPerMessage?: number, extraRuns?: number}} [options]
 *   `extraRuns` adds older finished runs on PAY-1 before run A.
 */
export async function measurePollSession(options = {}) {
  const { world, runId: runA } = await buildLiveWorld({ extraRuns: options.extraRuns ?? 0 });
  const script = options.script ?? {};
  const pollsPerMessage = options.pollsPerMessage ?? 2;
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: 'Refunds that are idempotent on the payment id (watched)',
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
        { title: 'Check capture links', workerType: 'check-deps', input: { issueKey: 'PAY-1' }, dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'idempotent on the payment id', dependsOn: [0, 1] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    const runB = planned.runId;

    /** Panel state, as the refs in index.jsx hold it. */
    let held = null;
    let pollsSinceFull = 0;
    let preferRunId = '';
    let pinnedRunId = '';
    const totals = {
      polls: 0,
      pollOps: 0,
      pollBytes: 0,
      fullOps: 0,
      fullBytes: 0,
      fullReads: 0,
      safetyNetReads: 0,
      gapUsed: false,
    };
    /** @type {string[]} */
    const mismatches = [];
    /** @type {string[]} */
    const shownRuns = [];

    /**
     * One panel load. `preferred` is what index.jsx passes to `load`.
     *
     * @param {string} preferred
     * @param {boolean} scheduled
     * @param {string} label
     */
    async function panelLoadOnce(preferred, scheduled, label) {
      const listed = await loadRunsForIssue(DEMO_KEYS.refundsEpic);
      const wanted = runToShow(listed.runs, preferred);
      const plan = eventReadPlan({ scheduled, held, runId: wanted.runId, pollsSinceFull });
      const page = await measure(world, () => loadRun(
        wanted.runId,
        plan.afterSeq >= 0 ? { afterSeq: plan.afterSeq } : {},
      ));
      const full = await measure(world, () => loadRun(wanted.runId));
      if (scheduled) {
        totals.polls += 1;
        totals.pollOps += page.ops;
        totals.pollBytes += page.bytes;
        totals.fullOps += full.ops;
        totals.fullBytes += full.bytes;
        if (plan.afterSeq < 0) {
          totals.fullReads += 1;
          if (held?.run?.runId === wanted.runId && pollsSinceFull + 1 >= FULL_EVENT_READ_EVERY) {
            totals.safetyNetReads += 1;
          }
        }
      }
      held = withEventPage(held, overTheWire(page.result));
      pollsSinceFull = plan.pollsSinceFull;
      preferRunId = held?.run?.runId || wanted.runId;
      const shownName = preferRunId === runA ? 'A' : preferRunId === runB ? 'B' : 'fork';
      shownRuns.push(`${label}:${shownName}:${plan.afterSeq < 0 ? 'full' : `after${plan.afterSeq}`}:${held?.run?.status}`);
      const expected = overTheWire(full.result);
      for (const key of new Set([...Object.keys(expected), ...Object.keys(held)])) {
        if (JSON.stringify(held[key]) !== JSON.stringify(expected[key])) {
          mismatches.push(`${label}: ${key}`);
        }
      }
    }

    // First load follows the newest run (B).
    await panelLoadOnce('', false, 'first');
    for (let step = 1; step < 200; step += 1) {
      if (world.bus.ready('effect-queue') > 0) {
        await effectApplierHandler(world.bus.shift('effect-queue'));
      } else if (world.bus.ready('step-queue') > 0) {
        await stepWorkerHandler(world.bus.shift('step-queue'), world.runtime);
      } else {
        break;
      }
      world.clock.advance(2_000);
      if (Number.isInteger(options.gapAt) && !totals.gapUsed
        && held?.events?.some((event) => event.seq === options.gapAt)) {
        held = { ...held, events: held.events.filter((event) => event.seq !== options.gapAt) };
        totals.gapUsed = true;
      }
      const action = script[step];
      if (action === 'pick-a' || action === 'pick-b') {
        const picked = action === 'pick-a' ? runA : runB;
        const listed = await loadRunsForIssue(DEMO_KEYS.refundsEpic);
        pinnedRunId = pinnedRunAfterPick(picked, listed.runs);
        await panelLoadOnce(picked, false, action);
      } else if (action === 'refresh') {
        await panelLoadOnce(pinnedRunId, false, action);
      } else if (action === 'fork') {
        const forked = await world.invoke('fork-run', { runId: runA, stepIdx: 0 });
        if (forked?.runId) {
          pinnedRunId = '';
          await panelLoadOnce(forked.runId, false, action);
        }
      } else {
        // Timed polls pass the run on screen (preferRunId). The panel makes
        // several between two changes (2, 4, 8 s...), so the second one
        // usually finds nothing new. A finished run is not polled at all:
        // `nextPollDelayMs` returns null for it.
        for (let again = 0; again < pollsPerMessage; again += 1) {
          if (!isRunning(held?.run?.status)) break;
          await panelLoadOnce(preferRunId, true, `poll ${step}.${again}`);
        }
      }
    }
    return { ...totals, events: held?.events?.length ?? 0, mismatches, shownRuns };
  } finally {
    await world.close();
  }
}

/**
 * Replay the panel's poll timer (`src/frontend/index.jsx`) without React.
 *
 * The panel re-runs its timer effect only when one of five values changes:
 * status, error count, `changed`, the wait just used, and the fingerprint.
 * This function folds each load into the poll state with the real
 * `reducePollState` and asks the real `nextPollDelayMs` for the next wait,
 * and it stops when React would not re-run the effect (all five values the
 * same as after the previous load). `changesAtMs` are the times, from the
 * first load, at which the run's visible snapshot changes.
 *
 * @param {{changesAtMs?: number[], untilMs: number, status?: string}} input
 * @returns {number[]} Times of every load, the first load at 0 included.
 */
export function simulatePollLoads(input) {
  const changes = [...(input.changesAtMs ?? [])].sort((left, right) => left - right);
  const status = input.status ?? 'running';
  const fingerprintAt = (timeMs) => `v${changes.filter((at) => at <= timeMs).length}`;
  /** @type {number[]} */
  const loads = [0];
  let state = reducePollState(initialPollState(), { type: 'snapshot', status, fingerprint: fingerprintAt(0) });
  let deps = depsOf(state);
  let now = 0;
  for (let guard = 0; guard < 100_000; guard += 1) {
    const delay = nextPollDelayMs({
      status: state.status,
      consecutiveErrors: state.errors,
      changed: state.changed,
      previousDelayMs: state.delayMs,
    });
    if (delay == null) break;
    now += delay;
    if (now > input.untilMs) break;
    loads.push(now);
    state = reducePollState(state, {
      type: 'snapshot',
      status,
      fingerprint: fingerprintAt(now),
      scheduledDelayMs: delay,
    });
    const nextDeps = depsOf(state);
    // React compares each dependency with Object.is. Same five values:
    // the effect does not run again, so no new timer is set.
    if (nextDeps === deps) break;
    deps = nextDeps;
  }
  return loads;
}

/**
 * @param {ReturnType<typeof initialPollState>} state
 */
function depsOf(state) {
  return JSON.stringify([state.status, state.errors, state.changed, state.delayMs, state.fingerprint]);
}

/**
 * @param {Array<{op: string, bytes: number, ops: number}>} rows
 */
export function formatLiveReads(rows) {
  const width = Math.max(...rows.map((item) => item.op.length));
  const lines = rows.map((item) =>
    `${item.op.padEnd(width)}  ${String(item.ops).padStart(3)} ops  ${String(item.bytes).padStart(8)} B`);
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const extraRuns = Number(process.env.LIVE_READS_EXTRA_RUNS ?? 0);
  const memories = Number(process.env.LIVE_READS_MEMORIES ?? 0);
  const rows = await measureLiveReads({ extraRuns, memories });
  console.log(`older runs on PAY-1: ${extraRuns}, decisions in PAY: ${memories}`);
  console.log(formatLiveReads(rows));
  const quiet = simulatePollLoads({ untilMs: 60 * 60 * 1000 });
  console.log(`polls in a quiet hour on a running run: ${quiet.length - 1} (last at ${quiet.at(-1) / 1000}s)`);
  const busy = simulatePollLoads({
    changesAtMs: Array.from({ length: 15 }, (_, index) => (index + 1) * 20_000),
    untilMs: 10 * 60 * 1000,
  });
  console.log(`polls with a change every 20s for 5 minutes: ${busy.length - 1} (last at ${busy.at(-1) / 1000}s)`);
  const session = await measurePollSession({ extraRuns });
  const per = (value) => Math.round(value / session.polls);
  console.log(`watched run: ${session.polls} polls, getRun per poll before ${per(session.fullOps * 10) / 10} ops ${per(session.fullBytes)} B, after ${per(session.pollOps * 10) / 10} ops ${per(session.pollBytes)} B (${Math.round(100 * (1 - session.pollBytes / session.fullBytes))}% less), full reads ${session.fullReads} (safety net ${session.safetyNetReads}), mismatches ${session.mismatches.length}`);
}
