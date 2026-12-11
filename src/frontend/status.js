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
    ? brief.allowedTools.map((tool) => toolLabel(tool)).join(', ')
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
    `Limits: ${toolCalls} Jira ${plural(toolCalls, 'lookup')}, ${outputSize(outputBytes)} of output, ${repairs} automatic ${plural(repairs, 'fix')}`,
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
 * Plain names for the Jira tools a step brief can allow. The brief stores
 * the function names the worker calls (`searchIssues`). A judge reads what
 * the tool does. The keys are the tools the skill packs in `skills/*.md`
 * list. Anything else is printed as stored.
 *
 * @type {Readonly<Record<string, string>>}
 */
const TOOL_LABELS = Object.freeze({
  searchIssues: 'Jira search',
  getIssueLinks: 'issue links',
  getIssueText: 'read an issue',
});

/**
 * @param {unknown} tool
 * @returns {string}
 */
export function toolLabel(tool) {
  if (typeof tool !== 'string' || !tool.trim()) return 'a Jira tool';
  const key = tool.trim();
  return Object.prototype.hasOwnProperty.call(TOOL_LABELS, key) ? TOOL_LABELS[key] : key;
}

/**
 * `2 KB`, `512 bytes`. The brief stores a byte cap; 2048 reads better as
 * 2 KB. Rounded to a whole KB, which is all the limit line needs.
 *
 * @param {number} bytes
 * @returns {string}
 */
function outputSize(bytes) {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} ${plural(value, 'byte')}`;
}

/**
 * Empty panel: this Epic has no run yet.
 *
 * The words follow what a judge sees in Jira and Rovo: the agent is
 * "Ticket Conductor" in the Ask Rovo agent picker, the starter chip is
 * "Plan and run this Epic", and the two confirmation cards are titled
 * "Plan split" and "Dispatch run" (the action names in `manifest.yml`). An
 * Epic with no run does not poll, so it points at Refresh.
 *
 * It names Ask Rovo, not the issue's Agents menu: the Agents menu opens an
 * autonomous session that plans by itself (docs/DEVPOST.md, Try it, step
 * 3). The last two sentences are for a site without Rovo. On 2026-12-10 a
 * production install on such a site showed this panel with no Ask Rovo
 * button and no Agents menu, and the old text sent the reader to a menu
 * that was not there.
 *
 * @returns {{header: string, description: string}}
 */
export function emptyRunCopy() {
  return {
    header: 'Nothing planned for this Epic yet',
    description: 'To start, click Ask Rovo, pick Ticket Conductor in the agent picker, and choose "Plan and run this Epic". It shows a plan first. Confirm the Plan split card to save it and the Dispatch run card to start it. Nothing is created in Jira before Dispatch run. Then press Refresh to follow the steps here. No Ask Rovo button, or no Ticket Conductor in the picker? This site does not have Rovo yet: a site admin can turn it on, or install the app on a site that has Rovo.',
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
    // The validator detail (`$.notes must be an array`) is a JSON path.
    // It stays on `step.error.details`; the panel says what it means.
    return 'Its result was not in the expected shape, even after one automatic fix.';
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
    return 'It ran past its time limit on every try, so Ticket Conductor stopped retrying it.';
  }
  if (error.code === 'EFFECT_APPLY_FAILED') {
    return 'A Jira write for this step did not go through.';
  }
  if (error.code === 'UNKNOWN_WORKER_TYPE') {
    return 'This step asks for a step type Ticket Conductor does not have.';
  }
  if (step.status === 'failed') {
    return FAILED_NO_RETRIES;
  }
  return 'It stopped before it could finish.';
}

/** Default reason for a failed step. The banner folds it into its lead. */
const FAILED_NO_RETRIES = 'It failed and has no automatic retries left.';

/**
 * Lead sentence of the blocked-run banner. A failed step reads "<name>
 * failed." and a blocked one "<name> is blocked.", so the status is never
 * an adjective after "is". When the reason is only the default failed
 * sentence, it joins the lead so "failed" is said once.
 *
 * @param {object} step
 * @returns {string}
 */
function stoppedSentence(step) {
  const name = stepName(step);
  const reason = blockedReason(step);
  if (step.status !== 'failed') return `${name} is blocked. ${reason}`;
  if (reason === FAILED_NO_RETRIES) return `${name} failed and has no automatic retries left.`;
  return `${name} failed. ${reason}`;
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
 * Where a lesson or memory applies, in the words the Lessons tab uses.
 *
 * @type {Readonly<Record<string, string>>}
 */
const CITATION_SCOPES = Object.freeze({
  global: 'all projects',
  project: 'this project',
  epic: 'this Epic',
});

/**
 * A stored citation, without the internal id and the score.
 *
 * `lessonCitation` and `applyMemoriesToPlan` store
 * `Lesson <memId> (confidence 0.80, scope project): <how>` and
 * `Memory <memId> (confidence 0.50, scope project): <text>`. The memId is a
 * storage id and the confidence is a ranking number; neither helps a
 * person. The panel shows `Past lesson (this project): <how>` instead. The
 * stored text, the Epic comment, and the plan citation are unchanged. A
 * line in any other shape is returned as it is.
 *
 * @param {unknown} line
 * @returns {string}
 */
export function citationDisplay(line) {
  const text = typeof line === 'string' ? line.trim() : '';
  const full = /^(Lesson|Memory)\s+\S+\s+\(confidence [^,)]*,\s*scope ([^)]*)\):\s*/.exec(text);
  if (full) {
    const kind = full[1] === 'Lesson' ? 'Past lesson' : 'Saved memory';
    const scopeKey = full[2].trim();
    const scope = Object.prototype.hasOwnProperty.call(CITATION_SCOPES, scopeKey)
      ? CITATION_SCOPES[scopeKey]
      : scopeKey;
    return `${kind} (${scope}): ${text.slice(full[0].length)}`;
  }
  // The note `applyMemoriesToPlan` stores for a memory a plan reused:
  // 'applied memory <memId> (confidence 0.75, scope project) by adding it
  // as a constraint on "Draft the refund API"'.
  const applied = /^applied memory\s+\S+\s+\(confidence [^,)]*,\s*scope ([^)]*)\)\s*(?:by adding it as\s+)?/i.exec(text);
  if (applied) {
    const scopeKey = applied[1].trim();
    const scope = Object.prototype.hasOwnProperty.call(CITATION_SCOPES, scopeKey)
      ? CITATION_SCOPES[scopeKey]
      : scopeKey;
    const rest = text.slice(applied[0].length).trim();
    return rest ? `Saved memory (${scope}), added as ${rest}` : `Saved memory (${scope})`;
  }
  const short = /^(Lesson|Memory)\s+[^\s:]+:\s*/.exec(text);
  if (short) {
    const kind = short[1] === 'Lesson' ? 'Past lesson' : 'Saved memory';
    return `${kind}: ${text.slice(short[0].length)}`;
  }
  return text;
}

/**
 * @param {Record<string, unknown>} step
 * @returns {string}
 */
function lessonWhy(step) {
  const lines = citationLines(step);
  for (const line of lines) {
    if (looksLikeSecret(line)) continue;
    const clipped = clipWhy(citationDisplay(line));
    if (clipped) return clipped;
  }
  if (lines.length > 0) return 'A lesson is applied on this step.';
  return '';
}

/** Hover text for a step of a plan that is saved but not dispatched. */
const PLANNING_WHY = 'Starts after you confirm the Dispatch run card in Rovo.';

/**
 * One short "why" for a step, from fields `loadRun` already returned.
 * Empty when the row has nothing extra to say.
 *
 * `runStatus` is optional. The panel passes it so a step of a plan that is
 * still `planning` says what starts it. `poll.js` calls this with the step
 * only, and that output does not change.
 *
 * Order, first match wins, so a poll that only changes status does not
 * invent a second sentence:
 * 1. Blocked or failed: the same sentence `blockedRunCopy` uses
 *    (schema repair, refused tool, tool budget, watchdog, Jira write,
 *    unknown worker).
 * 2. Waiting approval gate: the same sentence `awaitingReviewCopy` uses.
 * 3. Retry still in flight: `queued` or `running` with `attempt`
 *    greater than 0. The attempt column shows the same number.
 * 4. Lesson or memory citation stored on `step.input`, without its id.
 * 5. A `queued` step of a `planning` run: what starts it.
 *
 * The lead pause is a run-level reason (`runWhy`), not a step reason.
 * Nothing here reads KVS or the worker log.
 *
 * @param {object|null|undefined} step
 * @param {string} [runStatus]
 * @returns {string}
 */
export function stepWhy(step, runStatus) {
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
    // The watchdog and the Retry step button both raise `attempt`, and the
    // row does not say which one did, so the sentence names neither. A
    // queued retry has not started yet, so it does not say "running".
    return record.status === 'running'
      ? `Running again (retry ${attempt}).`
      : `Queued to run again (retry ${attempt}).`;
  }
  const lesson = lessonWhy(record);
  if (lesson) return lesson;
  if (runStatus === 'planning' && record.status === 'queued') return PLANNING_WHY;
  return '';
}

/**
 * Lozenge for one step row. A step of a plan that is saved but not
 * dispatched is stored as `queued`, which reads as "about to start". It is
 * not: nothing runs until the Dispatch run card is confirmed. Those rows
 * read "Not started". Every other case is `statusLozenge`.
 *
 * @param {string|undefined} status the step status
 * @param {string|undefined} runStatus the run status
 * @returns {{appearance: 'default'|'inprogress'|'moved'|'new'|'removed'|'success', label: string}}
 */
export function stepLozenge(status, runStatus) {
  if (runStatus === 'planning' && status === 'queued') {
    return { appearance: 'default', label: 'Not started' };
  }
  return statusLozenge(status);
}

/**
 * What Retry step does, in one sentence a judge can trust. The resolver
 * `retryStep` puts the step back on the queue with `attempt + 1`. Each Jira
 * change has a request key that does not include the attempt
 * (`src/effects/requestKey.js`), so a change the step already made is
 * skipped on the retry.
 */
const RETRY_EXPLAINER = 'Retry step runs it again from the start. Jira changes it already made are not made a second time.';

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
      body: 'The run stopped before a step reported why. Ask Ticket Conductor to "Show the status of this run", then press Refresh.',
    };
  }
  const where = step.childIssueKey ? ` Its child issue is ${step.childIssueKey}.` : '';
  const extra = stopped.length > 1
    ? ` ${stopped.length - 1} more ${stopped.length === 2 ? 'step is' : 'steps are'} also stopped.`
    : '';
  return {
    title,
    body: `${stoppedSentence(step)}${where} ${RETRY_EXPLAINER}${extra}`,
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
  return why || 'Ticket Conductor paused this run and is waiting for you.';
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
    // "planned steps": the budget counts the plan's steps, not the final
    // summary step, while the progress line above lists every step.
    body: `${usedSteps} of ${maxSteps} planned steps · ${usedCalls} of ${maxCalls} AI calls · ${elapsed} of ${wall} used · ${tail}`,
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
 * Memory tab, "Reused by this plan": one memory the plan reused, as a
 * person reads it. It names the kind, where it applies, the step it
 * constrains, and the memory's own text:
 * 'Decision (this project), added as a constraint on "Draft the refund
 * API": Refunds are idempotent on the payment id. …'
 *
 * The stored note (`how`) starts "applied memory <memId> (confidence …,
 * scope …)". The panel printed it as stored, so the tab showed a 36
 * character storage id and no decision text (seen live on development
 * 5.54.0, 2026-12-08, run 52a73630). The stored note is unchanged. A note
 * without the memory text falls back to {@link citationDisplay}.
 *
 * @param {{memType?: string, text?: string, scope?: string, how?: string, citation?: string}|null|undefined} item
 * @returns {string}
 */
export function appliedMemoryLine(item) {
  const how = typeof item?.how === 'string' && item.how.trim()
    ? item.how.trim()
    : (typeof item?.citation === 'string' ? item.citation.trim() : '');
  const raw = typeof item?.text === 'string' ? item.text : '';
  const text = raw.replace(/^(\s*\[Conductor [^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim();
  if (!text) return citationDisplay(how);
  const kind = typeof item?.memType === 'string'
    && Object.prototype.hasOwnProperty.call(MEMORY_TYPE_LABELS, item.memType)
    ? MEMORY_TYPE_LABELS[item.memType]
    : 'Saved memory';
  const scopeKey = typeof item?.scope === 'string' && item.scope
    ? item.scope
    : ((/scope ([^)]+)\)/.exec(how) || [])[1] || '').trim();
  const scope = Object.prototype.hasOwnProperty.call(CITATION_SCOPES, scopeKey)
    ? CITATION_SCOPES[scopeKey]
    : (scopeKey || 'this project');
  const target = (/constraint on "(.+)"\s*$/.exec(how) || [])[1];
  const clipped = text.length > 240 ? `${text.slice(0, 239).trimEnd()}…` : text;
  return target
    ? `${kind} (${scope}), added as a constraint on "${target}": ${clipped}`
    : `${kind} (${scope}): ${clipped}`;
}

/**
 * Memory tab, "Saved by this run", when nothing is saved. Only decisions
 * become memory rows, and with the model off no step reports one, so a
 * judge's finished run shows this every time (live check, 2026-12-04).
 * The second sentence names the `record-decision` action by its card
 * title in `manifest.yml`. The words stay true with the model on, where a
 * run that decided nothing also lands here.
 *
 * @returns {string}
 */
export function emptyMemoryCopy() {
  return 'Nothing saved yet. Without an AI model a run saves no decisions by itself; to keep one for the next plan, ask Ticket Conductor in Rovo to record a decision and confirm the Record decision card.';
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
 * Where each lesson status sorts in the Lessons tab, first to last.
 *
 * @type {Readonly<Record<string, number>>}
 */
const LESSON_STATUS_ORDER = Object.freeze({
  proposed: 0,
  accepted: 1,
  expired: 2,
  rejected: 3,
});

/**
 * The Lessons tab order: Proposed first (they wait for a person), then
 * Accepted (they change plans), then Expired and Rejected. Inside each
 * status the newest version comes first, as before.
 *
 * Newest first alone put every lesson a person had just rejected at the
 * top: a reject writes a new version (`rejectLesson` in
 * `src/memory/lessons.js`), so its `validFrom` is the time of the click.
 * Rejecting the twelve old "watchdog retry" lessons on PAY would have
 * pushed the lesson to accept in shot 12 below them. An unknown status
 * sorts after Rejected. The input is not changed.
 *
 * @template {{status?: string, validFrom?: number}} T
 * @param {T[]|null|undefined} lessons
 * @returns {T[]}
 */
export function lessonDisplayOrder(lessons) {
  const rank = (lesson) => {
    const status = lesson?.status;
    return typeof status === 'string' && Object.prototype.hasOwnProperty.call(LESSON_STATUS_ORDER, status)
      ? LESSON_STATUS_ORDER[status]
      : Object.keys(LESSON_STATUS_ORDER).length;
  };
  const time = (lesson) => (Number.isFinite(lesson?.validFrom) ? Number(lesson.validFrom) : 0);
  return (Array.isArray(lessons) ? [...lessons] : [])
    .sort((left, right) => rank(left) - rank(right) || time(right) - time(left));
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
 * The small print under one lesson: the votes, the confidence, where it
 * applies, and the dates it is valid. The lesson id is a storage id. The
 * panel shows citations without it (`citationDisplay`), so it is not
 * printed here either.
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

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function clipTo(text, max) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 3)}...`;
}

/**
 * The newer lessons a replay found, by what they say. `replayRun` returns
 * `lessons.newer` as `{lessonId, summary, ...}`. The id is a storage id, so
 * the line quotes the summary. Empty when there are none.
 *
 * @param {{lessons?: {newer?: Array<{lessonId?: string, summary?: string}>}}|null|undefined} result
 * @returns {string}
 */
export function replayNewerLessonsCopy(result) {
  const newer = Array.isArray(result?.lessons?.newer) ? result.lessons.newer : [];
  if (newer.length === 0) return '';
  const quoted = newer.map((lesson) => {
    const summary = typeof lesson?.summary === 'string' && lesson.summary.trim()
      ? lesson.summary
      : 'a lesson with no text';
    return `"${clipTo(summary, 80).replaceAll('"', "'")}"`;
  });
  return `Newer lessons that would change the plan: ${quoted.join('; ')}.`;
}

/**
 * Issue key a comment effect landed on: the applier's result first, then
 * the payload. Both are on the effect row this load already returned.
 *
 * @param {any} effect
 * @returns {string}
 */
function effectIssueKey(effect) {
  const key = [effect?.result?.issueKey, effect?.payload?.issueKey]
    .find((value) => typeof value === 'string' && value.trim().length > 0);
  return key ? key.trim() : '';
}

/**
 * `PAY-2, PAY-3, and PAY-4`.
 *
 * @param {string[]} items
 * @returns {string}
 */
function listPhrase(items) {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * The banner for a run that is saved but not started, or that finished.
 * Running, paused, and stopped runs have their own banners
 * (`blockedRunCopy`, `awaitingReviewCopy`), so this returns null for them.
 *
 * Planning: `plan-split` saved the plan and no child issue exists yet.
 * When a past lesson changed the plan, `plan-split` has already posted one
 * comment on the Epic, and the card below counts it ("has made 1
 * comment"); the banner says so too instead of "Nothing has been created"
 * (dress rehearsal 2026-12-07, shot 13). The panel does not poll a
 * planning run (`poll.js`), so the copy says to press Refresh after the
 * Dispatch run card.
 *
 * Done: which child issues this run made (from `step.childIssueKey`), and
 * how many comments the run left on the Epic (applied comment effects whose
 * issue is the Epic). Each step's result is a comment on its own child
 * issue. A fork's copied steps keep the earlier run's child issues; they
 * are named apart (`copied`, from `planRowContext`) so the banner does not
 * count them as made. All of it comes from rows this load already returned.
 *
 * @param {{run?: {status?: string, epicKey?: string}, steps?: Array<object>, effects?: Array<object>, copied?: Set<number>}|null|undefined} detail
 * @returns {{appearance: 'information'|'success', title: string, body: string}|null}
 */
export function runStageCopy(detail) {
  const run = detail?.run;
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const effects = Array.isArray(detail?.effects) ? detail.effects : [];
  const epicKey = typeof run?.epicKey === 'string' ? run.epicKey : '';
  const appliedEpicComments = epicKey
    ? effects.filter((effect) => effect?.kind === 'comment'
      && effect?.status === 'applied'
      && effectIssueKey(effect) === epicKey).length
    : 0;
  if (run?.status === 'planning') {
    const count = steps.length;
    const planned = count > 0 ? `${count} ${plural(count, 'step')}` : 'The plan';
    const applied = effects.filter((effect) => effect?.status === 'applied').length;
    let written = 'Nothing has been created in Jira yet.';
    if (applied > 0 && applied === appliedEpicComments) {
      written = `No child issues have been created yet. The only change in Jira so far is ${applied === 1 ? 'one comment' : `${applied} comments`} on this Epic about the plan.`;
    } else if (applied > 0) {
      written = `No child issues have been created yet. ${applied} ${plural(applied, 'change')} ${applied === 1 ? 'was' : 'were'} already written to Jira.`;
    }
    return {
      appearance: 'information',
      title: 'Plan saved, not started',
      body: `${planned} saved. ${written} Check the preview below, then confirm the Dispatch run card in Rovo (or ask Ticket Conductor to start the run). Press Refresh after you confirm. For about 30 seconds after each Refresh the panel checks by itself whether the run has started.`,
    };
  }
  if (run?.status === 'done') {
    const copiedIdx = detail?.copied instanceof Set ? detail.copied : new Set();
    const keys = [];
    const copiedKeys = [];
    for (const step of steps) {
      const key = typeof step?.childIssueKey === 'string' ? step.childIssueKey.trim() : '';
      if (!key) continue;
      const into = copiedIdx.has(step?.idx) ? copiedKeys : keys;
      if (!keys.includes(key) && !copiedKeys.includes(key)) into.push(key);
    }
    // An approval issue gets no result comment: a person moved it to Done.
    const ran = steps.filter((step) => !copiedIdx.has(step?.idx));
    const fork = copiedKeys.length > 0;
    let each = 'Each step';
    if (fork) each = 'Each step that ran';
    if (ran.some((step) => step?.workerType === 'approval')) each = `${each} except the approval`;
    const made = keys.length === 0
      ? `No ${fork ? 'new ' : ''}child issues were made.`
      : `${keys.length} ${fork ? 'new ' : ''}child ${plural(keys.length, 'issue')} ${keys.length === 1 ? 'was' : 'were'} made: ${listPhrase(keys)}. ${each} wrote its result as a comment on its own child issue. Open them from the Steps table.`;
    const copiedLine = fork
      ? ` The copied steps kept the earlier run's child ${plural(copiedKeys.length, 'issue')}: ${listPhrase(copiedKeys)}.`
      : '';
    const epicLine = appliedEpicComments > 0
      ? ` Ticket Conductor also added ${appliedEpicComments} ${plural(appliedEpicComments, 'comment')} to this Epic with the run report.`
      : '';
    return {
      appearance: 'success',
      title: 'Run finished',
      body: `${made}${copiedLine}${epicLine}`,
    };
  }
  return null;
}

/**
 * One line of step counts for a run that has started: `2 of 5 steps done ·
 * 1 running · 2 waiting for earlier steps`. Zero counts are left out. Empty
 * for a planning run, which has its own banner, and for a run with no
 * steps.
 *
 * @param {Array<{status?: string}>|null|undefined} steps
 * @param {string|undefined} runStatus
 * @returns {string}
 */
export function runProgressCopy(steps, runStatus) {
  const all = Array.isArray(steps) ? steps : [];
  if (all.length === 0 || runStatus === 'planning') return '';
  // The final summary step is not a planned step. Counting it here gave
  // "3 of 3 steps done" right above the budget line's "2 of 8 steps" (seen
  // live, run 5da72441). It gets its own short clause instead.
  const summary = all.find((step) => step?.workerType === 'summarize');
  const list = all.filter((step) => step !== summary);
  /** @param {string[]} statuses */
  const count = (statuses) => list.filter((step) => statuses.includes(step?.status)).length;
  const done = count(['done']);
  const noun = summary ? 'planned step' : 'step';
  const parts = [`${done} of ${list.length} ${plural(list.length, noun)} done`];
  const running = count(['running']);
  const queued = count(['queued']);
  // A gate whose own inputs are done waits for a person, not for earlier
  // steps. Counting it as "waiting for earlier steps" contradicted the
  // plan row right below ("waits for a person to move PAY-5 to Done").
  const doneIdx = new Set(list.filter((step) => step?.status === 'done').map((step) => step.idx));
  const forApproval = list.filter((step) => step?.workerType === 'approval'
    && step?.status === 'waiting'
    && (Array.isArray(step.dependsOn) ? step.dependsOn : []).every((dep) => doneIdx.has(dep))).length;
  const waiting = count(['waiting']) - forApproval;
  const stopped = count(['blocked', 'failed']);
  if (running > 0) parts.push(`${running} running`);
  if (queued > 0) parts.push(`${queued} about to start`);
  if (forApproval > 0) parts.push(`${forApproval} waiting for approval`);
  if (waiting > 0) parts.push(`${waiting} waiting for earlier steps`);
  if (stopped > 0) parts.push(`${stopped} stopped`);
  if (summary) parts.push(summaryClause(summary.status, done === list.length));
  return parts.join(' · ');
}

/**
 * The summary step's clause. A queued summary with every planned step done
 * is next in line, so it reads "about to start", the words a queued step
 * gets above. The state machine marks the run done and then queues the
 * summary, so the panel sees this between the two. It read "summary waits
 * for the steps" there (seen live on 2026-12-08, run 52cf7743).
 *
 * @param {string|undefined} status
 * @param {boolean} plannedDone Every planned step is done.
 * @returns {string}
 */
function summaryClause(status, plannedDone) {
  if (status === 'queued' && plannedDone) return 'summary about to start';
  return SUMMARY_CLAUSE[status] || 'summary waits for the steps';
}

/**
 * The summary step's clause in {@link runProgressCopy}, by status.
 *
 * @constant {Readonly<Record<string, string>>}
 */
const SUMMARY_CLAUSE = Object.freeze({
  done: 'summary done',
  running: 'summary running',
  failed: 'summary stopped',
  blocked: 'summary stopped',
});

/**
 * A note for a run made by Fork run. `forkRun` stores `forkedFromRunId`
 * and `forkedFromStepIdx` on the new run. Copied steps stay done and keep
 * their child issue; the steps that depend on the fork step run again, and
 * the fork step too when it got new input. The original run is not
 * changed. Null for a run that is not a fork.
 *
 * @param {{forkedFromRunId?: string, forkedFromStepIdx?: number}|null|undefined} run
 * @returns {{title: string, body: string}|null}
 */
export function forkedRunCopy(run) {
  if (!run || typeof run.forkedFromRunId !== 'string' || !run.forkedFromRunId) return null;
  const idx = Number.isInteger(run.forkedFromStepIdx) ? run.forkedFromStepIdx : null;
  const from = idx === null ? 'from one of its steps' : `from step ${idx}`;
  const rerun = idx === null
    ? 'The steps after the fork point run again.'
    : `The steps that depend on step ${idx} run again, and so does step ${idx} if it was given new input.`;
  return {
    title: 'This run is a fork',
    body: `It was copied from an earlier run on this Epic, starting ${from}. ${rerun} Copied steps keep their results and their child issues, and their Jira changes are not made again. The earlier run is unchanged. To open it, use "Runs on this Epic" on the Timeline tab.`,
  };
}

/**
 * Checks the Fork run step field before the panel calls `forkRun`. Step
 * numbers are the ones the plan shows. The final summary step cannot be
 * forked (`forkRun` rejects it), so it is refused here with the same
 * reason in plain words.
 *
 * @param {unknown} text what the person typed
 * @param {Array<{idx?: number, workerType?: string}>|null|undefined} steps
 * @returns {{ok: true, stepIdx: number}|{ok: false, error: string}}
 */
export function parseForkStep(text, steps) {
  const raw = typeof text === 'string' ? text.trim() : String(text ?? '').trim();
  const list = Array.isArray(steps) ? steps : [];
  const forkable = list
    .filter((step) => Number.isInteger(step?.idx) && step.workerType !== 'summarize')
    .map((step) => /** @type {number} */ (step.idx))
    .sort((a, b) => a - b);
  const hint = forkable.length > 0 ? ` Use one of: ${forkable.join(', ')}.` : '';
  if (!/^\d+$/.test(raw)) {
    return { ok: false, error: `Type a step number from the plan.${hint}` };
  }
  const stepIdx = Number(raw);
  if (!forkable.includes(stepIdx)) {
    const summary = list.some((step) => step?.idx === stepIdx && step?.workerType === 'summarize');
    return {
      ok: false,
      error: summary
        ? `Step ${stepIdx} is the final summary, which cannot be forked.${hint}`
        : `This run has no step ${stepIdx}.${hint}`,
    };
  }
  return { ok: true, stepIdx };
}

/**
 * `2026-12-04 14:05 UTC`. UTC so every judge and every test machine reads
 * the same text.
 *
 * @param {unknown} ms
 * @returns {string}
 */
export function formatWhen(ms) {
  if (!Number.isFinite(ms) || /** @type {number} */ (ms) <= 0) return '';
  const iso = new Date(/** @type {number} */ (ms)).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * Button label for one run in the "Runs on this Epic" list, from the row
 * `getRunsForIssue` returns (`createdAt`, `status`). The run id is not
 * shown.
 *
 * @param {{createdAt?: number, status?: string}|null|undefined} run
 * @param {number} position 0 for the newest run
 * @returns {string}
 */
export function runChoiceLabel(run, position) {
  const when = formatWhen(run?.createdAt);
  const label = statusLozenge(run?.status).label;
  const newest = position === 0 ? 'Newest · ' : '';
  return `${newest}${when || 'Run'} · ${label}`;
}

/**
 * The note after Retry step succeeds. The run may still be stopped right
 * after the retry, and the panel does not poll a stopped run, so the
 * sentence points at Refresh instead of promising a live update.
 *
 * @param {{idx?: number, title?: string}|null|undefined} step
 * @returns {string}
 */
export function retryNoticeCopy(step) {
  return `${stepName(step)} is queued to run again. Press Refresh in a minute to see how it went.`;
}
