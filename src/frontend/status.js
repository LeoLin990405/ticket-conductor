/**
 * Display helpers for the Run panel. Kept free of UI Kit so tests can import
 * them without rendering.
 *
 * The four user-facing states (no run yet, a blocked step, a waiting
 * approval gate, and the run-budget badge) are plain strings built here.
 * The panel already loaded the run, the steps, and the schedule. These
 * helpers do not call the store, Jira, or `get-run-status` again. They
 * read the same fields that call returns: step status, worker type, child
 * issue key, `run.budget`, `criticalPath`, `eta`, and `budgetOutlook`.
 * A blocked step's `error` is on the row the panel load already returned.
 *
 * @module frontend/status
 */

import { RUN_MAX_MODEL_CALLS, RUN_MAX_STEPS, RUN_WALL_CLOCK_MS } from '../run/budget.js';

/** @type {Record<string, 'default'|'inprogress'|'moved'|'new'|'removed'|'success'>} */
const APPEARANCE = {
  planning: 'default',
  queued: 'default',
  waiting: 'new',
  running: 'inprogress',
  'awaiting-review': 'moved',
  done: 'success',
  blocked: 'removed',
  failed: 'removed',
  pending: 'inprogress',
  applying: 'inprogress',
  applied: 'success',
  retrying: 'moved',
};

/**
 * @param {string|undefined} status
 * @returns {'default'|'inprogress'|'moved'|'new'|'removed'|'success'}
 */
export function lozengeAppearance(status) {
  return APPEARANCE[status] ?? 'default';
}

/**
 * One line for the chaos proof. The panel shows it only when a counter
 * has moved. Zeros stay on the data model (`loadRun` and `get-run-status`)
 * so a later copy pass can always render them.
 *
 * @param {{injected?: number, healed?: number, duplicateWrites?: number}|null|undefined} chaos
 * @returns {string}
 */
export function chaosSummary(chaos) {
  const injected = Number.isInteger(chaos?.injected) && chaos.injected >= 0 ? chaos.injected : 0;
  const healed = Number.isInteger(chaos?.healed) && chaos.healed >= 0 ? chaos.healed : 0;
  const duplicateWrites = Number.isInteger(chaos?.duplicateWrites) && chaos.duplicateWrites >= 0
    ? chaos.duplicateWrites
    : 0;
  return `${injected} injected, ${healed} healed, ${duplicateWrites} duplicate writes`;
}

/**
 * True when the panel should show the chaos line. A run that never fired
 * a fault stays visually the same.
 *
 * @param {{injected?: number, healed?: number, duplicateWrites?: number}|null|undefined} chaos
 * @returns {boolean}
 */
export function hasChaosActivity(chaos) {
  if (!chaos || typeof chaos !== 'object') return false;
  return ['injected', 'healed', 'duplicateWrites'].some((field) => (
    Number.isInteger(chaos[field]) && chaos[field] > 0
  ));
}

/**
 * One line for effect throughput. The panel shows it once a counter has
 * moved, the same way the chaos line stays quiet at zero.
 *
 * @param {{applied?: number, deduped?: number, retried?: number}|null|undefined} metrics
 * @returns {string}
 */
export function effectMetricsSummary(metrics) {
  const applied = Number.isInteger(metrics?.applied) && metrics.applied >= 0 ? metrics.applied : 0;
  const deduped = Number.isInteger(metrics?.deduped) && metrics.deduped >= 0 ? metrics.deduped : 0;
  const retried = Number.isInteger(metrics?.retried) && metrics.retried >= 0 ? metrics.retried : 0;
  return `${applied} applied, ${deduped} deduped, ${retried} retried`;
}

/**
 * True when the panel should show the throughput line.
 *
 * @param {{applied?: number, deduped?: number, retried?: number}|null|undefined} metrics
 * @returns {boolean}
 */
export function hasEffectMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') return false;
  return ['applied', 'deduped', 'retried'].some((field) => (
    Number.isInteger(metrics[field]) && metrics[field] > 0
  ));
}

/**
 * @param {string|undefined} status
 * @returns {boolean}
 */
export function isRunning(status) {
  // `awaiting-review` is paused, but the panel keeps polling so a reply
  // shows up without a manual refresh.
  return status === 'running' || status === 'awaiting-review';
}

/**
 * @param {string|undefined} status
 * @returns {boolean}
 */
export function canRetry(status) {
  return status === 'failed' || status === 'blocked';
}

/**
 * Lozenge colour for a flight-recorder marker or event kind.
 *
 * @param {string|undefined} kind
 * @returns {'default'|'inprogress'|'moved'|'new'|'removed'|'success'}
 */
export function eventAppearance(kind) {
  if (kind === 'self-heal' || kind === 'watchdog.self-heal') {
    return 'moved';
  }
  if (kind === 'retry' || kind === 'step.retried' || kind === 'replan') {
    return 'new';
  }
  if (kind === 'step.failed') {
    return 'removed';
  }
  if (kind === 'step.succeeded' || kind === 'effect.written' || kind === 'memory.written') {
    return 'success';
  }
  if (kind === 'step.started' || kind === 'wave_started') {
    return 'inprogress';
  }
  if (kind === 'lead_decision' || kind === 'lead') {
    return 'new';
  }
  if (kind === 'digest_written' || kind === 'digest' || kind === 'wave') {
    return 'inprogress';
  }
  return 'default';
}

/**
 * Lines for one sub-agent card. Empty when the step has no brief yet.
 * The panel prints these with UI Kit `Text`. There is no HTML in here.
 *
 * @param {{idx?: number, skill?: string, workerType?: string, brief?: {objective?: string, allowedTools?: string[], doneWhen?: string, budget?: {maxToolCalls?: number, maxOutputBytes?: number, maxRepairAttempts?: number, dependsOn?: number[], upstream?: string}}}} step
 * @returns {string[]}
 */
export function subAgentLines(step) {
  const brief = step?.brief;
  if (!brief || typeof brief !== 'object') return [];
  const tools = Array.isArray(brief.allowedTools) && brief.allowedTools.length > 0
    ? brief.allowedTools.join(', ')
    : 'none';
  const budget = brief.budget || {};
  const label = step.skill || step.workerType || 'step';
  const lines = [
    `${step.idx ?? ''}. ${label}: ${brief.objective || ''}`,
    `Tools: ${tools}`,
    `Done when: ${brief.doneWhen || ''}`,
    `Budget: ${budget.maxToolCalls ?? 0} tool calls, ${budget.maxOutputBytes ?? 0} output bytes, ${budget.maxRepairAttempts ?? 1} repair`,
  ];
  if (Array.isArray(brief.dependsOn) && brief.dependsOn.length > 0) {
    lines.push(`Depends on: ${brief.dependsOn.join(', ')}`);
  }
  if (typeof brief.upstream === 'string' && brief.upstream.length > 0) {
    lines.push(`Upstream: ${brief.upstream}`);
  }
  return lines;
}

/**
 * Empty panel: this Epic has no Conductor run yet.
 * "plan-split" is an action name. A person looking at the issue panel
 * needs the next thing to do, which is to ask Conductor and confirm.
 *
 * @returns {{header: string, description: string}}
 */
export function emptyRunCopy() {
  return {
    header: 'No run yet',
    description: 'Ask Conductor to plan this Epic, then confirm the plan. Refresh this panel to see the steps.',
  };
}

/**
 * @param {unknown} step
 * @returns {string}
 */
function stepName(step) {
  const record = step && typeof step === 'object' ? /** @type {Record<string, unknown>} */ (step) : {};
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  if (Number.isInteger(record.idx) && title) return `${record.idx}. ${title}`;
  if (title) return title;
  if (Number.isInteger(record.idx)) return `Step ${record.idx}`;
  return 'This step';
}

/**
 * @param {unknown} error
 * @returns {{code: string, message: string, detail: string}}
 */
function readStepError(error) {
  if (!error || typeof error !== 'object' || Array.isArray(error)) {
    return { code: '', message: '', detail: '' };
  }
  const record = /** @type {Record<string, unknown>} */ (error);
  const details = Array.isArray(record.details)
    ? record.details.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];
  return {
    code: typeof record.code === 'string' ? record.code : '',
    message: typeof record.message === 'string' ? record.message : '',
    detail: details.length > 0 ? details[0].trim() : '',
  };
}

/**
 * @param {string} message
 * @returns {string}
 */
function refusedToolName(message) {
  const quoted = /Tool "([^"]+)"/.exec(message);
  if (quoted) return quoted[1];
  const missing = /^([A-Za-z][\w]*) is not available/.exec(message);
  if (missing) return missing[1];
  return '';
}

/**
 * One short reason for a stopped step. Schema repair, a refused tool, a
 * blown tool budget, a watchdog deadline, a failed Jira write, and an
 * unknown worker type each have their own sentence. Anything else still
 * names the step and points at Retry. The long watchdog sentence stays on
 * the Epic comment and on `step.error.message`.
 *
 * @param {Record<string, unknown>} step
 * @returns {string}
 */
function blockedReason(step) {
  const error = readStepError(step.error);
  const schema = error.code === 'SCHEMA_INVALID' || /schema after one repair/i.test(error.message);
  if (schema) {
    const detail = error.detail.length > 80 ? `${error.detail.slice(0, 77)}...` : error.detail;
    const check = detail ? ` (${detail})` : '';
    return `The result still failed its checks after one repair${check}.`;
  }
  const refused = error.code === 'TOOL_NOT_ALLOWED' || /not in this brief/i.test(error.message);
  if (refused) {
    const tool = refusedToolName(error.message);
    return tool
      ? `${tool} is not allowed on this step.`
      : 'It called a tool this step is not allowed to use.';
  }
  if (error.code === 'BUDGET_EXCEEDED') {
    return 'It used every tool call this step allows.';
  }
  if (error.code === 'WATCHDOG_ATTEMPTS_EXHAUSTED') {
    return 'The watchdog retried it until the deadline budget was used up.';
  }
  if (error.code === 'EFFECT_APPLY_FAILED') {
    return 'A Jira write for this step failed.';
  }
  if (error.code === 'UNKNOWN_WORKER_TYPE') {
    return 'This step names a worker the app does not run.';
  }
  if (step.status === 'failed') {
    return 'It has no retries left.';
  }
  return 'It stopped before it could finish.';
}

/**
 * Blocked or failed run. The panel shows this when the run status is
 * `blocked` or `failed`, or when a step already is. Retry is the button
 * on that row. No extra read: `error.code` is stored on the step.
 *
 * @param {{run?: {status?: string}, status?: string, steps?: Array<object>}|null|undefined} detail
 * @returns {{title: string, body: string}|null}
 */
export function blockedRunCopy(detail) {
  const runStatus = detail?.run?.status || detail?.status;
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const stopped = steps.filter((step) => step?.status === 'blocked' || step?.status === 'failed');
  const runStopped = runStatus === 'blocked' || runStatus === 'failed';
  if (!runStopped && stopped.length === 0) return null;

  const step = stopped.find((item) => item.status === 'blocked') || stopped[0] || null;
  const blocked = runStatus === 'blocked' || step?.status === 'blocked';
  const title = blocked ? 'This run is blocked' : 'This run failed';
  if (!step) {
    return {
      title,
      body: 'A step stopped. Press Retry step on that row, or ask Conductor for status.',
    };
  }
  const where = step.childIssueKey ? ` See ${step.childIssueKey}.` : '';
  const extra = stopped.length > 1
    ? ` ${stopped.length - 1} more ${stopped.length === 2 ? 'step is' : 'steps are'} also stopped.`
    : '';
  return {
    title,
    body: `${stepName(step)} is ${step.status}. ${blockedReason(step)}${where} Press Retry step.${extra}`,
  };
}

/**
 * @param {object} gate
 * @returns {string}
 */
function gateSentence(gate) {
  const raw = typeof gate.title === 'string' && gate.title.trim()
    ? gate.title.trim()
    : 'this approval';
  const title = raw.replaceAll('"', "'");
  if (typeof gate.childIssueKey === 'string' && gate.childIssueKey.trim()) {
    return `Move ${gate.childIssueKey.trim()} to Done to approve "${title}".`;
  }
  return `"${title}" has no issue yet. Refresh, then move that issue to Done to approve it.`;
}

/**
 * A waiting approval gate, and the lead's `awaiting-review` pause.
 *
 * The gate is a step with worker type `approval` and status `waiting`.
 * Approving it is a Jira transition on that step's child issue, not a
 * button in this panel. The sentence names the issue key the panel
 * already has (`childIssueKey` on the step, the same field
 * `get-run-status` returns).
 *
 * The lead pause is a different wait: the run status is `awaiting-review`
 * and the person replies on the Epic. The title stays "Report back, you
 * decide" because the wave demo points at that sentence. The commands
 * are the ones the issue trigger already accepts.
 *
 * @param {{run?: {status?: string, ledger?: {lastDecision?: {why?: string}}}, steps?: Array<object>}|null|undefined} detail
 * @returns {{gate: {title: string, body: string}|null, lead: {title: string, body: string}|null}|null}
 */
export function awaitingReviewCopy(detail) {
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const gates = steps.filter((step) => step?.workerType === 'approval' && step?.status === 'waiting');
  const gate = gates.length === 0
    ? null
    : {
      title: 'Waiting for your approval',
      body: `${gates.map((item) => gateSentence(item)).join(' ')} Work that depends on ${gates.length === 1 ? 'it' : 'them'} stays paused until you do.`,
    };

  const run = detail?.run;
  const lead = run?.status === 'awaiting-review'
    ? {
      title: 'Report back, you decide',
      body: leadPauseBody(run),
    }
    : null;

  if (!gate && !lead) return null;
  return { gate, lead };
}

/**
 * @param {{ledger?: {lastDecision?: {why?: string}}}|null|undefined} run
 * @returns {string}
 */
function leadPauseBody(run) {
  const why = typeof run?.ledger?.lastDecision?.why === 'string'
    ? run.ledger.lastDecision.why.trim()
    : '';
  const action = 'Reply on this Epic with conductor continue or conductor stop. Transition the Epic to Done to stop, or to In Progress to continue.';
  const pause = why || 'Conductor paused this run and is waiting for you.';
  return `${pause} ${action}`;
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function nonNegativeInt(value, fallback) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 0
    ? /** @type {number} */ (value)
    : fallback;
}

/**
 * Minutes a Jira user can compare. The cap is 96 minutes (8 steps × 12),
 * so both sides stay in minutes instead of mixing hours and minutes.
 * A positive span under a minute is not rounded down to zero.
 *
 * @param {unknown} ms
 * @returns {string}
 */
function formatSpan(ms) {
  const value = Number.isFinite(ms) && /** @type {number} */ (ms) > 0
    ? /** @type {number} */ (ms)
    : 0;
  if (value === 0) return '0 min';
  if (value < 60000) return 'under 1 min';
  return `${Math.round(value / 60000)} min`;
}

/**
 * @param {unknown} reasons
 * @returns {string}
 */
function overClause(reasons) {
  const list = Array.isArray(reasons) ? reasons : [];
  /** @type {string[]} */
  const labels = [];
  if (list.includes('steps')) labels.push('step cap');
  if (list.includes('model-calls')) labels.push('model-call cap');
  if (list.includes('wall-clock')) labels.push('time cap');
  if (labels.length === 0) return 'Past a cap.';
  if (labels.length === 1) return `Past the ${labels[0]}.`;
  if (labels.length === 2) return `Past the ${labels[0]} and the ${labels[1]}.`;
  return `Past the ${labels[0]}, the ${labels[1]}, and the ${labels[2]}.`;
}

/**
 * Run-budget badge. Used versus the stored cap for steps, model calls,
 * and wall clock, plus the critical-path ETA `scheduleFor` already
 * computed. Accepts either the panel payload (`run` + `schedule`) or the
 * `get-run-status` run object (`budget`, `eta`, `criticalPath`,
 * `budgetOutlook` on the same object). Nothing is recomputed here beyond
 * formatting those numbers.
 *
 * @param {object|null|undefined} source
 * @returns {{label: string, appearance: 'default'|'removed'|'success', body: string, over: boolean}}
 */
export function budgetBadgeCopy(source) {
  const record = source && typeof source === 'object' ? /** @type {Record<string, any>} */ (source) : {};
  const nestedRun = record.run && typeof record.run === 'object' ? record.run : null;
  const run = record.budget ? record : nestedRun;
  const budget = (run && run.budget) || {};
  const schedule = record.schedule && typeof record.schedule === 'object' ? record.schedule : {};
  const eta = schedule.eta || record.eta || (run && run.eta) || {};
  const outlook = schedule.budgetOutlook || record.budgetOutlook || (run && run.budgetOutlook) || {};
  const criticalPath = schedule.criticalPath || record.criticalPath || (run && run.criticalPath) || {};

  const usedSteps = nonNegativeInt(budget.usedSteps, 0);
  const maxSteps = nonNegativeInt(budget.maxSteps, RUN_MAX_STEPS);
  const usedCalls = nonNegativeInt(budget.usedModelCalls, 0);
  const maxCalls = nonNegativeInt(budget.maxModelCalls, RUN_MAX_MODEL_CALLS);
  const elapsed = formatSpan(nonNegativeInt(budget.elapsedMs, 0));
  const wall = formatSpan(nonNegativeInt(budget.wallClockMs, RUN_WALL_CLOCK_MS));
  const hasEta = Number.isFinite(eta.remainingMs);
  const remaining = hasEta && eta.remainingMs > 0 ? eta.remainingMs : 0;
  const indexes = Array.isArray(criticalPath.indexes)
    ? criticalPath.indexes.filter((idx) => Number.isInteger(idx))
    : [];
  // `remainingMs` of 0 means the path has no work left. A missing ETA is
  // not the same thing, so the badge does not call that path clear.
  const etaText = !hasEta
    ? 'ETA unavailable'
    : remaining === 0
      ? 'Critical path is clear'
      : indexes.length > 0
        ? `ETA ${formatSpan(remaining)} (steps ${indexes.join(' → ')})`
        : `ETA ${formatSpan(remaining)}`;
  const known = typeof outlook.over === 'boolean';
  const over = known && outlook.over === true;
  const tail = over ? `${etaText}. ${overClause(outlook.reasons)}` : `${etaText}.`;
  return {
    label: !known ? 'Run budget' : over ? 'Over budget' : 'Within budget',
    appearance: !known ? 'default' : over ? 'removed' : 'success',
    over,
    body: `${usedSteps}/${maxSteps} steps · ${usedCalls}/${maxCalls} model calls · ${elapsed} of ${wall} · ${tail}`,
  };
}
