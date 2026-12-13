/**
 * Rovo action handlers for Ticket Conductor (WP5).
 *
 * Each handler validates input, writes storage or enqueues work, and returns.
 * None of them call the Jira mutation APIs. Child issues, comments, and
 * transitions are effects created later by `startRun` and the workers.
 *
 * Action inputs cannot be arrays, so the plan arrives as `stepsJson`. Unit
 * tests may also pass a `steps` array, which is the same structure after
 * parsing. `record-decision` receives `type` and WP6 stores `memType`.
 *
 * Success objects include `ok: true`. The fields another agent should read
 * are projected in `contract.js`. `actionHandler` turns a throw into
 * `{ ok: false, error, code }` at the Forge boundary (`src/index.js`).
 *
 * @module actions
 */

import { recordEvent } from '../recorder/log.js';
import { forkRun as forkRunImpl } from '../recorder/fork.js';
import { replayRun as replayRunImpl } from '../recorder/replay.js';
import { listWorkerTypes } from '../worker/index.js';
import { normalizePlanGraph } from '../run/graph.js';
import { startRun } from '../run/stateMachine.js';
import { listSkillNames } from '../skills/library.js';
import { prepareStepDraft } from '../skills/brief.js';
import { listSkillIndex } from '../skills/index.js';
import { combineEffectMetrics } from '../effects/metrics.js';
import {
  StoreValidationError,
  createRun,
  createSteps,
  getRun,
  getStore,
  listEffectsByRun,
  listRunsByEpic,
  listSteps,
} from '../store/index.js';
import {
  RECALL_BUDGET_BYTES,
  applyMemoriesToPlan,
  publishPlanCard,
  recall,
  record,
  recordPlanCitations,
} from '../memory/index.js';
import {
  applyPlaybookShape,
  goalWithPlaybookName,
  requestedPlaybookName,
  selectPlaybook,
  stripPlaybookName,
} from '../memory/playbook.js';
import {
  publicMemory,
  publicPlanStep,
  publicRun,
  publicStatusStep,
} from './contract.js';
import {
  REQUIRED_HINTS,
  alreadyStartedMessage,
  forkStepHint,
  installationOf,
  isRunNotFound,
  isValidationError,
  noMemoryMessage,
  noRunMessage,
  planRefusalHint,
  planSavedMessage,
  runNotFoundHint,
  runStatusMessage,
  withHint,
} from './replies.js';
// The same budget sentence the panel badge shows. The module is plain
// functions (no UI Kit), so the action reads it without the panel.
import { budgetBadgeCopy } from '../frontend/status.js';
import { planCardFromSteps, previewBlastRadius } from '../blast/preview.js';
import { applyBlastGate } from '../run/approval.js';
import { readRunBudget } from '../run/budget.js';
import {
  applyBudgetReplan,
  attachStepDuration,
  budgetAsOf,
  resolveScheduleNow,
  scheduleFor,
} from '../run/criticalPath.js';

/** Plans stay small enough for one chat confirmation. @constant {number} */
export const MAX_PLAN_STEPS = 8;

/**
 * @param {unknown} error
 * @returns {Error}
 */
function asError(error) {
  if (error instanceof Error) {
    return error;
  }
  return new StoreValidationError(String(error));
}

/**
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context]
 * @returns {string}
 */
function accountId(payload, context) {
  const fromContext = context?.principal?.accountId
    ?? context?.accountId;
  if (typeof fromContext === 'string' && fromContext.length > 0) {
    return fromContext;
  }
  const nested = payload?.context?.accountId;
  if (typeof nested === 'string' && nested.length > 0) {
    return nested;
  }
  return 'unknown';
}

/**
 * Jira context is attached by Rovo when the chat is opened on an issue.
 *
 * @param {Record<string, unknown>} payload
 * @returns {Record<string, unknown>}
 */
function jiraContext(payload) {
  const context = payload?.context;
  if (!context || typeof context !== 'object') {
    return {};
  }
  const jira = /** @type {Record<string, unknown>} */ (context).jira;
  return jira && typeof jira === 'object'
    ? /** @type {Record<string, unknown>} */ (jira)
    : {};
}

/**
 * @param {Record<string, unknown>} payload
 * @param {string} name
 * @param {{required?: boolean, fallback?: unknown, hint?: string}} [options]
 *   `hint` follows "<name> is required." and says what to pass. It defaults
 *   to the shared hint for that input name.
 * @returns {string}
 */
function readString(payload, name, options = {}) {
  const value = payload?.[name];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (options.fallback !== undefined && options.fallback !== null) {
    const fallback = String(options.fallback).trim();
    if (fallback.length > 0) {
      return fallback;
    }
  }
  if (options.required === false) {
    return '';
  }
  const hint = options.hint ?? REQUIRED_HINTS[/** @type {keyof typeof REQUIRED_HINTS} */ (name)];
  throw new StoreValidationError(hint ? `${name} is required. ${hint}` : `${name} is required`);
}

/**
 * A Jira project key, or an issue key such as `PAY-1` or `pay-12`. Project
 * keys start with a letter and hold letters, digits and underscores. Jira
 * stores them in upper case.
 *
 * @constant {RegExp}
 */
const KEY_SHAPE = /^([A-Za-z][A-Za-z0-9_]*)(?:-(\d+))?$/;

/**
 * Reduce what an agent passed as `projectKey` to the project key memory is
 * stored under. In an Epic chat the Rovo agent often passes the issue key
 * ("PAY-1") as the project key. Used as given, that read the empty project
 * "PAY-1", so recall said there was no memory (live check, 2026-12-07).
 *
 * - An issue key loses its number: "PAY-1" becomes "PAY".
 * - A key-shaped value is upper-cased: "pay" becomes "PAY", the key Jira
 *   and plan-split store.
 * - Anything else (the internal `__global__` pool, a value with spaces)
 *   is only trimmed, so this never invents a project.
 *
 * @param {unknown} value
 * @returns {string} The project key, or '' when value is not a non-empty string.
 */
export function normalizeProjectKey(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  const match = KEY_SHAPE.exec(trimmed);
  return match ? match[1].toUpperCase() : trimmed;
}

/**
 * @param {Record<string, unknown>} payload
 * @returns {string}
 */
function projectKeyFrom(payload) {
  // The same reduction for an explicit key and the Jira context key, so
  // `projectKey: "PAY-1"` on plan-split or record-decision lands on "PAY",
  // the project recall-memory reads.
  const explicit = normalizeProjectKey(payload.projectKey);
  if (explicit.length > 0) {
    return explicit;
  }
  const fromJira = normalizeProjectKey(jiraContext(payload).projectKey);
  if (fromJira.length > 0) {
    return fromJira;
  }
  const epicKey = typeof payload.epicKey === 'string' ? payload.epicKey : '';
  const prefix = epicKey.split('-')[0];
  if (prefix && prefix !== epicKey) {
    return prefix;
  }
  throw new StoreValidationError(`projectKey is required. ${REQUIRED_HINTS.projectKey}`);
}

/**
 * @param {unknown} raw
 * @returns {Array<{title: string, workerType: string, input: any, dependsOn: number[]}>}
 */
export function parsePlanSteps(raw) {
  let steps = raw;
  if (typeof raw === 'string') {
    try {
      steps = JSON.parse(raw);
    } catch (error) {
      // A short fragment such as "[{" is a plan whose text was cut off
      // before it reached the action (seen on a Rovo Plan split card,
      // development 5.45.0). Quote it, so the reply says what arrived.
      const text = raw.trim();
      throw new StoreValidationError(/^[[{]/.test(text) && text.length <= 24
        ? `stepsJson is not valid JSON: it is only "${text}", so the plan was cut off`
        : `stepsJson is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!Array.isArray(steps)) {
    throw new StoreValidationError('stepsJson must be a JSON array');
  }
  if (steps.length < 1 || steps.length > MAX_PLAN_STEPS) {
    throw new StoreValidationError(
      `a plan must contain 1 to ${MAX_PLAN_STEPS} steps`,
    );
  }
  const allowed = new Set([...listWorkerTypes(), ...listSkillNames()]);
  const parsed = steps.map((step, index) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      throw new StoreValidationError(`steps[${index}] must be an object`);
    }
    const title = typeof step.title === 'string' ? step.title.trim() : '';
    const workerType = typeof step.workerType === 'string' ? step.workerType.trim() : '';
    if (!title) {
      throw new StoreValidationError(`steps[${index}].title is required`);
    }
    if (!allowed.has(workerType)) {
      throw new StoreValidationError(
        `steps[${index}].workerType must be one of ${[...allowed].sort().join(', ')}`,
      );
    }
    // A specific duration is optional. It is not a step attribute. The
    // number is folded into `input` below so KVS keeps it. Omitting it
    // leaves a string input as a string.
    const durationMs = Number.isInteger(step.durationMs) && step.durationMs > 0
      ? step.durationMs
      : undefined;
    return {
      title,
      workerType,
      input: step.input === undefined ? '' : step.input,
      dependsOn: step.dependsOn,
      idx: index,
      ...(durationMs ? { durationMs } : {}),
    };
  });
  // Cycles, self-indexes, and indexes past the end of this plan are rejected
  // here, before `planSplit` creates a run. `idx` is the array position,
  // which is also the idx `createSteps` assigns on a new run.
  return normalizePlanGraph(parsed).map((step) => {
    const attached = attachStepDuration(step);
    return {
      title: attached.title,
      workerType: attached.workerType,
      input: attached.input,
      dependsOn: attached.dependsOn,
    };
  });
}

/**
 * Save a plan. Returns in well under the 55 second action limit.
 *
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context]
 * @param {{now?: () => number}} [overrides] Clock. The simulator passes its
 *   fake clock here. With no clock, the run's own `createdAt` is used so a
 *   test store pinned away from `Date.now()` does not look over budget.
 */
export async function planSplit(payload, context, overrides) {
  const source = payload && typeof payload === 'object' ? payload : {};
  let epicKey;
  let goal;
  let projectKey;
  let callerSteps;
  try {
    epicKey = readString(source, 'epicKey', {
      fallback: jiraContext(source).issueKey,
    });
    goal = readString(source, 'goal');
    projectKey = projectKeyFrom({ ...source, epicKey });
    // Validate the caller's steps before any storage read. A cycle or an
    // unknown worker still throws here and writes nothing, which is what the
    // dependency-graph scenario locks. A playbook is a seed on top of a plan
    // that already parsed, not a way around that rejection.
    callerSteps = parsePlanSteps(
      source.steps !== undefined ? source.steps : source.stepsJson,
    );
  } catch (error) {
    // Every refusal above happens before the run exists. The reply says so,
    // and says how to fix the input, after the original sentence.
    throw isValidationError(error) ? withHint(error, planRefusalHint(error.message)) : error;
  }
  const explicitName = requestedPlaybookName(source, goal);
  const cleanGoal = stripPlaybookName(goal).goal || goal.trim();
  // The name rides on the goal the run already stores. Unnamed plans keep
  // the goal string they had, so their run rows do not grow.
  const storedGoal = explicitName ? goalWithPlaybookName(cleanGoal, explicitName) : cleanGoal;
  const store = getStore();
  // Same project list `applyMemoriesToPlan` is about to load. The store
  // caches it for a minute, so this scan does not add a KVS read on a plan
  // that was going to recall lessons anyway. Do not pass `fresh`: a fresh
  // read would bill the query twice.
  // Except when the user named a playbook. The step worker saves a playbook
  // when its run finishes, in another function instance, so this instance's
  // list can be up to a minute older than the save. Live on production
  // 2.13.0, a reuse sent seconds after the run finished missed the playbook
  // and kept the agent's invented steps. The fresh read refreshes the cache,
  // so the recall below still reads it from memory, not from KVS.
  const projectMemories = await store.listMemoriesByProject(
    projectKey,
    explicitName ? { fresh: true } : undefined,
  );
  // Expiry uses the caller's clock when the simulator passed one. The
  // schedule clock below needs the run, which does not exist yet.
  const playbookNow = typeof overrides?.now === 'function' ? overrides.now() : Date.now();
  const selected = selectPlaybook(projectMemories, {
    name: explicitName,
    goal: cleanGoal,
    now: playbookNow,
  });
  let parsed = callerSteps;
  /** @type {{applied: boolean, name: string|null, reason: string}} */
  let playbookInfo = {
    applied: false,
    name: selected.name || explicitName || null,
    reason: explicitName && selected.reason === 'none' ? 'miss' : selected.reason,
  };
  if (selected.hit && selected.envelope) {
    try {
      const seeded = parsePlanSteps(selected.envelope.steps);
      parsed = applyPlaybookShape(seeded, selected.envelope.steps);
      playbookInfo = {
        applied: true,
        name: selected.envelope.name,
        reason: 'reused',
      };
    } catch {
      // A cycle, an unknown worker, or a step count the parser rejects
      // must not become the stored plan. The caller's steps already
      // passed the same checks.
      parsed = callerSteps;
      playbookInfo = {
        applied: false,
        name: selected.envelope.name,
        reason: 'invalid',
      };
    }
  }
  // Accepted lessons (and matching memories) change the steps before they
  // are stored. Rejected and proposed lessons are recalled later but do not
  // change the plan. The plan names every id it used. Briefs are built
  // after that, so they see the real dependsOn indexes. The goal they
  // match is the human sentence, without the playbook name line.
  const plan = await applyMemoriesToPlan({
    projectKey,
    epicKey,
    goal: cleanGoal,
    steps: parsed,
    maxSteps: MAX_PLAN_STEPS,
  });
  const run = await createRun({
    epicKey,
    projectKey,
    goal: storedGoal,
    createdBy: accountId(source, context),
  });
  // Blast-radius insertion happens before `createSteps` because `dependsOn`
  // is fixed once the row is stored (`updateStep` will not patch it). The
  // preview ids are temporary. The card returned below is recomputed from
  // the stored rows, so a gate that was just appended shows up as "already
  // in the plan" and is not inserted twice. A 3-step plan is under the
  // threshold, so this adds no KVS write on that path.
  const gated = applyBlastGate({
    run,
    steps: plan.steps,
    planCard: plan.usedLessons.length > 0 ? plan.planCard : '',
  });
  // Join two cheap steps when the critical path (or the step / model-call
  // caps) is over. This has to happen before `createSteps`: `dependsOn` is
  // not patched later. A plan that already fits is returned unchanged, so
  // the usual scenarios do not gain a KVS write. No model call.
  const now = resolveScheduleNow(overrides, run);
  const replan = applyBudgetReplan(
    gated.steps,
    readRunBudget(run.budget, run.createdAt),
    now,
  );
  const drafted = replan.steps.map((step) => prepareStepDraft(step, { goal: cleanGoal }));
  const stored = await createSteps(run.runId, drafted);
  // Same rule as `recall-memory`: a planner lesson is returned only when a
  // person accepted it, so a proposed or rejected lesson (a watchdog retry
  // that quotes this goal, say) cannot rank above a recorded decision in
  // the list the agent is told to mention.
  const recalledMemories = await recall({
    projectKey,
    epicKey,
    query: cleanGoal,
    k: 5,
    budgetBytes: RECALL_BUDGET_BYTES,
    acceptedLessonsOnly: true,
  });
  await recordPlanCitations({ store, run, plan });
  // The preview is the plan's template writes. It runs before the plan-card
  // comment is enqueued, and it does not call Jira. A memory-only plan has
  // no Epic citation comment, so the card stays quiet unless a lesson was
  // applied. The card is returned to the caller. It is not stored.
  const blastRadius = previewBlastRadius({
    run,
    steps: stored,
    planCard: plan.usedLessons.length > 0 ? plan.planCard : '',
  });
  // The Epic comment is the plan card. It is posted only when a lesson was
  // applied, so a routine decision recall does not add a second comment.
  if (plan.usedLessons.length > 0 && plan.planCard) {
    try {
      const effects = await import('../effects/index.js');
      await publishPlanCard({
        run,
        planCard: plan.planCard,
        enqueueEffect: effects.enqueueEffect,
      });
    } catch {
      // The citation is already stored on the run. A queue failure must not
      // discard the plan.
    }
  }
  await recordEvent(store, {
    runId: run.runId,
    kind: 'plan.created',
    detail: {
      goal: cleanGoal,
      epicKey,
      stepCount: stored.length,
      toolName: 'plan-split',
      usedLessons: plan.usedLessons,
      // Only when a saved DAG replaced the caller's steps. A miss keeps
      // the detail object the other scenarios already measured.
      ...(playbookInfo.applied
        ? { playbook: { name: playbookInfo.name } }
        : {}),
      // Only when a pair was actually joined. A plan inside the budget
      // keeps the same detail object it had before this slice, so its
      // event bytes (and every other scenario's KVS cap) stay put.
      // This is not the stall `replan` event.
      ...(replan.applied
        ? {
          budgetReplan: {
            reason: replan.reason,
            mergedIdxs: replan.mergedIdxs,
          },
        }
        : {}),
    },
  });
  for (const step of stored) {
    await recordEvent(store, {
      runId: run.runId,
      kind: 'step.queued',
      stepId: step.stepId,
      stepIdx: step.idx,
      detail: {
        title: step.title,
        workerType: step.workerType,
        dependsOn: step.dependsOn,
      },
    });
  }
  return {
    ok: true,
    runId: run.runId,
    status: run.status,
    epicKey: run.epicKey,
    projectKey: run.projectKey,
    steps: stored.map(publicPlanStep),
    recalledMemories: recalledMemories.map(publicMemory),
    appliedMemories: plan.appliedMemories,
    appliedLessons: plan.appliedLessons,
    usedMemory: plan.usedMemory,
    usedLessons: plan.usedLessons,
    planCard: plan.planCard,
    blastRadius,
    // Ephemeral. The stored run does not grow a critical-path attribute.
    budgetReplan: {
      applied: replan.applied,
      reason: replan.reason,
      mergedIdxs: replan.mergedIdxs,
      criticalPath: replan.criticalPath,
      eta: replan.eta,
      budgetOutlook: replan.budgetOutlook,
    },
    // Ephemeral, like budgetReplan. The template itself stays on the
    // memory row. `applied: false` means the caller's steps were stored.
    playbook: playbookInfo,
    // The stored step count and any approval gate the app added, in plain
    // words, so the reply lists what was stored rather than what was sent.
    message: planSavedMessage({ status: run.status, steps: stored }),
  };
}

/**
 * Start a run after the user confirms. `startRun` is a no-op once the run
 * has left `planning`, which is the dispatch dedupe across retries.
 *
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context] Forge context. Only
 *   `installContext` is read, to name the installation in a not-found reply.
 * @param {object} [overrides] Test injection for the state machine.
 */
export async function dispatchRun(payload, context, overrides) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const runId = readString(source, 'runId');
  // Confirmation is Rovo's own card for UPDATE actions. A string or boolean
  // `confirm` from older prompts is ignored, never required.
  let run;
  try {
    run = await startRun(runId, overrides);
  } catch (error) {
    if (isRunNotFound(error)) {
      throw withHint(error, runNotFoundHint(
        installationOf(source, context),
        'call plan-split first and pass the runId it returns.',
      ));
    }
    throw error;
  }
  // `startRun` attaches the card only on the planning transition, and only
  // on the object it returns. A repeat dispatch is a no-op and has no card.
  // The panel recomputes one from the steps it already loaded.
  /** @type {Record<string, unknown>} */
  const result = { ok: true, runId: run.runId, status: run.status };
  if (run.blastRadius) {
    result.blastRadius = run.blastRadius;
  } else {
    // No card means this call did not move the run out of `planning`: it
    // had already been dispatched. Say so, so a caller does not retry or
    // report a failure.
    result.message = alreadyStartedMessage({ runId: run.runId, status: run.status });
  }
  return result;
}

/**
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context] Forge context. Only
 *   `installContext` is read, to name the installation in a not-found reply.
 * @param {{now?: () => number}} [overrides] Clock for the ETA. The simulator
 *   passes its fake clock. Status does not write the path back to the run.
 */
export async function getRunStatus(payload, context, overrides) {
  const source = payload && typeof payload === 'object' ? payload : {};
  let run = null;
  let runId = '';
  let epicKey = '';
  if (typeof source.runId === 'string' && source.runId.trim()) {
    runId = source.runId.trim();
    run = await getRun(runId);
  } else {
    epicKey = readString(source, 'epicKey', {
      fallback: jiraContext(source).issueKey,
      hint: REQUIRED_HINTS.statusLookup,
    });
    const runs = await listRunsByEpic(epicKey, { limit: 1 });
    run = runs[0] ?? null;
  }
  // A missing run is still a successful read. Callers branch on `run`.
  // `message` says why nothing matched and what to do next. It costs no
  // extra read: the installation comes from the invocation context.
  if (!run) {
    return {
      ok: true,
      run: null,
      steps: [],
      message: noRunMessage({
        runId,
        epicKey,
        installation: installationOf(source, context),
      }),
    };
  }
  const steps = await listSteps(run.runId);
  // Effect rows this handler did not already hold. The query is a read.
  // `applied` and `retried` are counted from `status` and `tries`, so the
  // happy path does not write a counter. `deduped` adds the in-process
  // tally and anything a previous budget write already flushed.
  const effects = await listEffectsByRun(run.runId);
  const effectMetrics = combineEffectMetrics(effects, run.budget, run.runId);
  // Same steps this handler already loaded. `publicStatusStep` drops
  // `input` and the rest of `output`. A research hint already stored on
  // `output` is copied onto the step. No Jira call, and no second search.
  const blastRadius = previewBlastRadius({
    run,
    steps,
    planCard: planCardFromSteps(steps),
  });
  // Same steps this handler already loaded. The path and the ETA are not
  // stored and they do not add a KVS query. A read never merges steps.
  const clock = resolveScheduleNow(overrides, run);
  const budget = budgetAsOf(readRunBudget(run.budget, run.createdAt), clock, run.status);
  const schedule = scheduleFor(steps, budget, clock);
  const publicSteps = steps.map(publicStatusStep);
  // From the values above: no other read.
  const badge = budgetBadgeCopy({ budget, ...schedule });
  return {
    ok: true,
    run: {
      ...publicRun(run),
      budget,
      criticalPath: schedule.criticalPath,
      eta: schedule.eta,
      budgetOutlook: schedule.budgetOutlook,
      effectMetrics,
    },
    steps: publicSteps,
    blastRadius,
    message: runStatusMessage({
      status: run.status,
      budgetLabel: badge.label,
      budgetBody: badge.body,
      steps: publicSteps,
    }),
  };
}

/**
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context] Forge context. Only
 *   `installContext` is read, to name the installation in an empty reply.
 */
export async function recallMemory(payload, context) {
  const source = payload && typeof payload === 'object' ? payload : {};
  // An issue key ("PAY-1") is reduced to its project ("PAY"), the way
  // plan-split derives the project from the Epic key. Without this the
  // agent's usual Epic-chat call read an empty project.
  const projectKey = normalizeProjectKey(readString(source, 'projectKey', {
    fallback: jiraContext(source).projectKey,
    hint: 'Pass the Jira project key, such as PAY.',
  }));
  const query = readString(source, 'query');
  // Planner lessons are included only when a person has accepted them and
  // they carry a scope. The byte budget is the same cap plan-split uses.
  // skillIndex is a separate field. Its descriptions are not memories and
  // do not consume RECALL_BUDGET_BYTES.
  const memories = await recall({
    projectKey,
    query,
    k: 5,
    budgetBytes: RECALL_BUDGET_BYTES,
    acceptedLessonsOnly: true,
  });
  const skillIndex = listSkillIndex();
  if (memories.length === 0) {
    // An empty list is a successful read. `message` tells the caller that
    // planning without memory is expected, or that it asked the wrong
    // installation.
    return {
      ok: true,
      memories: [],
      skillIndex,
      message: noMemoryMessage({ projectKey, installation: installationOf(source, context) }),
    };
  }
  return { ok: true, memories: memories.map(publicMemory), skillIndex };
}

/**
 * The Rovo input is named `type`. Storage and WP6 persist `memType`.
 *
 * @param {Record<string, unknown>} payload
 */
export async function recordDecision(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const epicKey = readString(source, 'epicKey', {
    fallback: jiraContext(source).issueKey,
    hint: 'Pass the Epic the decision came from, such as PAY-1.',
  });
  const text = readString(source, 'text');
  const type = readString(source, 'type', {
    required: false,
    fallback: source.memType,
  });
  if (!type) {
    throw new StoreValidationError(`type is required. ${REQUIRED_HINTS.type}`);
  }
  const projectKey = projectKeyFrom({ ...source, epicKey });
  const { memId, alreadyRecorded } = await record({
    projectKey,
    epicKey,
    text,
    type,
  });
  if (alreadyRecorded) {
    return {
      ok: true,
      memId,
      alreadyRecorded: true,
      message: `${projectKey} already has this decision with the same text, so nothing new was saved. Plans keep using the one already recorded.`,
    };
  }
  return { ok: true, memId };
}

/** What replay and fork need when runId is missing. @constant {string} */
const RECORDER_RUN_HINT = 'Pass the runId of a saved run. get-run-status with the Epic key returns it.';

/** Next step when replay or fork names a run this installation lacks. @constant {string} */
const RECORDER_NOT_FOUND_NEXT = 'call get-run-status with the Epic key to find its latest runId.';

/**
 * Dry-run a past run against today's Jira. Writes nothing.
 *
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context] Forge context. Only
 *   `installContext` is read, to name the installation in a not-found reply.
 * @param {object} [overrides]
 */
export async function replayRun(payload, context, overrides) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const runId = readString(source, 'runId', { hint: RECORDER_RUN_HINT });
  try {
    return await replayRunImpl(runId, overrides);
  } catch (error) {
    if (isRunNotFound(error)) {
      throw withHint(error, runNotFoundHint(installationOf(source, context), RECORDER_NOT_FOUND_NEXT));
    }
    throw error;
  }
}

/**
 * Copy the flight recorder up to a step and re-run only the downstream steps.
 * Pass `input` to edit step N and re-run N as well.
 *
 * @param {Record<string, unknown>} payload
 * @param {Record<string, unknown>} [context]
 * @param {object} [overrides]
 */
export async function forkRun(payload, context, overrides) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const runId = readString(source, 'runId', { hint: RECORDER_RUN_HINT });
  const stepIdx = source.stepIdx;
  const createdBy = accountId(source, context);
  /** @type {Record<string, unknown>} */
  const request = { runId, stepIdx, createdBy };
  if (Object.prototype.hasOwnProperty.call(source, 'input') && source.input !== undefined) {
    request.input = source.input;
  }
  try {
    return await forkRunImpl(request, overrides);
  } catch (error) {
    if (isRunNotFound(error)) {
      throw withHint(error, runNotFoundHint(installationOf(source, context), RECORDER_NOT_FOUND_NEXT));
    }
    if (isValidationError(error)) {
      throw withHint(error, forkStepHint(error.message));
    }
    throw error;
  }
}

/**
 * Action modules surface thrown errors as failed tool calls. Wrap the public
 * handlers only at the Forge boundary if a caller wants a JSON error instead.
 *
 * @param {Function} handler
 * @returns {Function}
 */
export function actionHandler(handler, name = handler.name) {
  return async function wrapped(payload, context) {
    const keys = payload && typeof payload === 'object' ? Object.keys(payload) : [];
    console.log(`[action] ${name} start keys=${keys.join(',')}`);
    try {
      const result = await handler(payload, context);
      console.log(`[action] ${name} ok`);
      return result;
    } catch (error) {
      const normalized = asError(error);
      console.error(`[action] ${name} failed`, error);
      return {
        ok: false,
        error: normalized.message,
        code: /** @type {any} */ (normalized).code ?? 'ERROR',
      };
    }
  };
}
