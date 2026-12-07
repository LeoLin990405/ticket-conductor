/**
 * Plain text for the replies an action gives when it finds nothing or
 * refuses the input.
 *
 * Judges, the Rovo agents and external MCP clients all read these replies.
 * A bare `{ ok: true, run: null }` or `run abc not found` does not say
 * why or what to try next. The text here says both.
 *
 * Reply keys do not change. Error text goes into the existing `error`
 * string, after the original sentence, so a caller that matched the old
 * message still matches. A success reply that found nothing gains one
 * string key, `message`. A saved plan and a found run carry `message` too:
 * the stored steps with any approval gate, and the status with the budget
 * line (dress rehearsal, development 5.46.0, shots 5 and 7). Success replies already carry keys beyond the
 * contract (`blastRadius`, `budgetReplan`), so a caller that reads only the
 * documented keys is unaffected.
 *
 * Nothing here reads storage or calls Jira.
 *
 * @module actions/replies
 */

/**
 * Which installation of the app served this call.
 *
 * The app is installed on one site for Jira and for Confluence. Each
 * installation has its own storage, and runs and memories live only in the
 * Jira one. Forge puts the installation ARI in the function context, for
 * example `ari:cloud:confluence::site/<cloudId>`. The watchdog reads the same
 * field to skip its Confluence pass.
 *
 * @param {Record<string, unknown>|undefined} payload
 * @param {Record<string, unknown>|undefined} context
 * @returns {'jira'|'confluence'|null} null when the context does not say.
 */
export function installationOf(payload, context) {
  const nested = payload?.context && typeof payload.context === 'object'
    ? /** @type {Record<string, unknown>} */ (payload.context).installContext
    : undefined;
  const raw = String(context?.installContext ?? nested ?? '');
  if (raw.includes(':confluence:')) return 'confluence';
  if (raw.includes(':jira:')) return 'jira';
  return null;
}

/** @constant {string} */
export const CONFLUENCE_INSTALL_NOTE =
  'This call reached the Confluence installation of Ticket Conductor. '
  + 'Each installation keeps its own storage, and runs and memories are stored only in the Jira installation, so this one has none. '
  + 'Call the tool from the Jira installation. In an MCP client, check that the tools come from the Jira installation: '
  + 'the admin switch "Expose tools to MCP-compatible apps" is set per installation.';

/** @constant {string} */
const OTHER_INSTALL_REASON =
  'This call reached a different installation of the app. On a site where it is installed for Jira and for Confluence, '
  + 'each installation keeps its own storage and runs live only in the Jira one. '
  + 'In an MCP client, check that the tools come from the Jira installation '
  + '(the admin switch "Expose tools to MCP-compatible apps" is set per installation)';

/**
 * Append a hint to an error's message, keeping the original sentence first.
 * The error object, its class and its `code` are unchanged.
 *
 * @template T
 * @param {T} error
 * @param {string} hint
 * @returns {T}
 */
export function withHint(error, hint) {
  if (!(error instanceof Error) || !hint) return error;
  const message = error.message || '';
  if (message.includes(hint)) return error;
  const joiner = /[.!?]$/.test(message) ? ' ' : '. ';
  error.message = message ? `${message}${joiner}${hint}` : hint;
  return error;
}

/**
 * @param {unknown} error
 * @returns {boolean} true for the store's `run <id> not found`.
 */
export function isRunNotFound(error) {
  return error instanceof Error
    && /** @type {any} */ (error).code === 'NOT_FOUND'
    && /** @type {any} */ (error).entityName === 'run';
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isValidationError(error) {
  return error instanceof Error
    && /** @type {any} */ (error).code === 'VALIDATION';
}

/**
 * Jira keys are upper case. A lower-case key never matches a stored run.
 *
 * @param {string} key
 * @returns {string} A sentence, or '' when the key is already upper case.
 */
function caseNote(key) {
  const upper = key.toUpperCase();
  return key && upper !== key ? ` Jira keys are upper case: try ${upper}.` : '';
}

/**
 * Number the reasons as one sentence each. Each reason is written with
 * its own capital letter: one may start with a key such as `tmg-1`, which
 * must not be changed.
 *
 * @param {string[]} reasons
 * @returns {string}
 */
function listReasons(reasons) {
  if (reasons.length === 1) return `Likely reason: ${reasons[0]}.`;
  return `Likely reasons: ${reasons.map((reason, index) => `(${index + 1}) ${reason}.`).join(' ')}`;
}

/**
 * `message` for `get-run-status` when no run matched.
 *
 * @param {{runId?: string, epicKey?: string, installation: 'jira'|'confluence'|null}} lookup
 * @returns {string}
 */
export function noRunMessage({ runId, epicKey, installation }) {
  const subject = runId
    ? `No Conductor run with runId ${runId}`
    : `No Conductor run found for Epic ${epicKey}`;
  if (installation === 'confluence') {
    return `${subject} here. ${CONFLUENCE_INSTALL_NOTE}`;
  }
  const where = installation === 'jira'
    ? 'in this Jira installation of the app'
    : 'in this installation of the app';
  /** @type {string[]} */
  const reasons = [];
  if (runId) {
    reasons.push('The runId is mistyped, or it was returned on another site');
    if (installation !== 'jira') reasons.push(OTHER_INSTALL_REASON);
    return `${subject} ${where}. ${listReasons(reasons)} `
      + 'Next: call get-run-status with the Epic key to find its latest run, or call plan-split to save a new plan.';
  }
  reasons.push('No plan has been saved for this Epic yet');
  if (installation !== 'jira') reasons.push(OTHER_INSTALL_REASON);
  reasons.push(`${epicKey} is not the Epic the run was planned on, for example a child issue or an issue in another project`);
  return `${subject} ${where}. ${listReasons(reasons)}${caseNote(epicKey || '')} `
    + 'Next: pass the Epic key the plan was saved on, or the runId that plan-split returned. '
    + 'To start one, call recall-memory, then plan-split, then dispatch-run.';
}

/**
 * `message` for `recall-memory` when nothing came back.
 *
 * @param {{projectKey: string, installation: 'jira'|'confluence'|null}} lookup
 * @returns {string}
 */
export function noMemoryMessage({ projectKey, installation }) {
  if (installation === 'confluence') {
    return `No stored memory for project ${projectKey} here. ${CONFLUENCE_INSTALL_NOTE} skillIndex is still valid.`;
  }
  return `No stored memory for project ${projectKey} matches this query. `
    + 'That is normal for a project with no recorded decisions: plan without memory, using skillIndex for workerType. '
    + 'Decisions and facts are returned; planner lessons count only after a person accepts them.'
    + caseNote(projectKey);
}

/**
 * `message` for a repeat `dispatch-run` on a run that already left
 * `planning`. Nothing was enqueued.
 *
 * @param {{runId: string, status: string}} run
 * @returns {string}
 */
export function alreadyStartedMessage({ runId, status }) {
  return `Run ${runId} was already started; its status is ${status}. `
    + 'dispatch-run starts a run only once, so nothing was enqueued again. '
    + 'Call get-run-status to follow it.';
}

/**
 * Hint for `run <id> not found` from dispatch, replay or fork.
 *
 * @param {'jira'|'confluence'|null} installation
 * @param {string} next What to do instead.
 * @returns {string}
 */
export function runNotFoundHint(installation, next) {
  if (installation === 'confluence') {
    return `No saved run has this runId here. ${CONFLUENCE_INSTALL_NOTE}`;
  }
  const reasons = ['The runId is mistyped, or it was returned on another site'];
  if (installation !== 'jira') reasons.push(OTHER_INSTALL_REASON);
  return `No saved run has this runId in this installation. ${listReasons(reasons)} Next: ${next}`;
}

/** Hints for required inputs, keyed by action and input name. */
export const REQUIRED_HINTS = Object.freeze({
  epicKey: 'Pass the Jira Epic key, such as PAY-1, or open the chat on the Epic.',
  goal: 'Pass the outcome the run should reach, in the person\'s words.',
  projectKey: 'Pass projectKey, or an epicKey with a project prefix such as PAY-1.',
  runId: 'Pass the runId that plan-split returned. get-run-status with the Epic key also returns it.',
  query: 'Pass the goal or the Epic summary; it is used to score memories.',
  text: 'Pass the decision, lesson, or fact to remember.',
  type: 'Use decision, lesson, or fact.',
  statusLookup: 'Pass runId (from plan-split), or epicKey (the Jira Epic key, such as PAY-1) for its latest run.',
});

/** Example `stepsJson` an agent can copy. @constant {string} */
export const STEPS_JSON_EXAMPLE =
  '[{"title":"Find related issues","workerType":"research","input":"issues that touch refunds","dependsOn":[]}]';

/**
 * Hint for a `plan-split` input that was refused. Every refusal happens
 * before the run is created, so the hint says nothing was stored.
 *
 * @param {string} message The original error message.
 * @returns {string}
 */
export function planRefusalHint(message) {
  const parts = [];
  if (/stepsJson (must be a JSON array|is not valid JSON)/.test(message)) {
    parts.push(`Send stepsJson as one JSON string, for example ${STEPS_JSON_EXAMPLE}.`);
  } else if (/1 to \d+ steps/.test(message)) {
    parts.push('Merge steps, or plan the rest in a later run.');
  } else if (/dependsOn|dependency cycle|plan graph/.test(message)) {
    parts.push('dependsOn lists other step indexes in this plan, starting at 0, with no cycle and not the step\'s own index.');
  }
  parts.push('No run was stored.');
  return parts.join(' ');
}

/**
 * Hint for a `fork-run` step index the recorder refused.
 *
 * @param {string} message
 * @returns {string}
 */
export function forkStepHint(message) {
  if (/stepIdx must be a non-negative integer/.test(message)) {
    return 'Use a step idx from get-run-status, such as 0. Nothing was forked.';
  }
  if (/is not a step on run/.test(message)) {
    return 'Pick an idx from the steps get-run-status returns. The summarize step cannot be forked. Nothing was forked.';
  }
  return '';
}

/**
 * Step indexes as words: "step 3", "steps 0 to 5", "steps 0, 2 and 4".
 *
 * @param {number[]} indexes
 * @returns {string}
 */
function stepIndexes(indexes) {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b);
  if (sorted.length === 1) return `step ${sorted[0]}`;
  const runOn = sorted.every((idx, at) => at === 0 || idx === sorted[at - 1] + 1);
  if (runOn && sorted.length > 2) return `steps ${sorted[0]} to ${sorted[sorted.length - 1]}`;
  return `steps ${sorted.slice(0, -1).join(', ')} and ${sorted[sorted.length - 1]}`;
}

/**
 * One sentence per approval gate: which steps wait for it and how a person
 * approves it. The gate is approved by moving its child issue to Done
 * (`approveGate`, called from the issue-updated trigger).
 *
 * Before, the agent listed the steps it had sent and left out the gate
 * `applyBlastGate` appended: the L4 reply named six steps, "all running in
 * parallel", with no "Approve blast radius" (dress rehearsal, development
 * 5.46.0). Steps waited for that gate the whole time.
 *
 * @param {Array<{idx: number, title?: string, workerType?: string, status?: string, dependsOn?: unknown[], childIssueKey?: string|null}>} steps
 * @returns {string[]}
 */
export function gateSentences(steps) {
  const list = Array.isArray(steps) ? steps : [];
  return list
    .filter((step) => step && step.workerType === 'approval' && Number.isInteger(step.idx))
    .map((gate) => {
      const waiting = list
        .filter((step) => Array.isArray(step.dependsOn) && step.dependsOn.some((dep) => Number(dep) === gate.idx))
        .map((step) => step.idx)
        .filter((idx) => Number.isInteger(idx));
      const name = `Step ${gate.idx} "${gate.title || 'Approve'}" is an approval gate`;
      if (gate.status === 'done') {
        return `${name} and is approved.`;
      }
      const words = waiting.length > 0 ? stepIndexes(waiting) : '';
      const holds = waiting.length === 0
        ? ''
        : ` ${words.charAt(0).toUpperCase()}${words.slice(1)} ${waiting.length === 1 ? 'waits' : 'wait'} for it.`;
      const how = gate.childIssueKey
        ? `Move ${gate.childIssueKey} to Done to approve.`
        : 'When the run starts, the gate gets its own child issue; move that issue to Done to approve.';
      return `${name}.${holds} ${how}`;
    });
}

/**
 * `message` for a stored plan: the step count as stored, and the gate.
 *
 * @param {{status: string, steps: Array<any>}} plan
 * @returns {string}
 */
export function planSavedMessage({ status, steps }) {
  const list = Array.isArray(steps) ? steps : [];
  const count = `${list.length} ${list.length === 1 ? 'step' : 'steps'}`;
  const head = status === 'planning'
    ? `Saved ${count}; the run has not started. List the steps from this result, not the ones you sent.`
    : `Saved ${count}; the run status is ${status}.`;
  return [head, ...gateSentences(list)].join(' ');
}

/**
 * `message` for a found run in `get-run-status`: the status, the budget
 * line the panel badge shows, and how to approve a waiting gate.
 *
 * Before, the reply had the status and a step table only; the caps, the
 * longest chain and the time left were in nested fields the agent did not
 * relay (shot 7, dress rehearsal, development 5.46.0).
 *
 * @param {{status: string, budgetLabel: string, budgetBody: string, steps: Array<any>}} input
 * @returns {string}
 */
export function runStatusMessage({ status, budgetLabel, budgetBody, steps }) {
  const gates = gateSentences(steps);
  return [`Run status: ${status}.`, `${budgetLabel}: ${budgetBody}`, ...gates].join(' ');
}
