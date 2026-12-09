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
import { deadlineFor } from '../run/stateMachine.js';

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
 * The `afterSeq` a poll passed, or undefined for a full load. Anything that
 * is not a non-negative integer is a full load, so an old panel bundle or a
 * bad payload gets the same answer as before.
 *
 * @param {unknown} value
 * @returns {number|undefined}
 */
export function readAfterSeq(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 0
    ? /** @type {number} */ (value)
    : undefined;
}

/**
 * @param {string} runId
 * @param {{afterSeq?: unknown}} [options] `afterSeq` is the highest seq the
 *   panel already holds with no gap before it (`contiguousEventSeq` in
 *   `src/frontend/poll.js`). With it, `events` holds only the newer events,
 *   `eventsAfterSeq` echoes the number, and `timeline` is left for the panel
 *   to rebuild from the merged list. Steps, effects, memory, and the run are
 *   always read in full: they can change in place, events cannot.
 */
export async function loadRun(runId, options = {}) {
  const afterSeq = readAfterSeq(options?.afterSeq);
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
    ? store.listEventsByRun(runId, afterSeq === undefined ? undefined : { afterSeq })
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
  // A poll page is only the new events. Its timeline would start at the
  // wrong event, so the panel rebuilds it from the merged list instead.
  const eventFields = afterSeq === undefined
    ? { events, timeline: buildTimeline(events) }
    : { events, eventsAfterSeq: afterSeq };
  return {
    run: shownRun,
    steps,
    effects,
    ...memoryView,
    ...eventFields,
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

/**
 * The panel's Retry step: put a failed or blocked step back on the queue
 * and reopen its run.
 *
 * `blocked` is terminal for the state machine, so a late report cannot
 * reopen a finished run (`recomputeRunStatusUnlocked`). Before, Retry step
 * re-queued the step and left the run `blocked`: live on development 5.69.0
 * (run a991ae7d, TMG-1, 2026-12-09) the retried research step finished,
 * but the run stayed Blocked with "The run stopped before a step reported
 * why", no summary step and no report. A person pressing Retry is the
 * decision to go on, so the run goes back to `running`, only if it is still
 * `blocked` (a compare on the status, like the lead's resume). If another
 * step is still failed, the next step report blocks the run again.
 *
 * @param {unknown} stepId
 * @param {{pushStep: (body: {runId: string, stepId: string, attempt: number}) => Promise<void>, now?: number}} deps
 * @returns {Promise<{ok: true, step: any, reopened: boolean}|{ok: false, error: string}>}
 */
export async function retryStoppedStep(stepId, deps) {
  if (typeof stepId !== 'string' || stepId.length === 0) {
    return { ok: false, error: PANEL_ERRORS.noStep };
  }
  const step = await store.getStep(stepId);
  if (!step) {
    return { ok: false, error: PANEL_ERRORS.stepGone };
  }
  if (step.status !== 'failed' && step.status !== 'blocked') {
    return { ok: false, error: PANEL_ERRORS.notStopped };
  }
  const attempt = step.attempt + 1;
  const updated = await store.updateStep(stepId, {
    status: 'queued',
    attempt,
    deadlineAt: deadlineFor(deps.now ?? Date.now()),
    error: undefined,
  });
  // Before the push, so the worker's report finds a running run. If the
  // push then fails, the step is queued under a running run, and the
  // watchdog re-queues a step that sat queued past its deadline.
  const reopened = await store.updateRun(step.runId, { status: 'running' }, { expectedStatus: 'blocked' });
  await deps.pushStep({ runId: step.runId, stepId: step.stepId, attempt });
  return { ok: true, step: updated, reopened: Boolean(reopened) };
}
