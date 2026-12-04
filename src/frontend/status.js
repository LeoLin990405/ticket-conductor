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
 * A research routing hint is read off the step this load already returned.
 * A blocked step's `error` is on the row the panel load already returned.
 *
 * @module frontend/status
 */

import { RUN_MAX_MODEL_CALLS, RUN_MAX_STEPS, RUN_WALL_CLOCK_MS } from '../run/budget.js';
import { routingHintSentence } from '../worker/routingHint.js';

/**
 * `1 fault`, `2 faults`. Only regular English plurals are used here.
 *
 * @param {number} count
 * @param {string} word
 * @returns {string}
 */
function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}

/**
 * Forge UI Kit exposes six Lozenge appearances and no raw CSS colours.
 * Twelve run, step, and effect statuses therefore share appearances in
 * pairs. The label is the part a person can tell apart: `Running` and
 * `Writing` are both `inprogress`, and the words are different.
 *
 * Labels are plain words for someone who knows Jira but not this app.
 * Most are the status name. Three are not, because the stored word is an
 * internal term: an effect (one planned Jira change) that is `applying`
 * reads "Writing", `applied` reads "Written", and a run that is
 * `awaiting-review` (the lead paused and wants a person) reads
 * "Needs your input".
 *
 * Pairs, and why they share a colour:
 * - default: `planning`, `queued` — accepted, not started
 * - new: `waiting`, `pending` — held until something else finishes
 * - inprogress: `running`, `applying` — work is in flight
 * - moved: `awaiting-review`, `retrying` — paused for a person or another try
 * - removed: `blocked`, `failed` — stopped on an error
 * - success: `done`, `applied` — finished the thing they were asked to do
 *
 * The keys are the status strings the store actually writes
 * (`RUN_STATUSES`, `STEP_STATUSES`, `EFFECT_STATUSES`). A status that is
 * not in this map still renders, as the raw string on `default`, so a new
 * value cannot look like one of these labels by accident unless it is
 * literally the same word.
 *
 * @type {Record<string, {appearance: 'default'|'inprogress'|'moved'|'new'|'removed'|'success', label: string}>}
 */
const LOZENGE = {
  planning: { appearance: 'default', label: 'Planning' },
  queued: { appearance: 'default', label: 'Queued' },
  waiting: { appearance: 'new', label: 'Waiting' },
  pending: { appearance: 'new', label: 'Pending' },
  running: { appearance: 'inprogress', label: 'Running' },
  applying: { appearance: 'inprogress', label: 'Writing' },
  'awaiting-review': { appearance: 'moved', label: 'Needs your input' },
  retrying: { appearance: 'moved', label: 'Retrying' },
  blocked: { appearance: 'removed', label: 'Blocked' },
  failed: { appearance: 'removed', label: 'Failed' },
  done: { appearance: 'success', label: 'Done' },
  applied: { appearance: 'success', label: 'Written' },
};

/**
 * Lozenge for one run, step, or effect status. `label` is what the panel
 * prints. `appearance` is one of the six UI Kit colours.
 *
 * @param {string|undefined} status
 * @returns {{appearance: 'default'|'inprogress'|'moved'|'new'|'removed'|'success', label: string}}
 */
export function statusLozenge(status) {
  if (typeof status === 'string' && Object.prototype.hasOwnProperty.call(LOZENGE, status)) {
    return LOZENGE[status];
  }
  const label = typeof status === 'string' && status.trim() ? status.trim() : 'Unknown';
  return { appearance: 'default', label };
}

/**
 * @param {string|undefined} status
 * @returns {'default'|'inprogress'|'moved'|'new'|'removed'|'success'}
 */
export function lozengeAppearance(status) {
  return statusLozenge(status).appearance;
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
  return `Fault drill: ${injected} ${plural(injected, 'fault')} injected, ${healed} recovered automatically, ${duplicateWrites} duplicate Jira ${plural(duplicateWrites, 'write')}.`;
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
  return `Jira changes: ${applied} written, ${deduped} ${plural(deduped, 'duplicate')} skipped, ${retried} retried.`;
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
 * One sentence naming a likely owner, from steps the panel or
 * `get-run-status` already loaded. Empty when no research step stored a
 * hint, so a run with unassigned related issues renders the same panel.
 *
 * The panel passes full steps (`output.routingHint`). The status tool
 * passes the copied `routingHint`. Either is enough. This does not search
 * Jira again.
 *
 * @param {Array<object>|null|undefined} steps
 * @returns {string}
 */
export function routingHintCopy(steps) {
  const list = Array.isArray(steps) ? steps : [];
  for (const step of list) {
    const sentence = routingHintSentence(step?.routingHint || step?.output?.routingHint);
    if (sentence) return sentence;
  }
  return '';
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
    : 'no Jira tools';
  const budget = brief.budget || {};
  // A checklist skill (`risk-review`, `test-plan`) names the step better
  // than the worker that runs it. Both go through `workerLabel`, which
  // falls back to the raw name for a value it does not know.
  const label = workerLabel(step.skill || step.workerType || '');
  const toolCalls = budget.maxToolCalls ?? 0;
  const outputBytes = budget.maxOutputBytes ?? 0;
  const repairs = budget.maxRepairAttempts ?? 1;
  const lines = [
    `Step ${step.idx ?? ''} · ${label}: ${brief.objective || ''}`,
    `Can use: ${tools}`,
    `Done when: ${brief.doneWhen || ''}`,
    `Limits: ${toolCalls} tool ${plural(toolCalls, 'call')}, ${outputBytes} bytes of output, ${repairs} automatic ${plural(repairs, 'fix')}`,
  ];
  if (Array.isArray(brief.dependsOn) && brief.dependsOn.length > 0) {
    lines.push(`Waits for: ${stepList(brief.dependsOn)}`);
  }
  if (typeof brief.upstream === 'string' && brief.upstream.length > 0) {
    lines.push(`Input from earlier steps: ${brief.upstream}`);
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
    description: 'Open Rovo, pick Ticket Conductor, and ask it to plan this Epic (the starter is "Plan and run this Epic"). Check the plan, confirm it, then press Refresh to follow the steps here.',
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
    return `Its output still failed the format check after one automatic fix${check}.`;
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
    return 'It ran past its time limit on every try, so Conductor stopped retrying it.';
  }
  if (error.code === 'EFFECT_APPLY_FAILED') {
    return 'A Jira write for this step failed.';
  }
  if (error.code === 'UNKNOWN_WORKER_TYPE') {
    return 'This step asks for a step type Conductor does not have.';
  }
  if (step.status === 'failed') {
    return 'It has no retries left.';
  }
  return 'It stopped before it could finish.';
}

/** Hover text stays short. The banner can be longer; the tooltip cannot. */
const WHY_MAX = 180;

/**
 * A citation that looks like a credential is not shown. The lesson still
 * counts, so the caller can say one was applied without the secret.
 *
 * @param {string} text
 * @returns {boolean}
 */
function looksLikeSecret(text) {
  return /\b(?:sk-[A-Za-z0-9]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|api[_-]?key\s*[:=]\s*\S+|password\s*[:=]\s*\S+|secret\s*[:=]\s*\S+|token\s*[:=]\s*\S+)/i.test(text);
}

/**
 * @param {string} text
 * @returns {string}
 */
function clipWhy(text) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= WHY_MAX) return flat;
  return `${flat.slice(0, WHY_MAX - 3)}...`;
}

/**
 * Lesson and memory lines already stored on the step input. `applyOneLesson`
 * writes `citation` / `citations`. `applyMemoriesToPlan` writes `memoryNotes`,
 * or appends a `Lesson ` / `Memory ` line when the input was a string.
 * Worker output and the rest of the input stay out of the hover text.
 *
 * @param {Record<string, unknown>} step
 * @returns {string[]}
 */
function citationLines(step) {
  const input = step.input;
  /** @type {string[]} */
  const lines = [];
  if (typeof input === 'string') {
    for (const line of input.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('Lesson ') || trimmed.startsWith('Memory ')) {
        lines.push(trimmed);
      }
    }
    return lines;
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return lines;
  const record = /** @type {Record<string, unknown>} */ (input);
  if (typeof record.citation === 'string' && record.citation.trim()) {
    lines.push(record.citation.trim());
  }
  if (Array.isArray(record.citations)) {
    for (const item of record.citations) {
      if (typeof item === 'string' && item.trim()) lines.push(item.trim());
    }
  }
  if (Array.isArray(record.memoryNotes)) {
    for (const item of record.memoryNotes) {
      if (typeof item === 'string' && item.trim()) lines.push(item.trim());
    }
  }
  return lines;
}

/**
 * @param {Record<string, unknown>} step
 * @returns {string}
 */
function lessonWhy(step) {
  const lines = citationLines(step);
  for (const line of lines) {
    if (looksLikeSecret(line)) continue;
    const clipped = clipWhy(line);
    if (clipped) return clipped;
  }
  if (lines.length > 0) return 'A lesson is applied on this step.';
  return '';
}

/**
 * One short "why" for a step, from fields `loadRun` already returned.
 * Empty when the row has nothing extra to say.
 *
 * Order, first match wins, so a poll that only changes status does not
 * invent a second sentence:
 * 1. Blocked or failed: the same sentence `blockedRunCopy` uses
 *    (schema repair, refused tool, tool budget, watchdog, Jira write,
 *    unknown worker).
 * 2. Waiting approval gate: the same sentence `awaitingReviewCopy` uses.
 * 3. Watchdog retry still in flight: `queued` or `running` with
 *    `attempt` greater than 0. The attempt column shows the same number.
 * 4. Lesson or memory citation stored on `step.input`.
 *
 * The lead pause is a run-level reason (`runWhy`), not a step reason.
 * Nothing here reads KVS or the worker log.
 *
 * @param {object|null|undefined} step
 * @returns {string}
 */
export function stepWhy(step) {
  if (!step || typeof step !== 'object') return '';
  const record = /** @type {Record<string, unknown>} */ (step);
  if (record.status === 'blocked' || record.status === 'failed') {
    return clipWhy(blockedReason(record));
  }
  if (record.workerType === 'approval' && record.status === 'waiting') {
    return clipWhy(gateSentence(record));
  }
  const attempt = record.attempt;
  if (
    Number.isInteger(attempt)
    && /** @type {number} */ (attempt) > 0
    && (record.status === 'running' || record.status === 'queued')
  ) {
    return `Retried automatically after it stalled (retry ${attempt}).`;
  }
  return lessonWhy(record);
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
 * The sentence the lead stored on `run.ledger.lastDecision.why`. The same
 * words go in the banner and on the run lozenge. The banner then adds the
 * reply commands; the hover text stops at the reason.
 *
 * @param {{ledger?: {lastDecision?: {why?: string}}}|null|undefined} run
 * @returns {string}
 */
function leadPauseReason(run) {
  const why = typeof run?.ledger?.lastDecision?.why === 'string'
    ? run.ledger.lastDecision.why.trim()
    : '';
  return why || 'Conductor paused this run and is waiting for you.';
}

/**
 * @param {{ledger?: {lastDecision?: {why?: string}}}|null|undefined} run
 * @returns {string}
 */
function leadPauseBody(run) {
  const action = 'To answer, comment "conductor continue" or "conductor stop" on this Epic, or move the Epic to In Progress (continue) or Done (stop).';
  return `${leadPauseReason(run)} ${action}`;
}

/**
 * Hover text for the run lozenge. Only the lead pause has a run-level
 * reason today. Blocked and failed runs keep their explanation on the
 * banner (`blockedRunCopy`), which already names the step.
 *
 * @param {{status?: string, ledger?: {lastDecision?: {why?: string}}}|null|undefined} run
 * @returns {string}
 */
export function runWhy(run) {
  if (!run || run.status !== 'awaiting-review') return '';
  return clipWhy(leadPauseReason(run));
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
  if (list.includes('steps')) labels.push('step limit');
  if (list.includes('model-calls')) labels.push('AI call limit');
  if (list.includes('wall-clock')) labels.push('time limit');
  if (labels.length === 0) return 'Over a limit.';
  if (labels.length === 1) return `Over the ${labels[0]}.`;
  if (labels.length === 2) return `Over the ${labels[0]} and the ${labels[1]}.`;
  return `Over the ${labels[0]}, the ${labels[1]}, and the ${labels[2]}.`;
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
  // "Longest chain" is the critical path: the dependency chain that
  // decides when the run can finish.
  const etaText = !hasEta
    ? 'Time left unknown'
    : remaining === 0
      ? 'Nothing left on the longest chain'
      : indexes.length > 0
        ? `About ${formatSpan(remaining)} left (longest chain: steps ${indexes.join(' → ')})`
        : `About ${formatSpan(remaining)} left`;
  const known = typeof outlook.over === 'boolean';
  const over = known && outlook.over === true;
  const tail = over ? `${etaText}. ${overClause(outlook.reasons)}` : `${etaText}.`;
  return {
    label: !known ? 'Run budget' : over ? 'Over budget' : 'Within budget',
    appearance: !known ? 'default' : over ? 'removed' : 'success',
    over,
    body: `${usedSteps} of ${maxSteps} steps · ${usedCalls} of ${maxCalls} AI calls · ${elapsed} of ${wall} used · ${tail}`,
  };
}

/**
 * The goal as the person wrote it, for the panel heading.
 *
 * A named run stores `[Conductor playbook name] <slug>` on its own line in
 * `run.goal` (see `src/memory/playbook.js`). That line is a label for
 * memory. The heading showed it after the Epic text. This copy of the
 * marker keeps the UI bundle free of the memory module.
 *
 * @param {unknown} goal
 * @returns {string}
 */
export function displayGoal(goal) {
  const text = typeof goal === 'string' ? goal : '';
  const at = text.indexOf('[Conductor playbook name]');
  return (at === -1 ? text : text.slice(0, at)).trim();
}

/**
 * Plain names for the step types a plan can hold. The store keeps the
 * short ids (`draft-spec`, `check-deps`). A judge or a Jira user reads the
 * phrase. The keys are the five workers and the two checklist skill packs
 * in `docs/freeze.md`. Anything else is printed as stored, so a new value
 * still shows up instead of vanishing.
 *
 * @type {Readonly<Record<string, string>>}
 */
const WORKER_LABELS = Object.freeze({
  research: 'Research',
  'draft-spec': 'Draft spec',
  'check-deps': 'Check dependencies',
  summarize: 'Summary',
  approval: 'Approval',
  'risk-review': 'Risk review',
  'test-plan': 'Test plan',
});

/**
 * @param {string|undefined} type a `workerType` or a skill name
 * @returns {string}
 */
export function workerLabel(type) {
  if (typeof type !== 'string' || !type.trim()) return 'Step';
  const key = type.trim();
  return Object.prototype.hasOwnProperty.call(WORKER_LABELS, key) ? WORKER_LABELS[key] : key;
}

/**
 * `step 2` or `steps 0, 1`.
 *
 * @param {unknown} indexes
 * @returns {string}
 */
export function stepList(indexes) {
  const list = (Array.isArray(indexes) ? indexes : []).filter((idx) => Number.isInteger(idx));
  if (list.length === 0) return '';
  return list.length === 1 ? `step ${list[0]}` : `steps ${list.join(', ')}`;
}

/**
 * Plain names for the six effect kinds. An effect is one Jira change the
 * app planned and then wrote through its queue. The last three only run
 * when a person undoes a run, so the label says so.
 *
 * @type {Readonly<Record<string, string>>}
 */
const EFFECT_KIND_LABELS = Object.freeze({
  createIssue: 'Create child issue',
  comment: 'Add comment',
  transition: 'Change status',
  closeIssue: 'Close issue (undo)',
  recordRemovedComment: 'Remove comment (undo)',
  restoreStatus: 'Restore status (undo)',
});

/**
 * @param {string|undefined} kind
 * @returns {string}
 */
export function effectKindLabel(kind) {
  if (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(EFFECT_KIND_LABELS, kind)) {
    return EFFECT_KIND_LABELS[kind];
  }
  return typeof kind === 'string' && kind.trim() ? kind.trim() : 'Jira change';
}

/**
 * One line for a row in the "Jira changes" list: what kind of change, and
 * where, using only fields already on the effect row and the steps this
 * load returned. The request key (a hash) is never printed.
 *
 * @param {{kind?: string, stepId?: string|null, payload?: any, result?: any}|null|undefined} effect
 * @param {Array<{stepId?: string, idx?: number}>|null|undefined} steps
 * @returns {string}
 */
export function effectRowCopy(effect, steps) {
  const label = effectKindLabel(effect?.kind);
  const list = Array.isArray(steps) ? steps : [];
  const step = effect?.stepId ? list.find((item) => item?.stepId === effect.stepId) : null;
  const issueKey = [effect?.result?.issueKey, effect?.payload?.issueKey]
    .find((value) => typeof value === 'string' && value.trim().length > 0);
  /** @type {string[]} */
  const where = [];
  if (step && Number.isInteger(step.idx)) where.push(`step ${step.idx}`);
  else if (effect && !effect.stepId) where.push('Epic');
  if (issueKey) where.push(issueKey.trim());
  return where.length > 0 ? `${label} · ${where.join(' · ')}` : label;
}

/**
 * @type {Readonly<Record<string, string>>}
 */
const MEMORY_TYPE_LABELS = Object.freeze({
  decision: 'Decision',
  lesson: 'Lesson',
  fact: 'Fact',
});

/**
 * One line for a memory saved by this run or on this Epic. Leading
 * `[Conductor …]` headers are markers the app reads back. They are not for
 * a person, so they are dropped from the start of the text.
 *
 * @param {{memType?: string, text?: string}|null|undefined} memory
 * @returns {string}
 */
export function memoryLine(memory) {
  const type = typeof memory?.memType === 'string'
    && Object.prototype.hasOwnProperty.call(MEMORY_TYPE_LABELS, memory.memType)
    ? MEMORY_TYPE_LABELS[memory.memType]
    : 'Note';
  const raw = typeof memory?.text === 'string' ? memory.text : '';
  const text = raw.replace(/^(\s*\[Conductor [^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim();
  return `${type}: ${text}`;
}

/**
 * @type {Readonly<Record<string, string>>}
 */
const LESSON_STATUS_LABELS = Object.freeze({
  proposed: 'Proposed',
  accepted: 'Accepted',
  rejected: 'Rejected',
  expired: 'Expired',
});

/**
 * @param {string|undefined} status
 * @returns {string}
 */
export function lessonStatusLabel(status) {
  if (typeof status === 'string' && Object.prototype.hasOwnProperty.call(LESSON_STATUS_LABELS, status)) {
    return LESSON_STATUS_LABELS[status];
  }
  return typeof status === 'string' && status.trim() ? status.trim() : 'Unknown';
}

/**
 * Calendar day in UTC, `2026-12-04`. The lesson window is stored as epoch
 * milliseconds, which a person cannot read. UTC keeps the output the same
 * on every machine that runs the tests.
 *
 * @param {unknown} ms
 * @returns {string}
 */
export function formatDay(ms) {
  if (!Number.isFinite(ms) || /** @type {number} */ (ms) <= 0) return '';
  return new Date(/** @type {number} */ (ms)).toISOString().slice(0, 10);
}

/**
 * @type {Readonly<Record<string, string>>}
 */
const LESSON_SCOPE_LABELS = Object.freeze({
  global: 'all projects',
  project: 'this project',
  epic: 'this Epic',
});

/**
 * The small print under one lesson: its id (plan citations name it), the
 * votes, the confidence, where it applies, and the dates it is valid.
 *
 * @param {{lessonId?: string, votes?: number, confidence?: number, scope?: string, validFrom?: number, validTo?: number}|null|undefined} lesson
 * @returns {string}
 */
export function lessonMetaLine(lesson) {
  const votes = Number.isFinite(lesson?.votes) ? /** @type {number} */ (lesson.votes) : 0;
  const confidence = Number.isFinite(lesson?.confidence)
    ? Number(lesson.confidence).toFixed(2)
    : '—';
  const scope = typeof lesson?.scope === 'string'
    && Object.prototype.hasOwnProperty.call(LESSON_SCOPE_LABELS, lesson.scope)
    ? LESSON_SCOPE_LABELS[lesson.scope]
    : (lesson?.scope || 'this project');
  const from = formatDay(lesson?.validFrom);
  const to = formatDay(lesson?.validTo);
  const window = from && to
    ? `valid ${from} to ${to}`
    : from
      ? `valid since ${from}`
      : '';
  const parts = [
    lesson?.lessonId || '',
    `${votes} ${Math.abs(votes) === 1 ? 'vote' : 'votes'}`,
    `confidence ${confidence}`,
    `applies to ${scope}`,
    window,
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * Replay result in plain words, from the structured fields `replayRun`
 * already returns (`changedSteps`, `effects[].verdict`,
 * `lessons.newer`). Replay is a dry run, so the copy always says nothing
 * was written. If the structured fields are missing, the resolver's own
 * `summary` sentence is used as is.
 *
 * @param {{summary?: string, changedSteps?: number[], effects?: Array<{verdict?: string}>, lessons?: {newer?: Array<{lessonId?: string}>}}|null|undefined} result
 * @returns {string}
 */
export function replaySummaryCopy(result) {
  if (!result || typeof result !== 'object') return '';
  if (!Array.isArray(result.changedSteps) || !Array.isArray(result.effects)) {
    return typeof result.summary === 'string' ? result.summary : '';
  }
  const changed = result.changedSteps.filter((idx) => Number.isInteger(idx));
  const skipped = result.effects.filter((effect) => effect?.verdict === 'already-applied-skipped').length;
  const newer = Array.isArray(result.lessons?.newer) ? result.lessons.newer.length : 0;
  const first = changed.length === 0
    ? 'Run against Jira as it is today, every step would produce the same result.'
    : `Run against Jira as it is today, ${stepList(changed)} would produce a different result.`;
  const second = `${skipped} Jira ${plural(skipped, 'change')} from this run already happened and would be skipped.`;
  const third = newer > 0
    ? ` ${newer} newer ${plural(newer, 'lesson')} would change the plan.`
    : '';
  return `${first} ${second}${third} Replay wrote nothing.`;
}
