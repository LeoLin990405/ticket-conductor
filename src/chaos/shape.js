/**
 * Shape of the chaos drill state on `run.budget.chaos` (see chaos/state.js).
 * No imports: the store's validation and `run/budget.js` read it too.
 *
 * @module chaos/shape
 */

/** Fault names the drill knows. @constant {ReadonlyArray<string>} */
export const CHAOS_FAULT_TYPES = Object.freeze(['kill-worker', 'duplicate-effect', 'jira-429']);

/** Most armed faults one run holds. A drill arms three. @constant {number} */
export const MAX_ARMED_FAULTS = 6;

/** Most fired faults one run keeps. @constant {number} */
export const MAX_FIRED_FAULTS = 12;

/**
 * @typedef {object} ArmedFault
 * @property {string} id
 * @property {'kill-worker'|'duplicate-effect'|'jira-429'} type
 * @property {string} [stepId]
 * @property {string} [requestKey]
 * @property {number} [retryAfterSeconds]
 */

/**
 * @typedef {object} FiredFault
 * @property {string} id
 * @property {'kill-worker'|'duplicate-effect'|'jira-429'} type
 * @property {string} key
 * @property {boolean} [healed]
 * @property {number} [writes]
 */

/**
 * @typedef {object} ChaosState
 * @property {number} injected
 * @property {number} healed
 * @property {number} duplicateWrites
 * @property {ArmedFault[]} armed
 * @property {FiredFault[]} fired
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function count(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 0 ? /** @type {number} */ (value) : 0;
}

/**
 * A string with at least one character. Shared by the other chaos modules.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
export function nonEmpty(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * One armed fault, or null when the stored shape is wrong.
 *
 * @param {unknown} value
 * @returns {ArmedFault|null}
 */
export function readArmedFault(value) {
  if (!isRecord(value) || !nonEmpty(value.id) || !CHAOS_FAULT_TYPES.includes(/** @type {any} */ (value.type))) return null;
  /** @type {ArmedFault} */
  const fault = { id: value.id, type: /** @type {any} */ (value.type) };
  if (nonEmpty(value.stepId)) fault.stepId = value.stepId;
  if (nonEmpty(value.requestKey)) fault.requestKey = value.requestKey;
  if (Number.isInteger(value.retryAfterSeconds)) fault.retryAfterSeconds = /** @type {number} */ (value.retryAfterSeconds);
  return fault;
}

/**
 * One fired fault, or null when the stored shape is wrong.
 *
 * @param {unknown} value
 * @returns {FiredFault|null}
 */
export function readFiredFault(value) {
  if (!isRecord(value) || !nonEmpty(value.id) || !CHAOS_FAULT_TYPES.includes(/** @type {any} */ (value.type)) || !nonEmpty(value.key)) return null;
  /** @type {FiredFault} */
  const fault = { id: value.id, type: /** @type {any} */ (value.type), key: value.key };
  if (value.healed === true) fault.healed = true;
  if (count(value.writes) > 0) fault.writes = count(value.writes);
  return fault;
}

/**
 * The drill state of a run budget. A missing or damaged object reads as
 * zeros and empty lists. The stored row is not changed.
 *
 * @param {unknown} budget
 * @returns {ChaosState}
 */
export function readChaosState(budget) {
  const chaos = isRecord(budget) && isRecord(budget.chaos) ? budget.chaos : {};
  const list = (/** @type {unknown} */ value, /** @type {(item: unknown) => any} */ read) => (
    Array.isArray(value) ? value.map(read).filter(Boolean) : []
  );
  return {
    injected: count(chaos.injected),
    healed: count(chaos.healed),
    duplicateWrites: count(chaos.duplicateWrites),
    armed: list(chaos.armed, readArmedFault),
    fired: list(chaos.fired, readFiredFault),
  };
}

/**
 * The object stored on `budget.chaos`. Empty lists are left off.
 *
 * @param {ChaosState} state
 * @returns {Record<string, unknown>}
 */
export function chaosValue(state) {
  /** @type {Record<string, unknown>} */
  const value = {
    injected: state.injected,
    healed: state.healed,
    duplicateWrites: state.duplicateWrites,
  };
  if (state.armed.length > 0) value.armed = state.armed.slice(-MAX_ARMED_FAULTS);
  if (state.fired.length > 0) value.fired = state.fired.slice(-MAX_FIRED_FAULTS);
  return value;
}

