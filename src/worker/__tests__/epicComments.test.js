/**
 * The two Epic comments a judge reads with the model off: the
 * `[Conductor memory]` run summary and the `[Conductor wave]` lead report.
 *
 * Live run on PAY-2 "Reconcile refund ledger" (2026-12-06), model off:
 *
 *   Run "Reconcile refund ledger" completed 6 step(s).
 *   - Review delivery risks: risk-review: 4 check(s). Risk if missed: …
 *   - Draft refund reconciliation spec: 1 acceptance criteria. First: …
 *   - Create test plan: test-plan: 4 check(s). Case: …
 *
 * and the wave report said "Decision: ask. The wave asked for a decision
 * (… needs a decision). Effort is large." Six steps were five pieces of work
 * and one approval gate. A reader could not tell which decision, and "Effort
 * is large" meant nothing to them.
 *
 * These tests drive the real model-off workers on the demo seed (PAY-1 is
 * "Ship payment refunds", PAY-2 is "Reconcile refund ledger") and pin the
 * text both comments now carry. PAY-46 is the live issue whose title made
 * the wave ask; it is not in the seed, so the fake search adds it.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildMemoryComment } from '../../memory/comment.js';
import { gateApprovalOutput } from '../../run/approval.js';
import { compressWave } from '../../run/digest.js';
import { buildWaveReport, collectSignals, deterministicDecision } from '../../run/leadLoop.js';
import { loadSkill } from '../../skills/library.js';
import { runChecklist } from '../../skills/procedures.js';
import { checkDepsWorker, draftSpecWorker, researchWorker, summarizeWorker } from '../workerTypes.js';

const seed = JSON.parse(readFileSync(new URL('../../../demo/seed.json', import.meta.url), 'utf8'));
const byRef = new Map(seed.issues.map((issue) => [issue.ref, issue]));
const keyOf = new Map(seed.createOrder.map((ref, index) => [ref, `PAY-${index + 1}`]));
const PAY1 = byRef.get('epic-refunds');
const PAY2 = byRef.get('epic-reconcile');

/** Search results: the seed issues, then PAY-46 from the live site. */
const SEARCH = [
  { key: 'PAY-46', summary: 'Refund ledger rounding needs a decision from finance', status: 'To Do' },
  ...seed.createOrder.map((ref) => ({ key: keyOf.get(ref), summary: byRef.get(ref).summary, status: 'To Do' })),
];

/**
 * @param {Array<any>} [steps] What the summarize step lists.
 */
function pay2Ctx(steps = []) {
  return {
    run: { runId: 'r2', epicKey: 'PAY-2', projectKey: 'PAY', goal: seed.demo.relatedGoal, status: 'running' },
    store: { async listSteps() { return steps; } },
    jira: {
      async searchIssues() { return SEARCH; },
      // The seed links PAY-2 to PAY-1 (Relates). PAY-1 is still open.
      async getIssueLinks() {
        return [{ key: 'PAY-1', summary: PAY1.summary, status: 'In Progress', type: 'Relates', direction: 'outward' }];
      },
    },
    llm: { disabled: true },
    now: () => 1_700_000_000_000,
    loadEpic: async () => ({ summary: PAY2.summary, description: PAY2.description }),
  };
}

/**
 * @param {number} idx
 * @param {string} title
 * @param {string} workerType
 * @param {Record<string, any>} [extra]
 */
function step(idx, title, workerType, extra = {}) {
  return { stepId: `s${idx}`, runId: 'r2', idx, title, workerType, wave: 1, input: {}, attempt: 0, status: 'running', ...extra };
}

/**
 * @param {string} name
 * @param {string} title
 */
function checklistOutput(name, title) {
  const { summary, result, notes } = runChecklist({
    skill: loadSkill(name),
    brief: { objective: '' },
    step: { title },
    run: { goal: seed.demo.relatedGoal },
    epicText: PAY2.description,
  });
  return { summary, result, notes, generator: 'fallback', model: null };
}

/** The live PAY-2 plan: five work steps and one approval gate, all done. */
async function pay2Steps() {
  const ctx = pay2Ctx();
  const done = async (row, produced) => ({ ...row, status: 'done', output: produced.output ?? produced });
  return [
    await done(step(0, 'Research refund reconciliation', 'research'), await researchWorker(step(0, 'Research refund reconciliation', 'research'), ctx)),
    await done(step(1, 'Review delivery risks', 'risk-review'), checklistOutput('risk-review', 'Review delivery risks')),
    await done(step(2, 'Approve the reconciliation spec', 'approval'), gateApprovalOutput({ actor: 'acct-judge' })),
    await done(step(3, 'Draft refund reconciliation spec', 'draft-spec'), await draftSpecWorker(step(3, 'Draft refund reconciliation spec', 'draft-spec'), ctx)),
    await done(step(4, 'Check implementation dependencies', 'check-deps'), await checkDepsWorker(step(4, 'Check implementation dependencies', 'check-deps'), ctx)),
    await done(step(5, 'Create test plan', 'test-plan'), checklistOutput('test-plan', 'Create test plan')),
  ];
}

/** Wording a reader cannot act on. None of it may appear in either comment. */
const NOT_FOR_READERS = /\(s\)|check\(s\)|risk-review:|test-plan:|\b1 acceptance criteria\b|Effort is|Decision: (ask|spawn|stop)|: completed$|^\d+ [a-z-]+ /m;

test('PAY-2 model off: the [Conductor memory] comment counts work, not the gate, and names no skill', async () => {
  const steps = await pay2Steps();
  const result = await summarizeWorker(step(6, 'Summarize', 'summarize'), pay2Ctx(steps));
  const comment = buildMemoryComment({ summary: result.output.summary, decisions: result.output.decisions });
  assert.equal(comment.bodyText, [
    '[Conductor memory]',
    '',
    'Run "Reconcile refund ledger" completed 5 steps.',
    '- Research refund reconciliation: Found 6 related issues: PAY-46 Refund ledger rounding needs a decision from finance; PAY-1 Ship payment refunds; PAY-3 Define the refund API; PAY-4 Write the refund ledger…',
    '- Review delivery risks: 3 risks to check. First: Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.',
    '- Approve the reconciliation spec: approved.',
    '- Draft refund reconciliation spec: 1 acceptance criterion. First: Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.',
    '- Check implementation dependencies: 1 linked issue on PAY-2; 1 not done, 0 blocking.',
    '- Create test plan: 3 test cases. First: The main flow works end to end with valid input',
  ].join('\n'));
  assert.doesNotMatch(comment.bodyText, NOT_FOR_READERS);
  // The ADF Jira shows carries the same summary paragraph.
  assert.equal(comment.bodyAdf.content[1].content[0].text, result.output.summary);
});

test('a single acceptance criterion and a single related issue read in the singular', async () => {
  const { stepGist } = await import('../../run/digest.js');
  assert.equal(
    stepGist({ title: 'Draft', output: { acceptanceCriteria: ['Keep one refund per payment id.'] } }, 200),
    '1 acceptance criterion. First: Keep one refund per payment id.',
  );
  assert.equal(stepGist({ title: 'Research', output: { issues: [{}] } }, 200), '1 related issue');
});

test('remembered decisions read as sentences, not as tags', () => {
  const comment = buildMemoryComment({
    summary: 'Run "Reconcile refund ledger" completed 1 step.',
    decisions: [
      { text: 'Keep one refund per payment id.', type: 'decision' },
      { text: 'Ask finance before changing rounding.', type: 'lesson' },
    ],
  });
  assert.match(comment.bodyText, /\nRemembered:\n- Decision: Keep one refund per payment id\.\n- Lesson: Ask finance before changing rounding\.$/);
  assert.doesNotMatch(comment.bodyText, /\[decision\]|\[lesson\]/);
  const items = comment.bodyAdf.content[2].content.map((item) => item.content[0].content[0].text);
  assert.deepEqual(items, ['Decision: Keep one refund per payment id.', 'Lesson: Ask finance before changing rounding.']);
});

test('PAY-2 model off: the [Conductor wave] report says what was flagged and what happens next', async () => {
  const steps = await pay2Steps();
  const digest = compressWave(1, steps);
  const decision = deterministicDecision({ goal: seed.demo.relatedGoal, projectKey: 'PAY', wave: 1, steps, existingSteps: steps.length });
  // postWaveReport passes the work steps only. The gate is listed, not counted.
  const report = buildWaveReport(decision, digest, steps.filter((row) => row.workerType !== 'approval').length);

  assert.equal(decision.action, 'ask');
  assert.equal(
    decision.why,
    'The wave needs your decision: Research refund reconciliation flagged "PAY-46 Refund ledger rounding needs a decision from finance".',
  );
  assert.equal(report.bodyText, [
    '[Conductor wave]',
    'Report back, you decide.',
    '',
    'Wave 1 finished (5 steps).',
    decision.why,
    '',
    'What the wave found',
    '- Research refund reconciliation: Found 6 related issues: PAY-46 Refund ledger rounding needs a decision from finance; PAY-1 Ship payment refunds; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates…',
    '- Review delivery risks: 3 risks to check. First: Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.',
    '- Approve the reconciliation spec: approved',
    '- Draft refund reconciliation spec: 1 acceptance criterion. First: Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.',
    '- Check implementation dependencies: 1 linked issue on PAY-2; 1 not done, 0 blocking.',
    '- Create test plan: 3 test cases. First: The main flow works end to end with valid input',
    '',
    'You decide',
    'The run is paused. Reply on this Epic with one line:',
    'conductor continue',
    'conductor stop',
    'conductor spawn: check-deps | Check the dependency this wave named',
    'Or transition this issue to Done to stop, or to In Progress to continue.',
  ].join('\n'));
  assert.doesNotMatch(report.bodyText, NOT_FOR_READERS);

  // What Jira shows: the ADF paragraphs and the found list.
  const paragraphs = report.bodyAdf.content
    .filter((block) => block.type === 'paragraph')
    .map((block) => block.content[0].text);
  assert.deepEqual(paragraphs, ['Report back, you decide.', 'Wave 1 finished (5 steps).', decision.why]);
  // The two headings are in the ADF, each right above its list.
  const headings = report.bodyAdf.content
    .map((block, at) => (block.type === 'heading' ? [block.content[0].text, at] : null))
    .filter(Boolean);
  assert.deepEqual(headings.map(([text]) => text), ['[Conductor wave]', 'What the wave found', 'You decide']);
  const foundAt = headings[1][1] + 1;
  assert.equal(report.bodyAdf.content[foundAt].type, 'bulletList');
  const found = report.bodyAdf.content[foundAt].content.map((item) => item.content[0].content[0].text);
  assert.equal(found.length, 6);
  assert.ok(found.every((line) => !NOT_FOR_READERS.test(line)), found.join('\n'));

  // The stored digest keeps the index and worker type the lead's model reads.
  assert.match(digest.text, /^Wave 1 \(6 steps\)\n0 research Research refund reconciliation: /);
});

test('the lead still reads every phrase it acts on after the rewording', () => {
  const signals = collectSignals([
    { title: 'Check deps', output: { summary: '2 linked issues on PAY-2; 1 not done. PAY-9 is an unknown dependency.' } },
    { title: 'Research', output: { summary: 'Found 1 related issue: PAY-7 has linked bugs.' } },
  ], 'PAY');
  assert.equal(signals.ask, false);
  assert.deepEqual(signals.followUps.map((item) => item.workerType), ['check-deps', 'research']);

  const stop = deterministicDecision({ goal: seed.demo.primaryGoal, wave: 1, steps: [], existingSteps: 1 });
  assert.equal(stop.why, 'The wave covered the goal and left no follow-up, so the run stops.');
  const spawn = deterministicDecision({
    goal: seed.demo.primaryGoal,
    wave: 1,
    steps: [{ title: 'Check deps', output: { summary: 'PAY-9 is an unknown dependency.' } }],
    existingSteps: 1,
  });
  assert.equal(spawn.why, 'The wave left 1 follow-up. Caps stay at 3 waves and 8 steps.');
});

test('an approved gate reads "approved" in the wave digest, not the trigger note', () => {
  // Live, run fb2d88d3 on 2026-12-06: the gate approved by moving its child
  // to Done carried the trigger's note, and the wave report line read
  // "Approve blast radius: Transitioned to Done".
  const gate = {
    idx: 6,
    title: 'Approve blast radius',
    workerType: 'approval',
    status: 'done',
    wave: 1,
    output: { approved: true, actor: 'acct', note: 'Transitioned to Done', generator: 'human' },
  };
  const digest = compressWave(1, [gate]);
  assert.match(digest.text, /\n6 approval Approve blast radius: approved$/);
  assert.doesNotMatch(digest.text, /Transitioned to/);
});
