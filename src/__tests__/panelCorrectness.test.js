/**
 * Three panel strings that disagreed with the run, and the shot 13 plan.
 *
 * 1. Shot 13 (dress rehearsal on development 5.46.0, 2026-12-07, run
 *    b275baf4): a lesson changed L1, `plan-split` posted the
 *    `[Conductor plan]` comment on the Epic, and the blast card of the
 *    saved, not started run read "This run has made 1 comment so far; 3
 *    child issues and 4 comments (1 only if the run finishes) are still to
 *    come." The comment came from saving the plan, not from a run that has
 *    started. #153 already made the banner say "The only change in Jira so
 *    far is one comment on this Epic about the plan."; the card now says
 *    the same thing in its own words.
 * 2. Live check of main b92b452 (run 1596e4c0): 'Step 6 ("Approve blast
 *    radius") was approved: PAY-142 was moved to Done, so steps 0, 1, 2, 3,
 *    4, 5 and 7 could start.' Step 7 was the lead's wave-2 spawn for
 *    PAY-21. It lists the gate in `dependsOn` because a spawn depends on
 *    the whole wave before it, gate included, but it never waited for it.
 * 3. Same live check: "Step 8 · Summary: Summarize run: Refunds … the
 *    original line.. Goal: Refunds …" in Step briefs.
 * 4. Shot 13's plan: L1 already has a check-deps step, so the accepted
 *    lesson moves it to step 0 (3 rows), it does not add a fourth row.
 *    `planCardComment.test.js` locks this on `applyMemoriesToPlan`; here it
 *    is locked on what `plan-split` stores and what the panel shows.
 *
 * Only the store and the effect queue are faked.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { planSplit } from '../actions/index.js';
import { panelModel, previewBlastRadius } from '../blast/preview.js';
import { resetEffectDependencies, setEffectQueue } from '../effects/index.js';
import { runStageCopy, subAgentLines } from '../frontend/status.js';
import { acceptLesson, recordFailureLesson } from '../memory/lessons.js';
import { loadRun } from '../resolvers/panelData.js';
import { gateLeadDrafts } from '../run/approval.js';
import { briefForStep, fallbackBrief } from '../skills/brief.js';
import { createMemoryStore, resetStore, setStore } from '../store/index.js';

/** The goal every PAY-1 line in docs/RECORDING.md states. */
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/** Line L1 of docs/RECORDING.md. */
const L1 = JSON.stringify([
  { title: 'Find refund work already on this Epic', workerType: 'research', input: 'project = PAY AND labels = refunds ORDER BY created ASC', dependsOn: [] },
  { title: 'Draft the refund API', workerType: 'draft-spec', input: 'POST /refunds. The idempotency key is the payment id.', dependsOn: [0] },
  { title: 'Check the payment capture dependency', workerType: 'check-deps', input: 'Refunds require a captured payment. Name the blocking issue in PAY.', dependsOn: [] },
]);

/** The error the shot 4 run (L3, mistyped query) failed with live. */
const JQL_ERROR = 'Jira JQL search failed with HTTP 400: {"errorMessages":["Error in the JQL Query: Expecting a field name but got \'AND\' at line 1, character 18."],"errors":{}}';

/**
 * PAY with the shot 4 lesson accepted (shot 12).
 */
async function payWithAcceptedLesson() {
  let now = Date.parse('2026-12-07T17:00:00Z');
  const clock = () => now;
  const store = createMemoryStore({ now: clock });
  setStore(store);
  setEffectQueue({ async push() { return { ok: true }; } });
  const failed = await recordFailureLesson({
    run: { runId: 'l3-run', projectKey: 'PAY', epicKey: 'PAY-1', goal: GOAL },
    step: { title: 'Search refunds with a mistyped query', workerType: 'research' },
    status: 'failed',
    error: { message: JQL_ERROR },
  }, { store, now: clock });
  now += 60_000;
  const accepted = await acceptLesson({ projectKey: 'PAY', lessonId: failed.lessonId }, { store, now: clock });
  now += 60_000;
  return { store, lessonId: accepted.lessonId };
}

function cleanup() {
  resetEffectDependencies();
  resetStore();
}

test('shot 13: plan-split stores 3 rows with check-deps moved to step 0, and the card and banner agree on the one plan comment', async () => {
  try {
    const { store, lessonId } = await payWithAcceptedLesson();
    const planned = await planSplit({ epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, stepsJson: L1 });

    // Item 4: moved, not added. Three rows, chain 0 -> 1 -> 2.
    assert.equal(planned.status, 'planning');
    assert.deepEqual(planned.usedLessons, [lessonId]);
    assert.deepEqual(
      planned.steps.map((step) => [step.idx, step.title, step.workerType, step.dependsOn]),
      [
        [0, 'Check the payment capture dependency', 'check-deps', []],
        [1, 'Find refund work already on this Epic', 'research', [0]],
        [2, 'Draft the refund API', 'draft-spec', [0, 1]],
      ],
    );
    assert.equal(planned.steps.some((step) => /^Check dependencies:/.test(step.title)), false);

    // The plan-split reply's own card (no effect has landed): 5 comments,
    // the plan comment included. Unchanged by this fix.
    assert.equal(
      panelModel(planned.blastRadius).summary,
      'This run will make 3 new child issues, 5 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave.',
    );

    // The panel while the plan comment is still queued.
    const queued = await loadRun(planned.runId);
    assert.equal(queued.run.status, 'planning');
    assert.equal(
      queued.blast.summary,
      'Saving the plan queued 1 comment on PAY-1 about how past lessons changed this plan. When the run starts, it will make 3 new child issues, 4 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave.',
    );
    assert.match(runStageCopy(queued).body, /^3 steps saved\. Nothing has been created in Jira yet\. /);

    // The effect applier posts the comment. Shot 13 was filmed in this state.
    const effects = await store.listEffectsByRun(planned.runId);
    const citation = effects.find((effect) => effect.kind === 'comment' && effect.payload?.issueKey === 'PAY-1');
    assert.ok(citation, 'the [Conductor plan] comment effect');
    assert.equal(effects.length, 1);
    await store.updateEffect(citation.requestKey, { status: 'applied', result: { issueKey: 'PAY-1' } });

    const landed = await loadRun(planned.runId);
    const summary = landed.blast.summary;
    assert.equal(
      summary,
      'Saving the plan already posted 1 comment on PAY-1 about how past lessons changed this plan. When the run starts, it will make 3 new child issues, 4 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave.',
    );
    // The old card read as a started run.
    assert.doesNotMatch(summary, /This run has made|so far|still to come/);
    const banner = runStageCopy(landed);
    assert.equal(banner.title, 'Plan saved, not started');
    assert.match(
      banner.body,
      /^3 steps saved\. No child issues have been created yet\. The only change in Jira so far is one comment on this Epic about the plan\. /,
    );
    // The plan comment row is ticked, the other rows are still to come.
    const when = landed.blast.rows.map((row) => [row.cells[2].content, row.cells[3].content]);
    assert.deepEqual(when.filter(([, cell]) => cell === 'Already done').length, 1);
    assert.equal(when.find(([, cell]) => cell === 'Already done')[0], 'Which past lessons changed this plan');
  } finally {
    cleanup();
  }
});

test('a saved plan with no lesson keeps the preview words', () => {
  const run = { runId: 'run-plain', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, status: 'planning' };
  const steps = JSON.parse(L1).map((step, idx) => ({ ...step, idx, stepId: `s${idx}`, status: 'queued' }));
  const card = previewBlastRadius({ run, steps });
  assert.equal(
    panelModel(card, { runStatus: 'planning', effects: [], steps }).summary,
    'This run will make 3 new child issues, 4 comments (1 only if the run finishes), no status changes, and no field edits. The lead also posts one progress comment on the Epic for each wave.',
  );
});

test('the approved gate note names only the steps that waited for it, not a later lead spawn', async () => {
  const run = { runId: 'r2', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, status: 'done' };
  // R2 (line L4) after approval: steps 0 to 5 waited on gate 6. Plan-split
  // rows carry no `wave`; the lead reads them as wave 1.
  const waveOne = [0, 1, 2, 3, 4, 5].map((idx) => ({
    idx,
    stepId: `s${idx}`,
    title: `Step ${idx}`,
    workerType: 'research',
    dependsOn: [6],
    status: 'done',
    childIssueKey: `PAY-${136 + idx}`,
  }));
  const gate = {
    idx: 6,
    stepId: 's6',
    title: 'Approve blast radius',
    workerType: 'approval',
    dependsOn: [],
    status: 'done',
    childIssueKey: 'PAY-142',
  };
  // The lead's wave-2 follow-up for PAY-21, built by the real lead gate
  // pass. Its predecessors are the whole of wave 1, gate included.
  const spawned = await gateLeadDrafts({
    run,
    existingSteps: [...waveOne, gate],
    predecessors: [...waveOne, gate],
    suggestions: [{ title: 'Check PAY-21', workerType: 'check-deps', issueKey: 'PAY-21' }],
    wave: 2,
  });
  assert.equal(spawned.blocked, false);
  assert.equal(spawned.drafts.length, 1);
  const spawn = { ...spawned.drafts[0], stepId: 's7', status: 'done', childIssueKey: 'PAY-145' };
  assert.equal(spawn.idx, 7);
  assert.equal(spawn.wave, 2);
  assert.ok(spawn.dependsOn.includes(6), 'the spawn lists the gate, which is why it was named');

  const steps = [...waveOne, gate, spawn];
  const card = previewBlastRadius({ run, steps });
  const model = panelModel(card, { runStatus: 'done', effects: [], steps });
  assert.equal(
    model.gateNote,
    'Step 6 ("Approve blast radius") was approved: PAY-142 was moved to Done, so steps 0, 1, 2, 3, 4 and 5 could start.',
  );
  assert.equal(model.appearance, 'information');
});

test('a gate the lead adds in wave 2 still names the wave-2 steps behind it', () => {
  // Wave 1: steps 0 and 1, done. Wave 2: a step that moves the Epic waits
  // on gate 3, the shape `gateLeadDrafts` stores (`wave` on both rows).
  const steps = [
    { idx: 0, title: 'Find refund work', workerType: 'research', dependsOn: [], status: 'done' },
    { idx: 1, title: 'Draft the refund API', workerType: 'draft-spec', dependsOn: [0], status: 'done' },
    { idx: 2, title: 'Move the Epic to In Review', workerType: 'research', wave: 2, dependsOn: [0, 1, 3], status: 'waiting' },
    { idx: 3, title: 'Approve blast radius', workerType: 'approval', wave: 2, dependsOn: [], status: 'waiting', childIssueKey: 'PAY-150' },
  ];
  const model = panelModel({ counts: {}, writes: [] }, { runStatus: 'running', effects: [], steps });
  assert.equal(
    model.gateNote,
    'Step 3 ("Approve blast radius") is the approval gate. Step 2 ("Move the Epic to In Review") waits for a person to approve it first. To approve, move PAY-150 to Done.',
  );
  assert.equal(model.appearance, 'warning');
});

test('the summary brief has one full stop between the title and the goal', () => {
  const run = { runId: 'r2', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL };
  // The title `ensureSummarizeStep` stores (stateMachine.js).
  const step = { idx: 8, title: `Summarize run: ${GOAL}`, workerType: 'summarize', input: { auto: true } };
  const { brief, skill } = briefForStep(step, run);
  assert.equal(skill, 'summarize');
  assert.equal(brief.objective, `Summarize run: ${GOAL} Goal: ${GOAL}`);
  assert.doesNotMatch(brief.objective, /\.\./);
  const [line] = subAgentLines({ ...step, brief });
  assert.equal(
    line,
    'Step 8 · Summary: Summarize run: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line. Goal: Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.',
  );

  // Other endings: no full stop, a question, trailing spaces.
  assert.equal(fallbackBrief({ title: 'Draft the refund API' }, { goal: GOAL }).objective, `Draft the refund API. Goal: ${GOAL}`);
  assert.equal(fallbackBrief({ title: 'Should refunds be partial?' }, { goal: GOAL }).objective, `Should refunds be partial? Goal: ${GOAL}`);
  assert.equal(fallbackBrief({ title: 'Check PAY-21.  ' }, { goal: GOAL }).objective, `Check PAY-21. Goal: ${GOAL}`);
});
