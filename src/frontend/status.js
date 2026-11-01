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
  return status === 'running';
}

/**
 * @param {string|undefined} status
 * @returns {boolean}
 */
export function canRetry(status) {
  return status === 'failed' || status === 'blocked';
}
