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
 * A `done` run whose summary step has not finished is active too
 * ({@link isPollActive}): the run is marked done before that step runs.
 * So is a `done` run with a Jira write still on its way, such as the Epic's
 * memory comment the summary step queues just before it is marked done.
 * `planning` polls only briefly ({@link PLANNING_FOLLOW_POLLS}): after a
 * load the person started (the first load, Refresh, a picked run), the
 * panel looks four more times over about 30 seconds and then stops. A
 * Refresh pressed a moment after Dispatch can still land before the run
 * has started (seen live on 2026-12-08, run 841b2397: the panel stayed on
 * the saved plan until a second Refresh). Once the run is `running`
 * polling goes on as for any active run. Terminal statuses (`done`
 * with its summary finished, `blocked`, `failed`) and an Epic with no run
 * stop the timer.
 *
 * While the snapshot keeps changing, the wait stays at {@link POLL_MIN_MS}.
 * A quiet active run doubles the wait up to {@link POLL_MAX_MS}. A failed
 * load backs off and never gets faster than the wait already in use.
 * `planning` stays mostly a gap on purpose: polling it for as long as
 * somebody reads the plan would spend KVS, so it gets the four short polls
 * above and no more.
 *
 * This file stays free of UI Kit so tests can import it.
 *
 * @module frontend/poll
 */

import { buildTimeline } from '../recorder/timeline.js';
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
 * Timed polls a `planning` run gets after a load the person started (the
 * first load, Refresh, a run picked under "Runs on this Epic", the reload
 * after an action). The waits are 2, 4, 8 and 16 seconds
 * ({@link nextPollDelayMs}), so the panel watches the saved plan for about
 * 30 seconds, sees a Dispatch confirmed in that time, and then stops. A
 * timed poll does not restart the count, so a plan nobody starts costs
 * four extra loads per Refresh, not a timer that runs while it is read.
 *
 * @constant {number}
 */
export const PLANNING_FOLLOW_POLLS = 4;

/**
 * Summary step statuses that mean "not finished yet".
 *
 * @constant {ReadonlyArray<string>}
 */
const SUMMARY_PENDING = Object.freeze(['queued', 'waiting', 'running']);

/**
 * Effect statuses that mean "this Jira write has not landed yet". `applied`
 * and `failed` are final (`EFFECT_STATUSES` in `src/store/types.js`).
 *
 * @constant {ReadonlyArray<string>}
 */
const EFFECT_UNSETTLED = Object.freeze(['pending', 'applying', 'retrying']);

/**
 * How long a not-yet-applied effect keeps a finished run's panel polling,
 * counted from the effect's own `updatedAt`. Five minutes is the watchdog's
 * `STALE_EFFECT_MS`: a `pending` or `retrying` effect older than that is
 * pushed again by the watchdog, and an `applying` one that old is stuck. A
 * panel left open on such a run stops instead of polling every 30 seconds
 * for as long as the tab is open; Refresh still reads it.
 *
 * @constant {number}
 */
export const EFFECT_SETTLE_MS = 5 * 60 * 1000;

/**
 * Whether one effect row from `getRun` is a Jira write still on its way.
 *
 * @param {any} effect One row of `detail.effects`.
 * @param {number} nowMs The panel's clock, epoch milliseconds.
 * @returns {boolean}
 */
function isEffectSettling(effect, nowMs) {
  if (!effect || !EFFECT_UNSETTLED.includes(effect.status)) return false;
  // A row without a time cannot be judged fresh, so it does not hold the
  // timer. A browser clock behind the server's gives a negative age, which
  // still counts as fresh; one far ahead only stops the extra polls early.
  if (!Number.isFinite(effect.updatedAt) || !Number.isFinite(nowMs)) return false;
  return nowMs - effect.updatedAt < EFFECT_SETTLE_MS;
}

/**
 * Whether the panel should keep polling this `getRun` detail.
 *
 * An active run (`isRunning`) polls. So does a `done` run whose automatic
 * summary step is still queued, waiting, or running: the state machine marks
 * the run done first and runs the summary step after it
 * (`recomputeRunStatusUnlocked` in `src/run/stateMachine.js`). Stopping at
 * `done` left the panel on "summary running" until Refresh (seen live on
 * 2026-12-08, runs 44ed2c54 and 5b2bc708). The summary step is under the
 * watchdog like any step, so it ends as done or failed and the polling ends
 * with it. Blocked and failed runs never get a summary step.
 *
 * A `done` run also keeps polling while one of its Jira writes is still
 * pending, applying, or retrying ({@link isEffectSettling}). The summary
 * worker queues the Epic's `[Conductor memory]` comment and only then marks
 * its step done (`src/worker/index.js`), and the effect queue posts that
 * comment a moment later. Stopping at "summary done" left the panel one
 * write short until Refresh: "14 written" and "1 comment is still to come"
 * while Jira already had the comment (production 2.10.0, run 62d73f0a,
 * 2026-12-10).
 *
 * @param {unknown} detail What `getRun` returned.
 * @param {number} [nowMs] Clock for the effect age check. Tests pass one.
 * @returns {boolean}
 */
export function isPollActive(detail, nowMs = Date.now()) {
  const record = detail && typeof detail === 'object'
    ? /** @type {Record<string, any>} */ (detail)
    : null;
  const status = record?.run?.status;
  if (isRunning(status)) return true;
  if (status !== 'done') return false;
  const steps = Array.isArray(record?.steps) ? record.steps : [];
  const summary = steps.find((step) => step?.workerType === 'summarize');
  if (summary && SUMMARY_PENDING.includes(summary.status)) return true;
  const effects = Array.isArray(record?.effects) ? record.effects : [];
  return effects.some((effect) => isEffectSettling(effect, nowMs));
}

/**
 * @returns {{
 *   status: string|null|undefined,
 *   active: boolean,
 *   fingerprint: string,
 *   changed: boolean,
 *   errors: number,
 *   delayMs: number|null,
 *   loads: number,
 *   planningPolls: number,
 * }}
 */
export function initialPollState() {
  return {
    // `undefined` means "no snapshot yet". `null` means "we looked, and
    // there is no run". Those are different: a failed first load is
    // `undefined` and retries; an empty Epic is `null` and stops.
    status: undefined,
    // Keep polling ({@link isPollActive}). Set from each snapshot.
    active: false,
    fingerprint: '',
    changed: false,
    errors: 0,
    delayMs: null,
    // Loads folded in so far. Only `pollTimerKey` reads it: two polls with
    // the same status, fingerprint and wait still re-arm the timer.
    loads: 0,
    // Timed polls left for a `planning` run ({@link PLANNING_FOLLOW_POLLS}).
    planningPolls: 0,
  };
}

/**
 * @param {unknown} detail What `getRun` returned, or null when the issue
 *   has no run. The fingerprint is the visible panel: run status, the lead
 *   reason, each step's status / attempt / why, effect statuses, and how
 *   many flight-recorder events there are. A lozenge colour is not part of
 *   it. Two polls that differ only by object identity produce the same
 *   string, so the wait can back off.
 * `active` is {@link isPollActive} for the same detail.
 * @param {number} [nowMs] Clock passed on to {@link isPollActive}.
 * @returns {{status: string|null, active: boolean, fingerprint: string}}
 */
export function pollSnapshot(detail, nowMs = Date.now()) {
  if (!detail || typeof detail !== 'object') {
    return { status: null, active: false, fingerprint: '' };
  }
  const record = /** @type {Record<string, any>} */ (detail);
  const run = record.run;
  if (!run || typeof run !== 'object') {
    return { status: null, active: false, fingerprint: '' };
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
  return { status, active: isPollActive(detail, nowMs), fingerprint };
}

/**
 * Fold one load result into the poll state. `scheduledDelayMs` is the wait
 * that just elapsed. A snapshot that does not pass it (the first load, or
 * Refresh) leaves the previous wait alone. Only the latest in-flight load
 * should call this; the panel drops a slower response before it gets here.
 *
 * A `planning` snapshot without `scheduledDelayMs` (a load the person
 * started) sets `planningPolls` to {@link PLANNING_FOLLOW_POLLS}; a timed
 * one uses one up. Any other status clears it. An error keeps it.
 *
 * @param {ReturnType<typeof initialPollState>|null|undefined} state
 * @param {{
 *   type?: string,
 *   status?: string|null,
 *   active?: boolean,
 *   fingerprint?: string,
 *   scheduledDelayMs?: number|null,
 * }} event `active` falls back to `isRunning(status)` when it is not a
 *   boolean.
 */
export function reducePollState(state, event) {
  const current = state || initialPollState();
  const source = event && typeof event === 'object' ? event : {};
  const hasDelay = Number.isFinite(source.scheduledDelayMs) && source.scheduledDelayMs > 0;
  const delayMs = hasDelay ? source.scheduledDelayMs : current.delayMs;
  const loads = (Number.isInteger(current.loads) ? current.loads : 0) + 1;
  const heldPlanningPolls = Number.isInteger(current.planningPolls) && current.planningPolls > 0
    ? current.planningPolls
    : 0;

  if (source.type === 'error') {
    return {
      status: current.status,
      active: current.active === true,
      fingerprint: current.fingerprint,
      changed: false,
      errors: current.errors + 1,
      delayMs,
      loads,
      planningPolls: heldPlanningPolls,
    };
  }

  const status = Object.prototype.hasOwnProperty.call(source, 'status')
    ? source.status
    : current.status;
  const fingerprint = typeof source.fingerprint === 'string'
    ? source.fingerprint
    : current.fingerprint;
  const changed = fingerprint !== current.fingerprint || status !== current.status;
  const active = typeof source.active === 'boolean'
    ? source.active
    : isRunning(/** @type {string|undefined} */ (status));
  let planningPolls = 0;
  if (status === 'planning') {
    planningPolls = hasDelay ? Math.max(0, heldPlanningPolls - 1) : PLANNING_FOLLOW_POLLS;
  }
  return {
    status,
    active,
    fingerprint,
    changed,
    errors: 0,
    delayMs,
    loads,
    planningPolls,
  };
}

/**
 * Next wait in milliseconds, or `null` when the panel should stop.
 *
 * `active` says the run still polls ({@link isPollActive}). When it is not
 * a boolean, `isRunning(status)` decides, as before.
 *
 * `consecutiveErrors` is how many loads have failed since the last good
 * snapshot. Above zero, and only while the run is active or the first load
 * has not succeeded yet (`status === undefined`), the wait is the longer of
 * "double the previous wait" and "minimum times 2^errors", then capped.
 * Using the longer one means an error never shortens a quiet run's wait.
 * A known terminal run, a `planning` run, and an empty Epic do not retry
 * on their own; Refresh reports that error.
 *
 * `planningPolls` is how many timed polls a `planning` run has left
 * ({@link PLANNING_FOLLOW_POLLS}). With 4, 3, 2 and 1 left the wait is 2, 4,
 * 8 and 16 seconds; with 0 left, or when it is not passed, a planning run
 * stops as before. It does not depend on the previous wait, so a Refresh
 * on a plan shown after a long quiet run still starts at 2 seconds.
 *
 * `changed` is true when the status or the visible payload differs from
 * the previous good snapshot. An active run then starts again at
 * {@link POLL_MIN_MS}. An unchanged active run doubles from
 * `previousDelayMs`.
 *
 * @param {{
 *   status?: string|null,
 *   active?: boolean,
 *   consecutiveErrors?: number,
 *   changed?: boolean,
 *   previousDelayMs?: number|null,
 *   planningPolls?: number,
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
  const active = typeof source.active === 'boolean'
    ? source.active
    : isRunning(/** @type {string|undefined} */ (status));

  // `undefined` is "we have not had a snapshot". `null` is "no run".
  if (errors > 0 && (status === undefined || active)) {
    const fromStreak = POLL_MIN_MS * 2 ** Math.min(errors, 4);
    const fromPrevious = (previous ?? POLL_MIN_MS) * 2;
    return Math.min(POLL_MAX_MS, Math.max(fromStreak, fromPrevious));
  }

  if (!active) {
    const left = Number.isInteger(source.planningPolls)
      ? Math.min(PLANNING_FOLLOW_POLLS, source.planningPolls)
      : 0;
    // A failed poll ends the watch: Refresh reports the error, as for a
    // terminal run.
    if (status === 'planning' && left > 0 && errors === 0) {
      return POLL_MIN_MS * 2 ** (PLANNING_FOLLOW_POLLS - left);
    }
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

/**
 * Highest event seq the panel holds with no gap before it, or -1.
 *
 * A poll sends this as `afterSeq` so `getRun` reads only newer events.
 * Events are written once and never changed, so seq 0..n already on
 * screen are still right. A gap (seq 5 not seen yet while 6 is, which an
 * index that lags or two writers racing can cause) stops the count at 4:
 * the next poll asks again from 5, so a late event is never skipped. A
 * gap that never fills only costs reading the events after it each time.
 *
 * @param {unknown} events What the last load returned, oldest first.
 * @returns {number}
 */
export function contiguousEventSeq(events) {
  if (!Array.isArray(events)) return -1;
  const seen = new Set();
  for (const event of events) {
    if (Number.isInteger(event?.seq)) seen.add(event.seq);
  }
  let seq = -1;
  while (seen.has(seq + 1)) seq += 1;
  return seq;
}

/**
 * Fold a poll page into the events the panel already holds.
 *
 * When `page.eventsAfterSeq` is not set, the page is a full load and its
 * `events` are returned as they are. Otherwise the result is the held
 * events up to and including `eventsAfterSeq`, then the page's events
 * after it, sorted by seq. That is the same list a full read returns,
 * because no stored event changes after it is written.
 *
 * @param {unknown} heldEvents
 * @param {{events?: unknown, eventsAfterSeq?: unknown}|null|undefined} page
 * @returns {any[]}
 */
export function mergeEventPage(heldEvents, page) {
  const pageEvents = Array.isArray(page?.events) ? page.events : [];
  const afterSeq = page?.eventsAfterSeq;
  if (!Number.isInteger(afterSeq)) return pageEvents;
  const held = Array.isArray(heldEvents) ? heldEvents : [];
  const bySeq = new Map();
  for (const event of held) {
    if (Number.isInteger(event?.seq) && event.seq <= afterSeq) bySeq.set(event.seq, event);
  }
  for (const event of pageEvents) {
    if (Number.isInteger(event?.seq) && event.seq > afterSeq) bySeq.set(event.seq, event);
  }
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

/**
 * The `getRun` answer the panel shows. A full load is returned unchanged.
 * A poll page gets the merged events and a timeline rebuilt from them with
 * the same `buildTimeline` the resolver uses, so the Flight Recorder and the
 * poll fingerprint see what a full read would have shown.
 *
 * @param {{events?: unknown}|null|undefined} held The detail on screen when
 *   the poll was sent, for the same run.
 * @param {any} page What `getRun` returned.
 * @returns {any}
 */
export function withEventPage(held, page) {
  if (!page || typeof page !== 'object' || !Number.isInteger(page.eventsAfterSeq)) {
    return page;
  }
  const { eventsAfterSeq, ...rest } = page;
  const events = mergeEventPage(held?.events, page);
  return { ...rest, events, timeline: buildTimeline(events) };
}

/**
 * Every this many timed polls of one run, the poll reads every event again
 * (no `afterSeq`). A safety net: if a merge ever went wrong, the panel is
 * right again within about a minute while a run moves (one poll every
 * ~7 seconds), and a full read costs one events query, the same as before
 * this change. 9 polls in 10 still read only new events.
 *
 * @constant {number}
 */
export const FULL_EVENT_READ_EVERY = 10;

/**
 * Which events one `getRun` call asks for.
 *
 * `afterSeq` -1 means a full read. A full read happens on:
 * - any load that is not a timed poll (first load, Refresh, a run picked
 *   under "Runs on this Epic", a fork, the reload after Retry or a lesson);
 * - a poll for a different run than the one on screen (a newer run is
 *   followed, or the shown run left the list);
 * - a held run that is not active ({@link isPollActive}), so a run that
 *   comes back from done, blocked, or failed starts from a full read. A
 *   done run whose summary step is still going counts as active;
 * - every {@link FULL_EVENT_READ_EVERY}th poll;
 * - a held list with no seq 0.
 *
 * `pollsSinceFull` is the count to keep once this load's answer is shown.
 *
 * @param {{scheduled?: boolean, held?: any, runId?: string, pollsSinceFull?: number}} input
 * @returns {{afterSeq: number, pollsSinceFull: number}}
 */
export function eventReadPlan(input) {
  const source = input && typeof input === 'object' ? input : {};
  const count = Number.isInteger(source.pollsSinceFull) && source.pollsSinceFull > 0
    ? source.pollsSinceFull
    : 0;
  const held = source.held;
  const sameRun = typeof source.runId === 'string' && source.runId.length > 0
    && held?.run?.runId === source.runId;
  const full = { afterSeq: -1, pollsSinceFull: 0 };
  if (!source.scheduled || !sameRun || !isPollActive(held)) return full;
  if (count + 1 >= FULL_EVENT_READ_EVERY) return full;
  const afterSeq = contiguousEventSeq(held.events);
  return afterSeq >= 0 ? { afterSeq, pollsSinceFull: count + 1 } : full;
}

/**
 * The poll timer's effect dependency (`src/frontend/index.jsx`). The panel
 * sets the next timer only when this key changes, so it must change after
 * every load. Status, errors, `changed`, the wait and the fingerprint alone
 * do not: a quiet active run at {@link POLL_MAX_MS} repeats all five, and
 * the timer stopped after the sixth poll (seen live on 2026-12-08). The load
 * count makes every load re-arm it.
 *
 * @param {ReturnType<typeof initialPollState>} state
 * @returns {string}
 */
export function pollTimerKey(state) {
  return JSON.stringify([
    state.status,
    state.active,
    state.errors,
    state.changed,
    state.delayMs,
    state.fingerprint,
    state.loads,
  ]);
}
