/**
 * Poll schedule for the Run panel.
 *
 * The panel already loads a run with two resolver calls, `getRunsForIssue`
 * and `getRun`. Each of those reads Forge KVS. A fixed 5 second interval
 * keeps reading after the run is finished, and it never starts if the first
 * load was not already `running`. This module decides the next wait, and
 * nothing else: it does not call the resolver and it does not write.
 *
 * Active means `running` or `awaiting-review` (`isRunning`). Those keep
 * polling so a step change, and a person's reply, show up without Refresh.
 * `planning` does not poll. The plan is waiting for a person to confirm it,
 * and Refresh is the button that loads the dispatched run. After that load
 * the status is `running` and polling starts. Terminal statuses (`done`,
 * `blocked`, `failed`) and an Epic with no run stop the timer.
 *
 * While the snapshot keeps changing, the wait stays at {@link POLL_MIN_MS}.
 * A quiet active run doubles the wait up to {@link POLL_MAX_MS}. A failed
 * load backs off and never gets faster than the wait already in use.
 * `planning` is the gap on purpose: polling it would spend KVS while
 * somebody reads the plan.
 *
 * This file stays free of UI Kit so tests can import it.
 *
 * @module frontend/poll
 */

import { isRunning, runWhy, stepWhy } from './status.js';

/**
 * First wait after a change, and the floor for a quiet run. Shorter than
 * the old fixed 5 seconds so a moving run still feels live, long enough
 * that two resolver calls are not stacked on top of each other.
 *
 * @constant {number}
 */
export const POLL_MIN_MS = 2000;

/**
 * Longest wait. A quiet `awaiting-review` panel reaches this and stays
 * here until the snapshot changes or the person presses Refresh. 30 seconds
 * is the compromise: a reply still appears on its own, and a finished panel
 * is not in this path at all because terminal statuses stop the timer.
 *
 * @constant {number}
 */
export const POLL_MAX_MS = 30000;

/**
 * @returns {{
 *   status: string|null|undefined,
 *   fingerprint: string,
 *   changed: boolean,
 *   errors: number,
 *   delayMs: number|null,
 * }}
 */
export function initialPollState() {
  return {
    // `undefined` means "no snapshot yet". `null` means "we looked, and
    // there is no run". Those are different: a failed first load is
    // `undefined` and retries; an empty Epic is `null` and stops.
    status: undefined,
    fingerprint: '',
    changed: false,
    errors: 0,
    delayMs: null,
  };
}

/**
 * @param {unknown} detail What `getRun` returned, or null when the issue
 *   has no run. The fingerprint is the visible panel: run status, the lead
 *   reason, each step's status / attempt / why, effect statuses, and how
 *   many flight-recorder events there are. A lozenge colour is not part of
 *   it. Two polls that differ only by object identity produce the same
 *   string, so the wait can back off.
 * @returns {{status: string|null, fingerprint: string}}
 */
export function pollSnapshot(detail) {
  if (!detail || typeof detail !== 'object') {
    return { status: null, fingerprint: '' };
  }
  const record = /** @type {Record<string, any>} */ (detail);
  const run = record.run;
  if (!run || typeof run !== 'object') {
    return { status: null, fingerprint: '' };
  }
  const status = typeof run.status === 'string' && run.status ? run.status : null;
  const steps = (Array.isArray(record.steps) ? record.steps : [])
    .map((step) => ({
      id: step?.stepId || '',
      idx: Number.isInteger(step?.idx) ? step.idx : 0,
      status: typeof step?.status === 'string' ? step.status : '',
      attempt: Number.isInteger(step?.attempt) ? step.attempt : 0,
      child: typeof step?.childIssueKey === 'string' ? step.childIssueKey : '',
      why: stepWhy(step),
    }))
    .sort((left, right) => left.idx - right.idx || String(left.id).localeCompare(String(right.id)));
  const effects = (Array.isArray(record.effects) ? record.effects : [])
    .map((effect) => ({
      key: typeof effect?.requestKey === 'string' ? effect.requestKey : '',
      status: typeof effect?.status === 'string' ? effect.status : '',
    }))
    .sort((left, right) => left.key.localeCompare(right.key) || left.status.localeCompare(right.status));
  const events = Array.isArray(record.timeline) ? record.timeline.length : 0;
  const fingerprint = JSON.stringify({
    runId: typeof run.runId === 'string' ? run.runId : '',
    status,
    why: runWhy(run),
    steps,
    effects,
    events,
  });
  return { status, fingerprint };
}

/**
 * Fold one load result into the poll state. `scheduledDelayMs` is the wait
 * that just elapsed. A snapshot that does not pass it (the first load, or
 * Refresh) leaves the previous wait alone. Only the latest in-flight load
 * should call this; the panel drops a slower response before it gets here.
 *
 * @param {ReturnType<typeof initialPollState>|null|undefined} state
 * @param {{
 *   type?: string,
 *   status?: string|null,
 *   fingerprint?: string,
 *   scheduledDelayMs?: number|null,
 * }} event
 */
export function reducePollState(state, event) {
  const current = state || initialPollState();
  const source = event && typeof event === 'object' ? event : {};
  const hasDelay = Number.isFinite(source.scheduledDelayMs) && source.scheduledDelayMs > 0;
  const delayMs = hasDelay ? source.scheduledDelayMs : current.delayMs;

  if (source.type === 'error') {
    return {
      status: current.status,
      fingerprint: current.fingerprint,
      changed: false,
      errors: current.errors + 1,
      delayMs,
    };
  }

  const status = Object.prototype.hasOwnProperty.call(source, 'status')
    ? source.status
    : current.status;
  const fingerprint = typeof source.fingerprint === 'string'
    ? source.fingerprint
    : current.fingerprint;
  const changed = fingerprint !== current.fingerprint || status !== current.status;
  return {
    status,
    fingerprint,
    changed,
    errors: 0,
    delayMs,
  };
}

/**
 * Next wait in milliseconds, or `null` when the panel should stop.
 *
 * `consecutiveErrors` is how many loads have failed since the last good
 * snapshot. Above zero, and only while the run is active or the first load
 * has not succeeded yet (`status === undefined`), the wait is the longer of
 * "double the previous wait" and "minimum times 2^errors", then capped.
 * Using the longer one means an error never shortens a quiet run's wait.
 * A known terminal run, a `planning` run, and an empty Epic do not retry
 * on their own; Refresh reports that error.
 *
 * `changed` is true when the status or the visible payload differs from
 * the previous good snapshot. An active run then starts again at
 * {@link POLL_MIN_MS}. An unchanged active run doubles from
 * `previousDelayMs`.
 *
 * @param {{
 *   status?: string|null,
 *   consecutiveErrors?: number,
 *   changed?: boolean,
 *   previousDelayMs?: number|null,
 * }} [input]
 * @returns {number|null}
 */
export function nextPollDelayMs(input) {
  const source = input && typeof input === 'object' ? input : {};
  const status = source.status;
  // The poll state stores `errors` and `delayMs`. Callers that pass the
  // inputs by the names in the design note (`consecutiveErrors`,
  // `previousDelayMs`) work too. The explicit names win when both are set.
  const errorCount = source.consecutiveErrors !== undefined ? source.consecutiveErrors : source.errors;
  const errors = Number.isInteger(errorCount) && errorCount > 0 ? errorCount : 0;
  const delayValue = source.previousDelayMs !== undefined ? source.previousDelayMs : source.delayMs;
  const previous = Number.isFinite(delayValue) && delayValue > 0 ? delayValue : null;
  const changed = source.changed === true;

  // `undefined` is "we have not had a snapshot". `null` is "no run".
  if (errors > 0 && (status === undefined || isRunning(status))) {
    const fromStreak = POLL_MIN_MS * 2 ** Math.min(errors, 4);
    const fromPrevious = (previous ?? POLL_MIN_MS) * 2;
    return Math.min(POLL_MAX_MS, Math.max(fromStreak, fromPrevious));
  }

  if (!isRunning(/** @type {string|undefined} */ (status))) {
    return null;
  }
  if (changed || previous == null) {
    return POLL_MIN_MS;
  }
  return Math.min(POLL_MAX_MS, previous * 2);
}

/**
 * How many runs "Runs on this Epic" lists. `getRunsForIssue` reads up to
 * this many rows in one KVS query (`RUNS_LISTED` in
 * `src/resolvers/panelData.js`), so listing all of them costs no extra
 * read. The list showed 6 while the runbook said 20 (dress rehearsal
 * 2026-12-07), and an older run dropped off after six newer ones.
 *
 * @constant {number}
 */
export const RUN_CHOICES_MAX = 20;

/**
 * The run a load shows: the preferred run when it is still listed, else
 * the newest. `runs` is newest first, as `getRunsForIssue` returns it.
 *
 * @template {{runId?: string}} T
 * @param {T[]} runs
 * @param {string} [preferred]
 * @returns {T|undefined}
 */
export function runToShow(runs, preferred) {
  const list = Array.isArray(runs) ? runs : [];
  if (preferred) {
    const match = list.find((item) => item?.runId === preferred);
    if (match) return match;
  }
  return list[0];
}

/**
 * The run Refresh keeps after the person picks one under "Runs on this
 * Epic". Picking the newest run means "follow the newest", so it pins
 * nothing and a later Refresh moves on to a run saved after it. Any older
 * run stays pinned until the person picks the newest again.
 *
 * Before this, Refresh passed the run on screen, so a run saved in Rovo
 * after the panel loaded never showed without a page reload (dress
 * rehearsal 2026-12-07, shots 2 and 4).
 *
 * @param {string} runId
 * @param {Array<{runId?: string}>} runs Newest first.
 * @returns {string} The run id to keep, or '' to follow the newest.
 */
export function pinnedRunAfterPick(runId, runs) {
  if (!runId) return '';
  const newest = Array.isArray(runs) && runs.length > 0 ? runs[0]?.runId : '';
  return runId === newest ? '' : runId;
}
