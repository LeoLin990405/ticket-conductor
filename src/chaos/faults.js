/**
 * Simulator and development fault injection (novelty #7, chaos mode).
 *
 * Three faults, each consumed once:
 * - `kill-worker` stops a step after it has started and before its effects
 *   are queued. The step stays `running`. The watchdog is what retries it.
 * - `duplicate-effect` pushes the same `effect-queue` message a second time.
 *   The applier still applies that request key once.
 * - `jira-429` makes the next Jira call in the effect applier return HTTP 429.
 *   The existing retry path treats 429 as retryable. This module does not
 *   change the retry delay.
 *
 * The schedule lives in this process only. It is not a Forge entity, not a
 * KVS key, and not a run attribute. A cold start forgets it. The panel
 * counters (injected, healed, duplicate writes) are a later slice.
 *
 * The gate is closed unless the caller passes an environment that is
 * explicitly the simulator or the Forge development environment:
 *
 * - `CONDUCTOR_FAULT_INJECTION=simulation` and `CONDUCTOR_SIMULATION=1`.
 *   The simulator sets both. A Forge install does not set `CONDUCTOR_SIMULATION`.
 * - `CONDUCTOR_FAULT_INJECTION=development` and `CONDUCTOR_APP_ENV=development`.
 *   Set those two Forge variables in development only, if a live demo needs
 *   the same switch. Do not set them in staging or production.
 *
 * `CONDUCTOR_APP_ENV=production` or `staging` closes the gate even when the
 * other variables are present. With the gate closed, `injectFault` stores
 * nothing and the three hooks return without changing the worker, the queue,
 * or the Jira client.
 *
 * @module chaos/faults
 */

/** Forge variable / simulator env. Value is `simulation` or `development`. */
export const FAULT_INJECTION_ENV = 'CONDUCTOR_FAULT_INJECTION';

/**
 * Set to `1` by the simulator only. Production code never sets this.
 * Required together with `CONDUCTOR_FAULT_INJECTION=simulation`.
 */
export const SIMULATION_ENV = 'CONDUCTOR_SIMULATION';

/**
 * Name of the Forge environment this install is running in.
 * Fault injection accepts only `development`. `production` and `staging`
 * force the gate closed.
 */
export const APP_ENV = 'CONDUCTOR_APP_ENV';

/** Fault names the dev-dispatch body and the tests may arm. */
export const FAULT_TYPES = Object.freeze([
  'kill-worker',
  'duplicate-effect',
  'jira-429',
]);

/**
 * One armed fault waiting for the matching hook.
 *
 * @typedef {object} ArmedFault
 * @property {string} id
 * @property {'kill-worker'|'duplicate-effect'|'jira-429'} type
 * @property {string} [stepId] Kill only this step. Omit to kill the next one.
 * @property {string} [requestKey] Duplicate or 429 only this effect. Omit for the next one.
 * @property {number} [retryAfterSeconds] `Retry-After` header on an injected 429. Default 1.
 */

/** @type {ArmedFault[]} */
let pending = [];

let sequence = 0;

/**
 * Drop every armed fault. Tests and the simulator call this when a world
 * closes so one scenario cannot leak into the next.
 *
 * @returns {void}
 */
export function resetFaultInjection() {
  pending = [];
}

/**
 * @param {Record<string, string|undefined>|null|undefined} env
 * @param {string} name
 * @returns {string}
 */
function readEnv(env, name) {
  if (!env || typeof env !== 'object') return '';
  const raw = env[name];
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * True only for the simulator or the development environment.
 *
 * Production and staging are refused first, before the mode is read, so a
 * copied variable cannot arm a fault there.
 *
 * @param {Record<string, string|undefined>} [env] Environment-like object.
 *   Defaults to `process.env`. Tests pass their own object and leave
 *   `process.env` alone.
 * @returns {boolean}
 */
export function isFaultInjectionEnabled(env = process.env) {
  const appEnv = readEnv(env, APP_ENV);
  if (appEnv === 'production' || appEnv === 'staging' || appEnv === 'prod') {
    return false;
  }
  const mode = readEnv(env, FAULT_INJECTION_ENV);
  if (mode === 'simulation') {
    const simulation = readEnv(env, SIMULATION_ENV);
    return simulation === '1' || simulation === 'true';
  }
  if (mode === 'development') {
    return appEnv === 'development';
  }
  return false;
}

/**
 * Arm one fault. A closed gate returns `{armed: false, reason: 'disabled'}`
 * and does not store the spec, including when the type is unknown. Callers
 * cannot probe the feature by its error text while the flag is off.
 *
 * @param {any} spec `{type, stepId?, requestKey?, retryAfterSeconds?}`
 * @param {Record<string, string|undefined>} [env]
 * @returns {{armed: false, reason: string}|{armed: true, id: string, type: string}}
 */
export function injectFault(spec, env = process.env) {
  if (!isFaultInjectionEnabled(env)) {
    return { armed: false, reason: 'disabled' };
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { armed: false, reason: 'invalid' };
  }
  const type = spec.type;
  if (!FAULT_TYPES.includes(type)) {
    return { armed: false, reason: 'unknown-type' };
  }
  sequence += 1;
  /** @type {ArmedFault} */
  const fault = {
    id: `fault-${sequence}`,
    type,
  };
  if (typeof spec.stepId === 'string' && spec.stepId.length > 0) {
    fault.stepId = spec.stepId;
  }
  if (typeof spec.requestKey === 'string' && spec.requestKey.length > 0) {
    fault.requestKey = spec.requestKey;
  }
  if (type === 'jira-429') {
    const retryAfter = spec.retryAfterSeconds;
    fault.retryAfterSeconds = Number.isInteger(retryAfter) && retryAfter >= 0 && retryAfter <= 60
      ? retryAfter
      : 1;
  }
  pending.push(fault);
  return { armed: true, id: fault.id, type };
}

/**
 * Remove the first fault of `type` that `match` accepts.
 * A closed gate returns null and leaves the queue alone.
 *
 * @param {'kill-worker'|'duplicate-effect'|'jira-429'} type
 * @param {Record<string, string|undefined>} env
 * @param {(fault: ArmedFault) => boolean} match
 * @returns {ArmedFault|null}
 */
function take(type, env, match) {
  if (!isFaultInjectionEnabled(env)) return null;
  const index = pending.findIndex((fault) => fault.type === type && match(fault));
  if (index < 0) return null;
  const [fault] = pending.splice(index, 1);
  return fault;
}

/**
 * The kill hook for one running step. The step worker calls this from
 * `ctx.faultCheckpoint` after the worker has started its own reads.
 *
 * @param {{stepId?: string}|null|undefined} step
 * @param {Record<string, string|undefined>} [env]
 * @returns {ArmedFault|null}
 */
export function takeKillWorker(step, env = process.env) {
  const stepId = step && typeof step.stepId === 'string' ? step.stepId : '';
  if (!stepId) return null;
  return take('kill-worker', env, (fault) => !fault.stepId || fault.stepId === stepId);
}

/**
 * The duplicate hook for one effect that was just pushed.
 * A fault with no `requestKey` matches the next effect. A fault that names
 * a key waits until that key is pushed.
 *
 * @param {string} requestKey
 * @param {Record<string, string|undefined>} [env]
 * @returns {ArmedFault|null}
 */
export function takeDuplicateEffect(requestKey, env = process.env) {
  if (typeof requestKey !== 'string' || requestKey.length === 0) return null;
  return take(
    'duplicate-effect',
    env,
    (fault) => !fault.requestKey || fault.requestKey === requestKey,
  );
}

/**
 * The 429 hook for one Jira call inside the effect applier.
 * Same matching rule as {@link takeDuplicateEffect}.
 *
 * @param {string} requestKey Effect being applied.
 * @param {Record<string, string|undefined>} [env]
 * @returns {ArmedFault|null}
 */
export function takeJira429(requestKey, env = process.env) {
  if (typeof requestKey !== 'string' || requestKey.length === 0) return null;
  return take(
    'jira-429',
    env,
    (fault) => !fault.requestKey || fault.requestKey === requestKey,
  );
}

/**
 * A `fetch` Response with status 429 and a `Retry-After` header.
 *
 * The effect applier already treats status 429 as retryable. The header is
 * recorded on the response so the fault looks like Jira's rate limit. The
 * applier's own backoff still chooses `delayInSeconds`.
 *
 * @param {number} retryAfterSeconds
 * @returns {Response}
 */
export function jira429Response(retryAfterSeconds) {
  const seconds = Number.isInteger(retryAfterSeconds) && retryAfterSeconds >= 0
    ? retryAfterSeconds
    : 1;
  return new Response(
    JSON.stringify({
      errorMessages: ['Fault injection returned a Jira 429.'],
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(seconds),
      },
    },
  );
}
