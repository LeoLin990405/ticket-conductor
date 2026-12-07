/**
 * Store reads for the Run panel. Split from the Forge resolver so tests do
 * not have to construct `@forge/resolver`.
 *
 * @module resolvers/panelData
 */

import { buildTimeline } from '../recorder/timeline.js';
import { toOtlpJson } from '../recorder/otel.js';
import * as store from '../store/index.js';
import { describeRunMemory } from '../memory/lessons.js';
import { panelModel, planCardFromSteps, previewBlastRadius } from '../blast/preview.js';
import { combineEffectMetrics } from '../effects/metrics.js';
import { readChaosCounters, readRunBudget } from '../run/budget.js';
import { budgetAsOf, resolveScheduleNow, scheduleFor } from '../run/criticalPath.js';

const { getRun, listRunsByEpic, listSteps } = store;

/**
 * Effects for one run. Prefer the by-run index when the store exports it.
 * Older builds can scan the status indexes, which is the same data.
 *
 * @param {string} runId
 */
async function effectsForRun(runId) {
  if (typeof store.listEffectsByRun === 'function') {
    return store.listEffectsByRun(runId, { limit: 50 });
  }
  const statuses = ['pending', 'applied', 'retrying', 'failed'];
  const pages = await Promise.all(
    statuses.map((status) => store.listEffectsByStatus(status)),
  );
  return pages.flat().filter((effect) => effect.runId === runId);
}

/**
 * Issue key from the UI Kit context, with a payload override for tests.
 *
 * @param {{payload?: Record<string, unknown>, context?: any}} request
 * @returns {string}
 */
export function issueKeyFrom(request) {
  const payloadKey = request?.payload?.issueKey;
  if (typeof payloadKey === 'string' && payloadKey.length > 0) {
    return payloadKey;
  }
  const extensionKey = request?.context?.extension?.issue?.key;
  if (typeof extensionKey === 'string' && extensionKey.length > 0) {
    return extensionKey;
  }
  return '';
}

/**
 * Runs `getRunsForIssue` reads for one Epic, newest first, in one KVS
 * query. The panel lists all of them (`RUN_CHOICES_MAX` in
 * `src/frontend/poll.js`).
 */
export const RUNS_LISTED = 20;

/**
 * @param {string} issueKey
 * @param {typeof listRunsByEpic} [listRuns]
 */
export async function loadRunsForIssue(issueKey, listRuns = listRunsByEpic) {
  if (!issueKey) {
    return { issueKey: '', runs: [] };
  }
  const runs = await listRuns(issueKey, { limit: RUNS_LISTED });
  return {
    issueKey,
    runs: runs.map((run) => ({
      runId: run.runId,
      goal: run.goal,
      status: run.status,
      createdAt: run.createdAt,
      projectKey: run.projectKey,
    })),
  };
}

/**
 * @param {string} runId
 */
export async function loadRun(runId) {
  const run = await getRun(runId);
  if (!run) {
    return {
      run: null,
      steps: [],
      effects: [],
      memories: [],
      lessons: [],
      appliedMemories: [],
      usedMemory: [],
      usedLessons: [],
      planCard: '',
      events: [],
      timeline: [],
      schedule: null,
      chaos: null,
      effectMetrics: { applied: 0, deduped: 0, retried: 0 },
    };
  }
  const eventsPromise = typeof store.listEventsByRun === 'function'
    ? store.listEventsByRun(runId)
    : Promise.resolve([]);
  const [steps, effects, memoryView, events] = await Promise.all([
    listSteps(runId),
    effectsForRun(runId),
    describeRunMemory(store, run),
    eventsPromise,
  ]);
  // The card is recomputed from the steps, the plan citation, and the
  // effects this load already returned. There is no extra store query.
  // `alreadyApplied` is a tick for the panel. It does not change the score.
  const planCard = memoryView.planCard || planCardFromSteps(steps);
  const appliedRequestKeys = effects
    .filter((effect) => effect.status === 'applied')
    .map((effect) => effect.requestKey);
  // After dispatch the summary counts what is made and what is left from
  // these same effect rows. The gate note reads the same stored steps.
  const blast = panelModel(previewBlastRadius({
    run,
    steps,
    planCard,
    appliedRequestKeys,
  }), { runStatus: run.status, effects, steps });
  // Same steps this load already fetched. The panel badge only formats
  // these numbers. It does not query KVS again, and nothing is written
  // back onto the run.
  const clock = resolveScheduleNow(undefined, run);
  const budget = budgetAsOf(readRunBudget(run.budget, run.createdAt), clock, run.status);
  const schedule = scheduleFor(steps, budget, clock);
  // The badge reads `run.budget.elapsedMs`. Give it the same clock as the
  // schedule. Only the returned object changes; the stored row does not.
  const shownRun = run.budget && typeof run.budget === 'object'
    && budget.elapsedMs !== run.budget.elapsedMs
    ? { ...run, budget: { ...run.budget, elapsedMs: budget.elapsedMs } }
    : run;
  // Same run row this load already fetched. Zeros when no fault has fired,
  // so the panel can render the line without a second read. The copy is
  // one sentence; the 2026-11-28 pass is the one that polishes it.
  const chaos = readChaosCounters(run.budget);
  // Same effect rows and the same run row this load already fetched.
  // Counting them does not query KVS again and does not write.
  const effectMetrics = combineEffectMetrics(effects, run.budget, runId);
  return {
    run: shownRun,
    steps,
    effects,
    ...memoryView,
    events,
    timeline: buildTimeline(events),
    blast,
    schedule,
    chaos,
    effectMetrics,
  };
}

/**
 * OTLP/JSON for one run. Read-only. The panel shows it in a code block.
 *
 * @param {string} runId
 */
export async function exportRunTrace(runId) {
  const detail = await loadRun(runId);
  if (!detail.run) {
    return { ok: false, error: PANEL_ERRORS.runGone };
  }
  return { ok: true, otlp: toOtlpJson(detail.run, detail.events || []) };
}

/**
 * Sentences the panel shows when a write from the panel is refused. The
 * panel prints `error` from `{ok: false, error}` in its warning banner, so
 * these are written for a person who knows Jira, not this codebase. The
 * response keys stay `ok` and `error`.
 */
export const PANEL_ERRORS = Object.freeze({
  noStep: 'No step was picked to retry. Press Refresh and try again.',
  stepGone: 'That step is no longer in this run. Press Refresh.',
  notStopped: 'This step is not stopped any more, so there is nothing to retry. Press Refresh to see where it is.',
  noRun: 'No run was picked. Press Refresh and try again.',
  runGone: 'This run is no longer stored. Press Refresh.',
  badStep: 'Type a step number from the plan.',
  notAStep: 'That step number is not in this run, or it is the final summary step, which cannot be forked.',
  noLessonOp: 'The lesson change was empty. Press Refresh and try again.',
});

/**
 * Plain sentence for an error thrown by `replayRun` or `forkRun`.
 *
 * `forkRun` throws `StoreValidationError` with messages such as
 * `fork stepIdx 9 is not a step on run <runId>`, and `NotFoundError`
 * (`code` `NOT_FOUND`) for a missing run. Those carry a storage id and a
 * field name, so they are mapped to `PANEL_ERRORS`. Any other message is
 * returned as it is: hiding an unknown failure would make it harder to
 * report.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function panelErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  const code = error && typeof error === 'object' ? /** @type {{code?: unknown}} */ (error).code : undefined;
  if (code === 'NOT_FOUND' || /^run \S+ not found$/.test(message)) return PANEL_ERRORS.runGone;
  if (/stepIdx must be a non-negative integer/.test(message)) return PANEL_ERRORS.badStep;
  if (/stepIdx \S+ is not a step on run/.test(message)) return PANEL_ERRORS.notAStep;
  if (/runId is required/.test(message)) return PANEL_ERRORS.noRun;
  return message;
}
