/**
 * Model-off content defects seen live on development 5.45.0 (2026-12-07),
 * runs b8ae342f and 96c3add3 on PAY-1, child issues PAY-86 to PAY-95.
 *
 * With `CONDUCTOR_LLM` off, every child comment and Epic comment comes from
 * built-in rules. Each test below pins one defect a judge would see. The
 * comment above each test quotes the text before the fix.
 *
 * Only Jira is faked. The workers, the checklist procedure and the blast
 * preview are the real functions.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { panelModel, previewBlastRadius } from '../blast/preview.js';
import { buildBrief } from '../skills/brief.js';
import { loadSkill } from '../skills/library.js';
import { leadRule, runChecklist } from '../skills/procedures.js';
import { renderFullOutput } from '../skills/runSubAgent.js';
import { depsFocus, stepCriteria } from '../worker/content.js';
import { goalRequirements } from '../worker/requirements.js';
import {
  checkDepsWorker,
  draftSpecWorker,
  researchWorker,
  summarizeWorker,
} from '../worker/workerTypes.js';

const seed = JSON.parse(readFileSync(new URL('../../demo/seed.json', import.meta.url), 'utf8'));
const PAY1 = seed.issues.find((issue) => issue.ref === 'epic-refunds');
const keyOf = new Map(seed.createOrder.map((ref, index) => [ref, `PAY-${index + 1}`]));
const SEED_ISSUES = seed.createOrder.map((ref) => {
  const issue = seed.issues.find((row) => row.ref === ref);
  return { key: keyOf.get(ref), summary: issue.summary, status: 'To Do', labels: issue.labels };
});
const PLAN = seed.demo.planSteps;

/** The goal the starter chip stores: the agent's instruction, then the Epic title. */
const STARTER_GOAL = `Plan and run this Epic: ${PAY1.summary}`;
/** The goal docs/RECORDING.md types for every PAY-1 plan. */
const RECORDING_GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

/**
 * @param {{goal?: string, links?: Record<string, Array<any>>, withEpic?: boolean, steps?: Array<any>}} [options]
 */
function pay1Ctx({ goal = RECORDING_GOAL, links, withEpic = true, steps = [] } = {}) {
  const linkTable = links ?? {
    'PAY-1': [{ key: 'PAY-2', summary: 'Reconcile refund ledger', status: 'To Do', type: 'Relates', direction: 'inward' }],
  };
  return {
    run: { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal, status: 'running' },
    store: { async listSteps() { return steps; } },
    jira: {
      // A plan JQL on the label returns the Epic too: PAY-1 has the label.
      async searchIssues(jql) {
        const rows = /labels = refunds/.test(jql)
          ? SEED_ISSUES.filter((issue) => issue.labels.includes('refunds'))
          : SEED_ISSUES.filter((issue) => issue.key !== 'PAY-1');
        return rows.map(({ key, summary, status }) => ({ key, summary, status }));
      },
      async getIssueLinks(key) {
        return linkTable[key] ?? [];
      },
    },
    llm: { disabled: true },
    now: () => 1_700_000_000_000,
    ...(withEpic ? { loadEpic: async () => ({ summary: PAY1.summary, description: PAY1.description }) } : {}),
  };
}

/**
 * @param {number} idx
 */
function planStep(idx) {
  return { stepId: `s${idx}`, runId: 'r1', idx, attempt: 0, status: 'running', dependsOn: [], ...PLAN[idx] };
}

// Defect 1. Before: both check-deps steps of the L4 plan printed
// "1 linked issue on PAY-1; 1 not done, 0 blocking." word for word.
test('two check-deps steps on one Epic say what each of them checks', async () => {
  const capture = await checkDepsWorker(planStep(2), pay1Ctx());
  const webhook = await checkDepsWorker(planStep(4), pay1Ctx());
  assert.equal(capture.output.summary, '1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "capture".');
  assert.equal(webhook.output.summary, '1 linked issue on PAY-1; 1 not done, 0 blocking. None of them mentions "duplicate".');
  assert.notEqual(capture.effects[0].payload.bodyText, webhook.effects[0].payload.bodyText);
  // The starter goal does not use "webhook", so that word counts as the
  // step's own subject there.
  const starter = await checkDepsWorker(planStep(4), pay1Ctx({ goal: STARTER_GOAL }));
  assert.match(starter.output.summary, /mentions "duplicate" or "webhook"\.$|PAY-2 mentions "ledger"\.$/);
});

test('check-deps names the linked issue that mentions the step subject', () => {
  const links = [
    { key: 'PAY-2', summary: 'Reconcile refund ledger' },
    { key: 'PAY-6', summary: 'Confirm dependency on payment capture' },
  ];
  assert.equal(
    depsFocus({ title: 'Check the payment capture dependency', input: 'Refunds require a captured payment.' }, RECORDING_GOAL, links),
    'PAY-6 mentions "capture".',
  );
  // No links: the sentence still names this step's subject.
  assert.equal(
    depsFocus({ title: 'Check the payment capture dependency' }, RECORDING_GOAL, []),
    'Nothing linked blocks "capture".',
  );
  // A title with no subject of its own adds nothing.
  assert.equal(depsFocus({ title: 'Check implementation dependencies' }, RECORDING_GOAL, links), '');
  // No subject and no links: the last sentence says what the empty link
  // list proves (PAY-110 on PAY-21 read only "No linked issues on PAY-21.").
  assert.equal(depsFocus({ title: 'Check the unknown dependency in PAY-21' }, RECORDING_GOAL, []), 'No dependency is recorded for it in Jira yet.');
  // With links and no subject, the count sentence is the whole line.
  assert.equal(depsFocus({ title: 'Check the unknown dependency in PAY-21' }, RECORDING_GOAL, links), '');
});

test('check-deps checks an issue key the step input names, inside the project only', async () => {
  const links = {
    'PAY-1': [],
    'PAY-5': [{ key: 'PAY-4', summary: 'Write the refund ledger line', status: 'To Do', type: 'is blocked by', direction: 'inward' }],
  };
  const named = await checkDepsWorker(
    { ...planStep(4), input: 'Check what blocks PAY-5 before the webhook fix.' },
    pay1Ctx({ links }),
  );
  assert.equal(named.output.issueKey, 'PAY-5');
  assert.match(named.output.summary, /^1 linked issue on PAY-5; 1 not done, 1 blocking\./);
  // Another project's key is not read: the read runs as the app.
  const other = await checkDepsWorker({ ...planStep(4), input: 'See OPS-9 first.' }, pay1Ctx({ links }));
  assert.equal(other.output.issueKey, 'PAY-1');
});

// Defect 2. Before: both PAY-1 specs listed the Epic's rules in the Epic's
// order and opened with "Refunds are idempotent on the payment id, …".
test('each draft-spec opens with acceptance criteria from its own step', async () => {
  const api = (await draftSpecWorker(planStep(1), pay1Ctx())).output.acceptanceCriteria;
  const ledger = (await draftSpecWorker(planStep(3), pay1Ctx())).output.acceptanceCriteria;
  assert.equal(api[0], 'A partial refund cannot exceed the captured amount.');
  assert.equal(ledger[0], 'One ledger line per successful refund.');
  assert.notEqual(api[0], ledger[0]);
  assert.equal(api.length, 3);
  assert.equal(ledger.length, 3);
  // The Epic sentence that says the same as the step's own line is not
  // listed a second time.
  assert.ok(!ledger.includes('One ledger line is written per successful refund, and a duplicate request returns that same line.'), ledger.join('\n'));
});

test('stepCriteria: own rules first, then the closest Epic rule, no repeats', () => {
  const epic = goalRequirements(PAY1.description);
  assert.deepEqual(
    stepCriteria('A partial refund cannot exceed the captured amount.', epic, 'Draft the refund API partial refund', 3),
    [
      'A partial refund cannot exceed the captured amount.',
      'A refund is idempotent on the payment id.',
      'The webhook refund.succeeded must keep the original ledger line when it is delivered twice.',
    ],
  );
  // No step text: the Epic's rules, closest first.
  assert.equal(stepCriteria('', epic, 'webhook refund.succeeded delivered twice', 1)[0], 'The webhook refund.succeeded must keep the original ledger line when it is delivered twice.');
});

// Defect 3. Before: "5 risks to check. First: X" and "5 test cases.
// First: X" quoted the same rule, because both ranked the Epic's rules by
// the brief objective, which is mostly the goal.
test('the risk list and the test list never open with the same line', () => {
  const goals = [STARTER_GOAL, RECORDING_GOAL, `Plan and run this Epic: ship payment refunds that are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.`];
  const titles = [['Identify delivery risks', 'Create test plan'], ['Review refund risks', 'Write the refund test plan'], ['List refund risks', 'Plan refund tests']];
  for (const goal of goals) {
    for (const description of [PAY1.description, undefined]) {
      for (const [riskTitle, testTitle] of titles) {
        const run = { goal };
        const first = (/** @type {string} */ name, /** @type {string} */ title) => {
          const skill = loadSkill(name);
          const step = { title, input: {} };
          const output = { ...runChecklist({ skill, brief: buildBrief({ skill, step, run }), step, run, epicText: description }), generator: 'fallback', model: null };
          const list = renderFullOutput(skill, buildBrief({ skill, step, run }), output).split('\n');
          // The first list line, without its "Risk if missed:" or "Case:"
          // label and without the test instruction after the rule.
          const line = list[list.findIndex((row) => /:$/.test(row)) + 1].replace(/^- (Risk if missed|Case): /, '- ');
          return { line, summary: output.summary.replace(/^.*First: /, '') };
        };
        const risk = first('risk-review', riskTitle);
        const plan = first('test-plan', testTitle);
        const where = `${goal.slice(0, 40)} | ${description ? 'with' : 'no'} description | ${riskTitle}`;
        assert.ok(!plan.line.startsWith(risk.line.replace(/\.$/, '')), `${where}\n${risk.line}\n${plan.line}`);
        assert.ok(!plan.summary.startsWith(risk.summary.replace(/\.$/, '')), `${where}\n${risk.summary}\n${plan.summary}`);
      }
    }
  }
});

test('PAY-1 risk review opens with the repeat rule, the test plan with the limit', () => {
  const sources = [goalRequirements(PAY1.description)];
  assert.equal(leadRule(sources, 'risk-review'), 'A refund is idempotent on the payment id.');
  assert.equal(leadRule(sources, 'test-plan', ['A refund is idempotent on the payment id.']), 'A partial refund cannot exceed the captured amount.');
  // A skill with no lead order keeps its old ranking.
  assert.equal(leadRule(sources, 'security-notes'), '');
});

test('an Epic with one rule: the test plan opens with the main flow', () => {
  const run = { goal: 'Keep one refund per payment id.' };
  const notes = runChecklist({ skill: loadSkill('test-plan'), brief: { objective: '' }, step: { title: 'Create test plan' }, run }).notes;
  assert.equal(notes[0], 'The main flow works end to end with valid input');
  assert.equal(notes[1], 'Case: Keep one refund per payment id.');
  const risks = runChecklist({ skill: loadSkill('risk-review'), brief: { objective: '' }, step: { title: 'Identify delivery risks' }, run }).notes;
  assert.equal(risks[0], 'Risk if missed: Keep one refund per payment id.');
});

// Defect 4. Before: "Found 5 related issues: PAY-1 Ship payment refunds; …"
// on PAY-1's own research step.
test('research does not list the Epic as related to itself', async () => {
  const { output, effects } = await researchWorker(planStep(0), pay1Ctx());
  assert.deepEqual(output.issues.map((issue) => issue.key), ['PAY-2', 'PAY-3', 'PAY-4', 'PAY-5']);
  assert.ok(output.findings.every((finding) => finding.key !== 'PAY-1'));
  assert.equal(output.summary, 'Found 4 related issues: PAY-2 Reconcile refund ledger; PAY-3 Define the refund API; PAY-4 Write the refund ledger line; PAY-5 Duplicate refund webhook creates two ledger lines.');
  assert.doesNotMatch(effects[0].payload.bodyText, /PAY-1\b/);
});

// Defect 5. Before: 'Run "Plan and run this Epic: Ship payment refunds"
// completed 6 steps.' when the summarize step had no Epic read.
test('the run summary is named after the Epic title, not the starter instruction', async () => {
  const steps = [{ ...planStep(0), status: 'done', output: { summary: 'Found 1 related issue: PAY-3 Define the refund API.' } }];
  const result = await summarizeWorker(
    { stepId: 'sum', runId: 'r1', idx: 9, title: 'Summarize', workerType: 'summarize', input: {}, attempt: 0, status: 'running' },
    pay1Ctx({ goal: STARTER_GOAL, withEpic: false, steps }),
  );
  assert.match(result.output.summary, /^Run "Ship payment refunds" completed 1 step\.$/m);
  assert.doesNotMatch(result.output.summary, /Plan and run/);
});

// Defect 6. Before, the Rovo action JSON said "Comment on the child of step
// 0 (research-comment)" and never said how the gate is approved.
test('blast radius write summaries name the child issue and how the gate is approved', () => {
  const run = { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: RECORDING_GOAL };
  const steps = [
    { stepId: 's0', idx: 0, title: 'Find refund work already on this Epic', workerType: 'research', status: 'waiting', dependsOn: [1], input: { transitionTo: 'In Progress' } },
    { stepId: 's1', idx: 1, title: 'Approve blast radius', workerType: 'approval', status: 'waiting', dependsOn: [] },
  ];
  const card = previewBlastRadius({ run, steps });
  const summaries = card.writes.map((write) => write.summary);
  for (const summary of summaries) assert.doesNotMatch(summary, /child of step|\(research-comment\)/, summary);
  assert.ok(summaries.includes('Comment on the child issue "Find refund work already on this Epic": research findings'), summaries.join('\n'));
  assert.ok(summaries.includes('Transition the child issue "Find refund work already on this Epic" to In Progress'), summaries.join('\n'));
  assert.ok(summaries.includes('Create Sub-task "Approve blast radius" under PAY-1. To approve, a person moves it to Done.'), summaries.join('\n'));
  assert.match(card.gate.reason, /already in the plan; a person approves it by moving its child issue to Done$/);
  // The panel's Where column stays the issue alone; its Content column says
  // how the approval child works.
  const row = panelModel(card).rows.find((item) => item.cells[2].content.startsWith('Approval issue'));
  assert.equal(row.cells[1].content, 'Sub-task "Approve blast radius" under PAY-1');
  assert.equal(JSON.stringify(card).includes('Comment on the child of step'), false);
});

// Defect 7. Before: "so steps 0, 1 wait for a person to approve first."
test('the gate note names each waiting step by its title', () => {
  const run = { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: RECORDING_GOAL };
  const steps = PLAN.map((row, idx) => ({ stepId: `s${idx}`, idx, status: 'queued', dependsOn: [], ...row }));
  const card = previewBlastRadius({ run, steps });
  assert.equal(card.gate.insert, true);
  const note = panelModel(card).gateNote;
  assert.match(note, /steps 0 \("Find refund work already on this Epic"\), 1 \("Draft the refund API"\), .* and 5 \("List decisions to remember"\) wait for a person to approve first\. To approve, move the approval issue to Done\.$/);
});
