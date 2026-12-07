/**
 * Text a judge reads with `CONDUCTOR_LLM` off, outside the two Epic
 * comments (`epicComments.test.js` pins those).
 *
 * Each test pins one wording defect found in the 2026-12-06 audit of the
 * Run panel, the child issues and their step comments. The comment above
 * each test quotes the text before the fix.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { panelModel, previewBlastRadius } from '../blast/preview.js';
import { runProgressCopy, runStageCopy, subAgentLines, toolLabel } from '../frontend/status.js';
import { buildCreateIssuePayload } from '../run/stateMachine.js';
import { briefForStep } from '../skills/brief.js';
import { loadSkill } from '../skills/library.js';
import { runChecklist } from '../skills/procedures.js';
import { renderFullOutput } from '../skills/runSubAgent.js';
import { adfToPlainLines } from '../worker/adf.js';
import { draftSpecWorker } from '../worker/workerTypes.js';

/** The goal shape the agent sent on PAY-1: its own instruction, then the outcome. */
const INSTRUCTED_GOAL = 'Plan and run this Epic: Ship payment refunds. A refund must be idempotent on the payment id. A partial refund cannot exceed the captured amount.';

const RUN = { runId: 'r1', epicKey: 'PAY-1', projectKey: 'PAY', goal: INSTRUCTED_GOAL };

/**
 * @param {'risk-review'|'test-plan'} name
 * @returns {string}
 */
function checklistComment(name) {
  const skill = loadSkill(name);
  const output = runChecklist({
    skill,
    brief: { objective: '' },
    step: { title: name === 'risk-review' ? 'Identify delivery risks' : 'Plan refund tests' },
    run: { goal: INSTRUCTED_GOAL },
  });
  return renderFullOutput(skill, {}, { ...output, generator: 'fallback', model: null });
}

test('a checklist comment counts its lines in words, not "item(s)"', () => {
  // Before: "4 item(s):"
  const risks = checklistComment('risk-review');
  const tests = checklistComment('test-plan');
  assert.doesNotMatch(risks, /\(s\)/);
  assert.doesNotMatch(tests, /\(s\)/);
  assert.match(risks, /^\d+ risks to check:$/m);
  assert.match(tests, /^\d+ test cases:$/m);
});

test('a checklist with one line says it in the singular', () => {
  const skill = { name: 'risk-review', description: 'Delivery risks.', procedure: 'checklist' };
  const text = renderFullOutput(skill, {}, { summary: 's', notes: ['Only one'], generator: 'fallback' });
  assert.match(text, /^1 risk to check:$/m);
});

test('a checklist comment names its source the way the other step comments do', () => {
  // Before: "Source: skill risk-review (checklist, no model call)."
  const text = checklistComment('risk-review');
  const last = text.trim().split('\n').at(-1);
  assert.equal(last, 'Source: built-in rules from skills/risk-review.md, no model call.');
});

test('the model-off draft spec does not quote the agent instruction as the goal', async () => {
  // Before: 'Implement "Draft the refund spec" for the goal: Plan and run this Epic: Ship payment refunds. …'
  const ctx = {
    run: { ...RUN, status: 'running' },
    store: { async listSteps() { return []; } },
    jira: { async searchIssues() { return []; }, async getIssueLinks() { return []; } },
    now: () => 1_700_000_000_000,
    loadEpic: async () => null,
  };
  const result = await draftSpecWorker(
    { stepId: 's1', runId: 'r1', idx: 1, title: 'Draft the refund spec', workerType: 'draft-spec', input: {}, attempt: 0, status: 'running', childIssueKey: 'PAY-3' },
    ctx,
  );
  const comment = result.effects.find((effect) => effect.kind === 'comment');
  const adfText = adfToPlainLines(comment.payload.bodyAdf);
  for (const text of [comment.payload.bodyText, adfText, ...result.output.acceptanceCriteria]) {
    assert.doesNotMatch(text, /Plan and run|this Epic:/i, text);
  }
  assert.match(comment.payload.bodyText, /for the goal: Ship payment refunds\./);
});

test('the progress line says a gate waits for approval, not for earlier steps', () => {
  // Before: "1 of 3 planned steps done · 1 waiting for earlier steps · …"
  // while the plan row said "waits for a person to move PAY-5 to Done".
  const steps = [
    { idx: 0, title: 'Research', workerType: 'research', status: 'done', dependsOn: [] },
    { idx: 1, title: 'Draft', workerType: 'draft-spec', status: 'waiting', dependsOn: [0, 2] },
    { idx: 2, title: 'Approve blast radius', workerType: 'approval', status: 'waiting', dependsOn: [0], childIssueKey: 'PAY-5' },
    { idx: 3, title: 'Summary', workerType: 'summarize', status: 'queued', dependsOn: [] },
  ];
  assert.equal(
    runProgressCopy(steps, 'running'),
    '1 of 3 planned steps done · 1 waiting for approval · 1 waiting for earlier steps · summary waits for the steps',
  );
  // A gate whose own inputs are not done yet still waits for earlier steps.
  const early = steps.map((step) => (step.idx === 0 ? { ...step, status: 'running' } : step));
  assert.equal(
    runProgressCopy(early, 'running'),
    '0 of 3 planned steps done · 1 running · 2 waiting for earlier steps · summary waits for the steps',
  );
});

test('the finished banner does not say the approval step wrote a result comment', () => {
  // Before: "3 child issues were made: … Each step wrote its result as a
  // comment on its own child issue." The approval issue gets no comment.
  const detail = {
    run: { status: 'done', epicKey: 'PAY-1' },
    steps: [
      { idx: 0, workerType: 'research', status: 'done', childIssueKey: 'PAY-2' },
      { idx: 1, workerType: 'approval', status: 'done', childIssueKey: 'PAY-3' },
      { idx: 2, workerType: 'summarize', status: 'done', childIssueKey: 'PAY-4' },
    ],
    effects: [],
  };
  const body = runStageCopy(detail).body;
  assert.match(body, /Each step except the approval wrote its result as a comment on its own child issue\./);
  // Without a gate the sentence is unchanged.
  const plain = runStageCopy({ ...detail, steps: [detail.steps[0], detail.steps[2]] }).body;
  assert.match(plain, /Each step wrote its result as a comment on its own child issue\./);
});

/**
 * @param {{title: string, workerType: string, idx?: number, dependsOn?: number[]}} step
 * @returns {string}
 */
function childDescription(step) {
  const row = { stepId: `s${step.idx ?? 0}`, idx: 0, dependsOn: [], input: '', status: 'queued', ...step };
  const prepared = briefForStep(row, RUN);
  return buildCreateIssuePayload(RUN, { ...row, brief: prepared.brief, skill: prepared.skill }).description;
}

test('a child issue description does not quote the agent instruction', () => {
  // Before: "Goal: Plan and run this Epic: Ship payment refunds. …" and
  // "Objective: Find related issues. Goal: Plan and run this Epic: …"
  const text = childDescription({ title: 'Find related issues', workerType: 'research' });
  assert.doesNotMatch(text, /Plan and run|this Epic:/i, text);
  assert.match(text, /^Goal: Ship payment refunds\./);
  assert.match(text, /^Objective: Find related issues\. Goal: Ship payment refunds\./m);
  // The panel's Step briefs read the same stored objective.
  const lines = subAgentLines({ idx: 0, workerType: 'research', brief: briefForStep({ idx: 0, title: 'Find related issues', workerType: 'research', dependsOn: [] }, RUN).brief });
  assert.doesNotMatch(lines[0], /Plan and run/);
});

test('a child issue description names tools and limits the way the panel does', () => {
  // Before: "Allowed tools: searchIssues" and
  // "Budget: 4 tool calls, 2048 output bytes, 1 repair"
  const text = childDescription({ title: 'Find related issues', workerType: 'research' });
  assert.match(text, new RegExp(`^Allowed tools: ${toolLabel('searchIssues')}$`, 'm'));
  assert.match(text, /^Limits: 4 Jira lookups, 2 KB of output, 1 automatic fix$/m);
  assert.doesNotMatch(text, /searchIssues|output bytes|\brepair\b/);
});

test('the child issue and the panel use the same name for every Jira tool', () => {
  const deps = childDescription({ title: 'Check links', workerType: 'check-deps' });
  const allowed = deps.match(/^Allowed tools: (.+)$/m)?.[1] || '';
  const pack = loadSkill('check-deps');
  assert.ok(pack.tools.length > 0);
  assert.equal(allowed, pack.tools.map((tool) => toolLabel(tool)).join(', '));
  for (const tool of ['searchIssues', 'getIssueLinks', 'getIssueText']) {
    assert.notEqual(toolLabel(tool), tool, `${tool} has a panel label`);
  }
});

test('an approval child issue says how to approve it', () => {
  // Before: the description named the goal and the step, and its brief said
  // "A person approves this gate. The step worker does not complete it."
  // Nothing on the issue said to move it to Done.
  const text = childDescription({ title: 'Approve blast radius', workerType: 'approval', idx: 3 });
  assert.match(text, /To approve, move this issue to Done\./);
  assert.doesNotMatch(text, /step worker|0 Jira lookups/);
});

test('the blast radius table names the child issue a comment goes on', () => {
  // Before: "Child issue of step 0" in the Where column.
  const steps = [
    { stepId: 's0', idx: 0, title: 'Find related issues', workerType: 'research', dependsOn: [], status: 'queued' },
    { stepId: 's1', idx: 1, title: 'Draft the refund spec', workerType: 'draft-spec', dependsOn: [0], status: 'queued' },
  ];
  const model = panelModel(previewBlastRadius({ run: RUN, steps }));
  const where = model.rows
    .filter((row) => row.cells[0].content === 'Add comment')
    .map((row) => row.cells[1].content);
  assert.deepEqual(where, [
    'Child issue "Find related issues"',
    'Child issue "Draft the refund spec"',
    'PAY-1 (the Epic)',
  ]);
});
