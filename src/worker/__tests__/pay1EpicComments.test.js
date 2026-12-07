/**
 * The two Epic comments the recording shows for the PAY-1 run, model off.
 *
 * The plan is line L4 in docs/RECORDING.md: six steps, no dependencies.
 * Six children meet the blast threshold, so `applyBlastGate` appends
 * step 6 "Approve blast radius" and steps 0 to 5 wait for it. A person
 * approves by moving the gate's child to Done; the trigger then stores
 * `gateApprovalOutput` with the note "Transitioned to Done".
 *
 * Live, run 8fc9d5d6 on development 5.44.0 (2026-12-06):
 *
 *   Wave 1 lists "Approve blast radius: approved".
 *   Run "Ship payment refunds" completed 7 steps.
 *   - Draft the refund API: 3 acceptance criteria. First: Refunds are
 *     idempotent on the payment id, with one ledger line and a webhook that
 *     keeps the original line.
 *   - Check the payment capture dependency: 1 linked issue on PAY-1; 1 not
 *     done, 0 blocking.
 *
 * The two step lines above changed on purpose after that run (model-off
 * content fixes, development 5.45.0 defects): each draft-spec now opens
 * with its own step's rule and each check-deps line names what that step
 * checks. The new lines are pinned below and are not yet seen live.
 *
 * Seven was six work steps and one wave-2 check-deps the lead spawned
 * because PAY-21 ("Refund capture has an unknown dependency on the
 * settlement batch") is on the live site. PAY-21 is not in the seed, so
 * case (a) is the clean seed and case (b) adds PAY-21 to the fake search.
 *
 * The workers below are the real model-off workers; only Jira is faked
 * (see `fakeSearch` for the two orders it keeps).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildMemoryComment } from '../../memory/comment.js';
import { applyBlastGate, gateApprovalOutput } from '../../run/approval.js';
import { compressWave, waveOf } from '../../run/digest.js';
import { buildWaveReport, deterministicDecision } from '../../run/leadLoop.js';
import { checkDepsWorker, draftSpecWorker, researchWorker, summarizeWorker } from '../workerTypes.js';

const seed = JSON.parse(readFileSync(new URL('../../../demo/seed.json', import.meta.url), 'utf8'));
const byRef = new Map(seed.issues.map((issue) => [issue.ref, issue]));
const keyOf = new Map(seed.createOrder.map((ref, index) => [ref, `PAY-${index + 1}`]));
const PAY1 = byRef.get('epic-refunds');
const PAY2 = byRef.get('epic-reconcile');

/** The goal every PAY-1 line in docs/RECORDING.md states. */
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/** On the live site under PAY-1; not in the seed. Its labels are unknown, so it has none here. */
const PAY21 = {
  key: 'PAY-21',
  summary: 'Refund capture has an unknown dependency on the settlement batch',
  status: 'To Do',
  labels: [],
};

const SEED_ISSUES = seed.createOrder.map((ref) => ({
  key: keyOf.get(ref),
  summary: byRef.get(ref).summary,
  status: 'To Do',
  labels: byRef.get(ref).labels,
}));

/**
 * A fake JQL search that keeps the two orders the L4 plan asks for.
 * Step 0 sends "labels = refunds ORDER BY created ASC": the refunds issues,
 * oldest first (PAY-6 has no refunds label). Step 5 has no JQL of its own,
 * so the worker sends `defaultResearchJql` ("key != PAY-1 ... ORDER BY
 * updated DESC"): every issue but the Epic, newest first, on the assumption
 * that nothing was edited after it was created.
 *
 * @param {Array<any>} issues
 */
function fakeSearch(issues) {
  const number = (/** @type {{key: string}} */ issue) => Number(issue.key.split('-')[1]);
  return async (/** @type {string} */ jql) => {
    const rows = /labels = refunds/.test(jql)
      ? issues.filter((issue) => issue.labels.includes('refunds')).sort((a, b) => number(a) - number(b))
      : issues.filter((issue) => issue.key !== 'PAY-1').sort((a, b) => number(b) - number(a));
    return rows.map(({ key, summary, status }) => ({ key, summary, status }));
  };
}

/**
 * @param {{search: Array<any>, steps?: Array<any>}} options
 */
function pay1Ctx({ search, steps = [] }) {
  return {
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL, status: 'running' },
    store: { async listSteps() { return steps; } },
    jira: {
      searchIssues: fakeSearch(search),
      // The seed links PAY-2 to PAY-1 (Relates). PAY-2 is still open.
      // PAY-21 has no links in this fake; its live links are unknown.
      async getIssueLinks(key) {
        if (key !== 'PAY-1') return [];
        return [{ key: 'PAY-2', summary: PAY2.summary, status: 'To Do', type: 'Relates', direction: 'inward' }];
      },
    },
    llm: { disabled: true },
    now: () => 1_700_000_000_000,
    loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }),
  };
}

/** Line L4: six steps, no dependencies, gated by `applyBlastGate`. */
function l4Plan() {
  const planned = seed.demo.planSteps.map((row, idx) => ({
    idx,
    title: row.title,
    workerType: row.workerType,
    input: row.input,
    dependsOn: [],
    wave: 1,
  }));
  return applyBlastGate({
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: GOAL },
    steps: planned,
  });
}

/**
 * @param {any} row
 */
function stored(row) {
  return { stepId: `s${row.idx}`, runId: 'r1', attempt: 0, status: 'running', ...row };
}

const WORKERS = {
  research: researchWorker,
  'draft-spec': draftSpecWorker,
  'check-deps': checkDepsWorker,
};

/**
 * Wave 1 of the L4 run, every step done. The gate is approved the way the
 * product trigger approves it when its child moves to Done.
 *
 * @param {Array<any>} search
 */
async function waveOne(search) {
  const ctx = pay1Ctx({ search });
  const done = [];
  for (const row of l4Plan().steps) {
    const step = stored(row);
    const output = step.workerType === 'approval'
      ? gateApprovalOutput({ actor: 'acct-judge', note: 'Transitioned to Done' })
      : (await WORKERS[step.workerType](step, ctx)).output;
    done.push({ ...step, status: 'done', output });
  }
  return done;
}

/**
 * The wave report the lead posts after one wave, built the way
 * `maybeReviewWave` builds it: the decision reads that wave's rows, and
 * `existingSteps` counts every work step in the run (the gate included).
 *
 * @param {number} wave
 * @param {Array<any>} runSteps
 */
function waveReport(wave, runSteps) {
  const waveSteps = runSteps.filter((row) => waveOf(row) === wave);
  const digest = compressWave(wave, waveSteps);
  const decision = deterministicDecision({ goal: GOAL, projectKey: 'PAY', wave, steps: waveSteps, existingSteps: runSteps.length });
  // postWaveReport passes the work steps only. The gate is listed, not counted.
  const report = buildWaveReport(decision, digest, waveSteps.filter((row) => row.workerType !== 'approval').length);
  return { digest, decision, report };
}

/**
 * @param {Array<any>} steps
 * @param {Array<any>} search
 */
async function memoryComment(steps, search) {
  const result = await summarizeWorker(
    { stepId: 'sum', runId: 'r1', idx: steps.length, title: 'Summarize', workerType: 'summarize', wave: 0, input: {}, attempt: 0, status: 'running' },
    pay1Ctx({ search, steps }),
  );
  return { result, comment: buildMemoryComment({ summary: result.output.summary, decisions: result.output.decisions }) };
}

/** Wording a reader cannot act on. Same pattern as the PAY-2 test. */
const NOT_FOR_READERS = /\(s\)|check\(s\)|risk-review:|test-plan:|\b1 acceptance criteria\b|Effort is|Decision: (ask|spawn|stop)|: completed$|^\d+ [a-z-]+ /m;

/** Lines seen live on run 8fc9d5d6 (development 5.44.0, 2026-12-06). */
const LIVE_WAVE_GATE = '- Approve blast radius: approved';
const LIVE_MEMORY = [
  'Run "Ship payment refunds" completed 7 steps.',
];

/**
 * The two step lines that run 8fc9d5d6 showed, as they read now. Changed,
 * not yet seen live: the draft-spec opens with its own rule, and the
 * check-deps line names what the step checks.
 */
const CHANGED_NOT_YET_LIVE = [
  '- Draft the refund API: 3 acceptance criteria. First: A partial refund cannot exceed the captured amount.',
  '- Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".',
  // Live on run f70cb77e (PAY-110, development 5.46.0) this line ended at
  // "No linked issues on PAY-21.". The last sentence is new.
  '- Check the unknown dependency in PAY-21: No linked issues on PAY-21. No dependency is recorded for it in Jira yet.',
];

test('L4 on PAY-1: the blast radius appends one gate and every step waits for it', () => {
  const plan = l4Plan();
  assert.equal(plan.inserted, true);
  assert.equal(plan.steps.length, 7);
  const gate = plan.steps[6];
  assert.equal(gate.idx, 6);
  assert.equal(gate.title, 'Approve blast radius');
  assert.equal(gate.workerType, 'approval');
  assert.deepEqual(gate.dependsOn, []);
  for (const row of plan.steps.slice(0, 6)) assert.deepEqual(row.dependsOn, [6], row.title);

  // What the trigger stores when a person moves the gate's child to Done.
  assert.deepEqual(gateApprovalOutput({ actor: 'acct-judge', note: 'Transitioned to Done' }), {
    approved: true,
    actor: 'acct-judge',
    note: 'Transitioned to Done',
    generator: 'human',
  });
});

test('PAY-1 clean seed, model off: wave 1 stops and the memory comment counts six steps', async () => {
  const steps = await waveOne(SEED_ISSUES);
  const { digest, decision, report } = waveReport(1, steps);

  assert.equal(decision.action, 'stop');
  assert.equal(report.bodyText, [
    '[Conductor wave]',
    'Report back, you decide.',
    '',
    'Wave 1 finished (6 steps).',
    'The wave covered the goal and left no follow-up, so the run stops.',
    '',
    'What the wave found',
    '- Find refund work already on this Epic: Found 4 related issues: PAY-2 Reconcile refund ledger; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates two ledger lines.',
    '- Draft the refund API: 3 acceptance criteria. First: A partial refund cannot exceed the captured amount.',
    '- Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".',
    '- Draft the ledger rule: 3 acceptance criteria. First: One ledger line per successful refund.',
    '- Check the duplicate webhook bug: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "duplicate".',
    '- List decisions to remember: Found 5 related issues: PAY-6 Confirm dependency on payment capture; PAY-5 Duplicate refund webhook creates two ledger lines; PAY-4 Write the refund ledger line; PAY-3 Define…',
    '- Approve blast radius: approved',
    '',
    'You decide',
    'The lead is stopping the run. A summary comment follows.',
  ].join('\n'));
  assert.doesNotMatch(report.bodyText, NOT_FOR_READERS);
  assert.doesNotMatch(report.bodyText, /Transitioned to/);
  assert.match(digest.text, /^Wave 1 \(7 steps\)\n/);

  const { result, comment } = await memoryComment(steps, SEED_ISSUES);
  assert.equal(comment.bodyText, [
    '[Conductor memory]',
    '',
    'Run "Ship payment refunds" completed 6 steps.',
    '- Find refund work already on this Epic: Found 4 related issues: PAY-2 Reconcile refund ledger; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates two ledger lines.',
    '- Draft the refund API: 3 acceptance criteria. First: A partial refund cannot exceed the captured amount.',
    '- Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".',
    '- Draft the ledger rule: 3 acceptance criteria. First: One ledger line per successful refund.',
    '- Check the duplicate webhook bug: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "duplicate".',
    '- List decisions to remember: Found 5 related issues: PAY-6 Confirm dependency on payment capture; PAY-5 Duplicate refund webhook creates two ledger lines; PAY-4 Write the refund ledger line; PAY-3 Define…',
    '- Approve blast radius: approved.',
  ].join('\n'));
  assert.doesNotMatch(comment.bodyText, NOT_FOR_READERS);
  assert.equal(comment.bodyAdf.content[1].content[0].text, result.output.summary);
});

test('PAY-1 with live PAY-21, model off: wave 1 spawns one check-deps and the memory comment counts seven steps', async () => {
  const search = [...SEED_ISSUES, PAY21];
  const steps = await waveOne(search);
  const one = waveReport(1, steps);

  assert.equal(one.decision.action, 'spawn');
  assert.equal(one.decision.suggestions.length, 1);
  assert.equal(one.report.bodyText, [
    '[Conductor wave]',
    'Report back, you decide.',
    '',
    'Wave 1 finished (6 steps).',
    'The wave left 1 follow-up. Caps stay at 3 waves and 8 steps.',
    '',
    'What the wave found',
    '- Find refund work already on this Epic: Found 4 related issues: PAY-2 Reconcile refund ledger; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates two ledger lines.',
    '- Draft the refund API: 3 acceptance criteria. First: A partial refund cannot exceed the captured amount.',
    '- Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".',
    '- Draft the ledger rule: 3 acceptance criteria. First: One ledger line per successful refund.',
    '- Check the duplicate webhook bug: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "duplicate".',
    '- List decisions to remember: Found 6 related issues: PAY-21 Refund capture has an unknown dependency on the settlement batch; PAY-6 Confirm dependency on payment capture; PAY-5 Duplicate refund webhook…',
    '- Approve blast radius: approved',
    '',
    'You decide',
    'The lead is starting the next wave: Check the unknown dependency in PAY-21.',
  ].join('\n'));
  assert.doesNotMatch(one.report.bodyText, NOT_FOR_READERS);
  assert.ok(one.report.bodyText.split('\n').includes(LIVE_WAVE_GATE));
  assert.doesNotMatch(one.report.bodyText, /Transitioned to/);

  // The wave-2 step the lead spawns from that suggestion.
  const [suggestion] = one.decision.suggestions;
  const follow = stored({
    idx: 7,
    title: suggestion.title,
    workerType: suggestion.workerType,
    wave: 2,
    dependsOn: [],
    input: suggestion.issueKey ? { issueKey: suggestion.issueKey } : {},
  });
  const followOut = (await checkDepsWorker(follow, pay1Ctx({ search }))).output;
  const all = [...steps, { ...follow, status: 'done', output: followOut }];
  const two = waveReport(2, all);
  assert.equal(two.report.bodyText, [
    '[Conductor wave]',
    'Report back, you decide.',
    '',
    'Wave 2 finished (1 step).',
    'The wave covered the goal and left no follow-up, so the run stops.',
    '',
    'What the wave found',
    '- Check the unknown dependency in PAY-21: No linked issues on PAY-21. No dependency is recorded for it in Jira yet.',
    '',
    'You decide',
    'The lead is stopping the run. A summary comment follows.',
  ].join('\n'));
  assert.doesNotMatch(two.report.bodyText, NOT_FOR_READERS);

  const { result, comment } = await memoryComment(all, search);
  assert.equal(comment.bodyText, [
    '[Conductor memory]',
    '',
    'Run "Ship payment refunds" completed 7 steps.',
    '- Find refund work already on this Epic: Found 4 related issues: PAY-2 Reconcile refund ledger; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates two ledger lines.',
    '- Draft the refund API: 3 acceptance criteria. First: A partial refund cannot exceed the captured amount.',
    '- Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".',
    '- Draft the ledger rule: 3 acceptance criteria. First: One ledger line per successful refund.',
    '- Check the duplicate webhook bug: 1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "duplicate".',
    '- List decisions to remember: Found 6 related issues: PAY-21 Refund capture has an unknown dependency on the settlement batch; PAY-6 Confirm dependency on payment capture; PAY-5 Duplicate refund webhook…',
    '- Approve blast radius: approved.',
    '- Check the unknown dependency in PAY-21: No linked issues on PAY-21. No dependency is recorded for it in Jira yet.',
  ].join('\n'));
  assert.doesNotMatch(comment.bodyText, NOT_FOR_READERS);
  // The offline text carries every line seen live, word for word.
  for (const line of LIVE_MEMORY) assert.ok(comment.bodyText.split('\n').includes(line), line);
  for (const line of CHANGED_NOT_YET_LIVE) assert.ok(comment.bodyText.split('\n').includes(line), line);
  assert.equal(comment.bodyAdf.content[1].content[0].text, result.output.summary);
});
