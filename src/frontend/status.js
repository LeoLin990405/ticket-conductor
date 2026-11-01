/**
 * Display helpers for the Run panel. Kept free of UI Kit so tests can import
 * them without rendering.
 *
 * @module frontend/status
 */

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
