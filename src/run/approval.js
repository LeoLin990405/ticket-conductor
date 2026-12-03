/**
 * Human approval gates as DAG nodes (novelty #5).
 *
 * A gate is an ordinary step whose `workerType` is `approval`. It is not a
 * new entity, a new queue, or a new step status. The graph already holds a
 * step in `waiting` until every index in `dependsOn` is `done`, and the
 * watchdog already ignores `waiting` (`findStuckSteps` only queries `queued`
 * and `running`). This module is the small amount of policy on top of that:
 *
 * - `applyBlastGate` appends one gate when `previewBlastRadius` says the
 *   plan's score is over the threshold and the plan still has room. The
 *   steps the card lists in `gate.waitFor` gain that index on `dependsOn`.
 *   A sibling that is not in `waitFor` is left alone, so it still starts
 *   with the run.
 * - `startRun` does not push an approval step to `step-queue`. It stores
 *   the gate as `waiting` even when its own `dependsOn` is already
 *   satisfied. A person has to approve it. `releaseWaitingSteps` does not
 *   release it when some other step finishes.
 * - `approveGate` reports the gate `done`. Downstream steps then leave
 *   `waiting` through the same path as any other dependency. The Forge
 *   product trigger (`childIssueUpdated`) calls this function when a person
 *   transitions the gate's child issue to a Done-like status. A direct call
 *   is still the in-process stand-in for tests that do not move the issue.
 * - `gateLeadDrafts` is the same two rules for a wave the lead adds after
 *   the run has started. `plan-split` cannot see those steps. The lead
 *   calls this before `createSteps`, because `dependsOn` is not patched
 *   once the row exists. No new entity, queue, or step status: the gate
 *   is still an `approval` step, and it still sits in `waiting`.
 *
 * The gate's child issue is the normal `createIssue` effect `startRun`
 * already enqueues, with discriminator `child-issue`. The preview calls
 * that row `approval-child` and does not give it a score, so recomputing
 * the card after the gate is stored does not insert a second gate. The
 * approval step does not enqueue a worker comment.
 *
 * @module run/approval
 */

import { gateInsertion, previewBlastRadius } from '../blast/preview.js';
import { applyMemoriesToPlan } from '../memory/lessons.js';
import { NotFoundError, StoreValidationError } from '../store/index.js';
import { MAX_STEPS, workSteps } from './digest.js';

/**
 * @param {unknown} step
 * @returns {boolean}
 */
export function isApprovalGate(step) {
  return !!step && typeof step === 'object' && step.workerType === 'approval';
}

/**
 * Insert the blast-radius gate before the steps are stored.
 *
 * `previewBlastRadius` needs a `stepId` on every row so it can name request
 * keys. Those ids are temporary. `createSteps` mints the real ones, and the
 * caller recomputes the card from the stored rows. This function does not
 * read or write KVS, and it does not call Jira.
 *
 * When the card says `insert` but `fits` is false, the plan is already at
 * the 8-step cap. The steps come back unchanged. The confirmation card is
 * still the gate, which is what `gateInsertion` already specifies.
 *
 * An approval step that is already in the plan (a person lesson appended
 * one, or the caller sent one) makes `gate.insert` false. This does not
 * add a second gate.
 *
 * @param {{
 *   run: {runId: string, epicKey: string, projectKey: string, goal?: string},
 *   steps?: Array<any>,
 *   planCard?: string,
 * }} input
 * @returns {{steps: Array<any>, inserted: boolean, reason: string}}
 */
export function applyBlastGate(input) {
  const steps = Array.isArray(input?.steps) ? input.steps : [];
  const previewSteps = steps.map((step, index) => ({
    ...step,
    idx: Number.isInteger(step?.idx) ? step.idx : index,
    stepId: typeof step?.stepId === 'string' && step.stepId.length > 0
      ? step.stepId
      : `preview-${index}`,
    status: typeof step?.status === 'string' ? step.status : 'queued',
  }));
  const card = previewBlastRadius({
    run: input.run,
    steps: previewSteps,
    planCard: input.planCard || '',
  });
  const inserted = gateInsertion(card, previewSteps);
  if (!inserted.insert) {
    return {
      steps,
      inserted: false,
      reason: inserted.reason || '',
    };
  }
  // Drop the preview-only id and status. `createSteps` assigns both, and a
  // leftover `stepId` must not be mistaken for the entity key.
  const shaped = inserted.steps.map((step) => {
    const copy = { ...step };
    delete copy.stepId;
    delete copy.status;
    return copy;
  });
  return {
    steps: shaped,
    inserted: true,
    reason: inserted.reason || '',
  };
}

/**
 * Copy one lead draft. `dependsOn` and `input` are the fields a later
 * gate mutates, so the ungated copy must not share those arrays.
 *
 * @param {object} step
 * @returns {object}
 */
function cloneLeadDraft(step) {
  const input = step.input && typeof step.input === 'object' && !Array.isArray(step.input)
    ? { ...step.input }
    : step.input;
  return {
    title: step.title,
    workerType: step.workerType,
    wave: step.wave,
    dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn.slice() : [],
    input,
    idx: step.idx,
  };
}

/**
 * Copy a lesson citation onto a draft without dropping the wave digest.
 * `applyMemoriesToPlan` writes these keys onto `input`, which is already
 * an `any` attribute. This does not add a KVS field.
 *
 * @param {unknown} input
 * @param {unknown} patched
 * @returns {object}
 */
function mergeLessonCitation(input, patched) {
  const base = input && typeof input === 'object' && !Array.isArray(input)
    ? { ...input }
    : {};
  if (!patched || typeof patched !== 'object' || Array.isArray(patched)) {
    return base;
  }
  if (typeof patched.lessonId === 'string') {
    base.lessonId = patched.lessonId;
  }
  if (typeof patched.citation === 'string') {
    base.citation = patched.citation;
  }
  if (Array.isArray(patched.citations)) {
    base.citations = patched.citations.slice();
  }
  return base;
}

/**
 * Turn a person-lesson result into one appended gate.
 *
 * `applyMemoriesToPlan` numbers a fresh plan from 0. The lead's new steps
 * are appended after steps that are already stored, so the gate index here
 * is `startIdx + drafts`. A prepended `check-deps` is ignored: shifting
 * indexes would rewrite `dependsOn` on rows that already exist, and the
 * lead is not the plan-split lesson pass. Only the approval step, and the
 * drafts that point at it, are kept.
 *
 * A plan that has no room for the extra step returns null. The caller then
 * leaves the drafts ungated, which is also what plan-split does at 8 steps.
 *
 * @param {object[]} raw
 * @param {object[]} planSteps
 * @param {number} startIdx
 * @param {number} wave
 * @param {number} room
 * @returns {object[]|null}
 */
function personGateOnLeadDrafts(raw, planSteps, startIdx, wave, room) {
  if (raw.length + 1 > room) {
    return null;
  }
  const gateLocal = planSteps.findIndex((step) => step && step.workerType === 'approval');
  if (gateLocal < 0) {
    return null;
  }
  /** @type {number[]} */
  const targets = [];
  for (let index = 0; index < planSteps.length; index += 1) {
    if (index === gateLocal) {
      continue;
    }
    const deps = Array.isArray(planSteps[index]?.dependsOn) ? planSteps[index].dependsOn : [];
    if (!deps.includes(gateLocal)) {
      continue;
    }
    const offset = raw.findIndex((draft) => (
      draft.title === planSteps[index].title && draft.workerType === planSteps[index].workerType
    ));
    if (offset >= 0 && !targets.includes(offset)) {
      targets.push(offset);
    }
  }
  if (targets.length === 0) {
    return null;
  }
  const gateIdx = startIdx + raw.length;
  const drafts = raw.map(cloneLeadDraft);
  for (const offset of targets) {
    const source = planSteps.find((step) => (
      step.title === drafts[offset].title && step.workerType === drafts[offset].workerType
    ));
    const dependsOn = drafts[offset].dependsOn.slice();
    if (!dependsOn.includes(gateIdx)) {
      dependsOn.push(gateIdx);
    }
    drafts[offset] = {
      ...drafts[offset],
      dependsOn,
      input: mergeLessonCitation(drafts[offset].input, source?.input),
    };
  }
  const gateSource = planSteps[gateLocal]?.input;
  const gateInput = gateSource && typeof gateSource === 'object' && !Array.isArray(gateSource)
    ? { ...gateSource, targetIdx: drafts[targets[0]].idx }
    : { reason: 'needs a person', targetIdx: drafts[targets[0]].idx };
  drafts.push({
    title: typeof planSteps[gateLocal].title === 'string'
      ? planSteps[gateLocal].title
      : 'Approve',
    workerType: 'approval',
    wave,
    dependsOn: [],
    idx: gateIdx,
    input: gateInput,
  });
  return drafts;
}

/**
 * Gate the steps a lead wave is about to store.
 *
 * Same order as `plan-split`: an accepted lesson that says a step needs a
 * person, then the blast-radius card. `applyBlastGate` is
 * `previewBlastRadius` followed by `gateInsertion`. Done steps are omitted
 * from the score, so a quiet follow-up (one or two child issues, no
 * transition) does not grow a gate and the stored draft matches the
 * ungated shape. A transition of the Epic, or enough new child issues to
 * reach the threshold, appends one `approval` step and points the waited
 * drafts at it.
 *
 * When the card wants a gate and the run is already at 8 work steps,
 * `blocked` is true and `ungated` is the original drafts. The lead pauses
 * (`ask`) instead of adding a ninth issue. A person who then says
 * `conductor continue` is the approval: the caller stores `ungated`.
 *
 * This function does not write KVS and does not call Jira. The lesson
 * read is `applyMemoriesToPlan`, the same call plan-split makes. A list
 * that is still inside the store's one-minute cache does not touch KVS
 * again.
 *
 * @param {{
 *   run: {runId: string, epicKey: string, projectKey: string, goal?: string},
 *   existingSteps?: Array<any>,
 *   predecessors?: Array<any>,
 *   suggestions?: Array<{title: string, workerType: string, note?: string, issueKey?: string, transitionTo?: string, transitionTarget?: string, transitionIssueKey?: string}>,
 *   wave?: number,
 *   digestText?: string,
 *   store?: object,
 *   now?: () => number,
 * }} input
 * @returns {Promise<{drafts: object[], ungated: object[], blocked: boolean, reason: string}>}
 */
export async function gateLeadDrafts(input) {
  const run = input?.run ?? {};
  const existingSteps = Array.isArray(input?.existingSteps) ? input.existingSteps : [];
  const predecessors = Array.isArray(input?.predecessors) ? input.predecessors : [];
  const suggestions = Array.isArray(input?.suggestions) ? input.suggestions : [];
  const wave = Number.isInteger(input?.wave) && input.wave > 0 ? input.wave : 2;
  const digestText = typeof input?.digestText === 'string' ? input.digestText : '';
  const now = typeof input?.now === 'function' ? input.now : () => Date.now();
  const startIdx = existingSteps.reduce((max, step) => (
    Number.isInteger(step?.idx) ? Math.max(max, step.idx) : max
  ), -1) + 1;
  const predecessorIdxs = predecessors
    .map((step) => step?.idx)
    .filter((idx) => Number.isInteger(idx));

  const raw = suggestions.map((suggestion, offset) => {
    const suggestionInput = {
      waveDigest: digestText,
      note: suggestion?.note || '',
    };
    // Only a real transition field is copied. Ticket text in the digest
    // cannot set these: they have to be on the suggestion object the lead
    // already accepted (a worker `followUps` entry, or the lead model's
    // step). `previewBlastRadius` scores `transitionTo` the same way it
    // does on a plan-split step.
    if (typeof suggestion?.transitionTo === 'string' && suggestion.transitionTo.length > 0) {
      suggestionInput.transitionTo = suggestion.transitionTo;
      if (suggestion.transitionTarget === 'epic') {
        suggestionInput.transitionTarget = 'epic';
      }
      if (typeof suggestion.transitionIssueKey === 'string' && suggestion.transitionIssueKey.length > 0) {
        suggestionInput.transitionIssueKey = suggestion.transitionIssueKey;
      }
    }
    // The issue a check-deps follow-up should read. It comes from the
    // lead's own rules (a research result's key), and is kept only inside
    // the run's project, so a search that left the project cannot point a
    // new step at an issue elsewhere. Without it, check-deps reads the Epic.
    const issueKey = typeof suggestion?.issueKey === 'string' ? suggestion.issueKey : '';
    if (
      /^[A-Z][A-Z0-9]*-\d+$/.test(issueKey)
      && (!run.projectKey || issueKey.startsWith(`${run.projectKey}-`))
    ) {
      suggestionInput.issueKey = issueKey;
    }
    return {
      title: suggestion.title,
      workerType: suggestion.workerType,
      wave,
      dependsOn: predecessorIdxs.slice(),
      input: suggestionInput,
      idx: startIdx + offset,
    };
  });
  const ungated = raw.map(cloneLeadDraft);
  let drafted = ungated.map(cloneLeadDraft);
  const room = MAX_STEPS - workSteps(existingSteps).length;

  if (
    raw.length > 0
    && input?.store
    && typeof input.store.listMemoriesByProject === 'function'
    && typeof run.projectKey === 'string'
    && typeof run.epicKey === 'string'
    && typeof run.goal === 'string'
  ) {
    // Local indexes start at 0, which is what `applyMemoriesToPlan` expects.
    // Predecessor edges stay on `raw`. Copying them into this list would let
    // a prepended check-deps shift an index that already points at a stored
    // step.
    const local = raw.map((step) => ({
      title: step.title,
      workerType: step.workerType,
      input: { ...step.input },
      dependsOn: [],
    }));
    const plan = await applyMemoriesToPlan({
      projectKey: run.projectKey,
      epicKey: run.epicKey,
      goal: run.goal,
      steps: local,
      maxSteps: room > 0 ? room : raw.length,
    }, { store: input.store, now });
    const withPerson = personGateOnLeadDrafts(
      raw,
      Array.isArray(plan?.steps) ? plan.steps : [],
      startIdx,
      wave,
      room,
    );
    if (withPerson) {
      drafted = withPerson;
    }
  }

  // The card sees the whole run. Done steps add no points
  // (`previewBlastRadius` skips `status: 'done'`), and they still count
  // toward the 8-step cap, so a late wave cannot grow a ninth issue.
  const combined = [
    ...existingSteps.map((step) => ({ ...step })),
    ...drafted.map(cloneLeadDraft),
  ];
  const blasted = applyBlastGate({ run, steps: combined });
  if (blasted.inserted) {
    const tail = blasted.steps
      .filter((step) => Number.isInteger(step?.idx) && step.idx >= startIdx)
      .map((step) => ({ ...step, wave }))
      .sort((left, right) => left.idx - right.idx);
    return {
      drafts: tail,
      ungated,
      blocked: false,
      reason: blasted.reason || '',
    };
  }
  // `applyBlastGate` only keeps a reason when the card wanted a gate and
  // `gate.fits` was false. An approval step that is already present, and a
  // plan under the threshold, both come back with an empty reason.
  if (blasted.reason) {
    return {
      drafts: ungated,
      ungated,
      blocked: true,
      reason: blasted.reason,
    };
  }
  return {
    drafts: drafted,
    ungated,
    blocked: false,
    reason: '',
  };
}

/**
 * The `output` stored on an approved gate.
 *
 * `generator: 'human'` is what the flight recorder and the panel use to tell
 * a person's decision from a worker result. `childIssueUpdated` and a direct
 * `approveGate` call both go through here, so a transition and a stand-in
 * call leave the same shape.
 *
 * @param {{actor?: string, note?: string}} [approval]
 * @returns {{approved: true, actor: string, note: string, generator: 'human'}}
 */
export function gateApprovalOutput(approval = {}) {
  const actor = typeof approval.actor === 'string' && approval.actor.trim().length > 0
    ? approval.actor.trim()
    : 'simulation';
  const note = typeof approval.note === 'string' ? approval.note : '';
  return {
    approved: true,
    actor,
    note,
    generator: 'human',
  };
}

/**
 * Mark an approval gate `done` and let the graph release whatever waits on it.
 *
 * This is not a Jira write. The child issue stays where `createIssue` left
 * it. The product trigger calls this after a person transitions that child
 * to Done; it does not write a second status. A second call, after the gate
 * is already `done`, does not release the downstream steps again:
 * `reportStep` ignores a terminal step, and this returns before calling it.
 *
 * @param {string} stepId
 * @param {{actor?: string, note?: string}} [approval]
 * @param {object} [overrides] Same dependency bag as `startRun` / `reportStep`.
 * @returns {Promise<{step: object, run: object, approved: boolean, duplicate: boolean}>}
 */
export async function approveGate(stepId, approval = {}, overrides) {
  if (typeof stepId !== 'string' || stepId.length === 0) {
    throw new StoreValidationError('approveGate stepId is required');
  }
  // Imported here so `stateMachine.js` can import `isApprovalGate` from
  // this file without a cycle at load time. `reportStep` is the one write
  // path that releases `waiting` dependents.
  const { reportStep } = await import('./stateMachine.js');
  const { resolveDependencies } = await import('./dependencies.js');
  const dependencies = resolveDependencies(overrides);
  const step = await dependencies.store.getStep(stepId);
  if (!step) {
    throw new NotFoundError('step', stepId);
  }
  if (!isApprovalGate(step)) {
    throw new StoreValidationError(`step ${stepId} is not an approval gate`);
  }
  if (step.status === 'failed' || step.status === 'blocked') {
    throw new StoreValidationError(
      `approval gate ${stepId} is already ${step.status}`,
    );
  }
  if (step.status === 'done') {
    const run = await dependencies.store.getRun(step.runId);
    return { step, run, approved: true, duplicate: true };
  }
  const result = await reportStep(stepId, {
    status: 'done',
    output: gateApprovalOutput(approval),
  }, overrides);
  return {
    step: result.step,
    run: result.run,
    approved: true,
    duplicate: false,
  };
}
