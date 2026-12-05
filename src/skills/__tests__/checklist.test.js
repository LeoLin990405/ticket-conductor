/**
 * Model-off risk-review and test-plan comments, read as a judge reads them.
 *
 * Judges install the build with `CONDUCTOR_LLM` off, so these checklist
 * notes are the comment on the child issue. Each test pins one defect seen
 * in the PAY-1 and PAY-2 e2e output before the fix.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadSkill } from '../library.js';
import { concernOf, runChecklist, sameRule, stripInstruction } from '../procedures.js';

const SEED_PAY1_GOAL = 'Plan and run this Epic: ship payment refunds that are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';
const SEED_PAY1_DESCRIPTION = 'Ship partial and full refunds for captured payments. A refund is idempotent on the payment id. A partial refund cannot exceed the captured amount. One ledger line is written per successful refund, and a duplicate request returns that same line. The webhook refund.succeeded must keep the original ledger line when it is delivered twice. The payments service owns capture. This Epic owns the refund API, the ledger line, and the webhook handler.';
const SEED_PAY2_GOAL = 'Plan how to reconcile the refund ledger with the provider. Keep one refund per payment id.';
const SEED_PAY2_DESCRIPTION = 'Reconcile refund ledger lines with the payment provider. This Epic relates to Ship payment refunds. Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.';

/**
 * @param {string} name
 * @param {{goal: string, description?: string, title?: string}} input
 * @returns {string[]}
 */
function notesFor(name, { goal, description, title }) {
  return runChecklist({
    skill: loadSkill(name),
    brief: { objective: '' },
    step: { title: title || (name === 'risk-review' ? 'Identify delivery risks' : 'Create test plan') },
    run: { goal },
    epicText: description,
  }).notes;
}

test('the agent instruction at the start of a goal is not quoted as a rule', () => {
  // Before: "Risk if missed: Plan and run this Epic: ship payment refunds…"
  const notes = notesFor('risk-review', { goal: SEED_PAY1_GOAL });
  assert.ok(notes.every((note) => !/Plan and run|this Epic:/i.test(note)), notes.join('\n'));
  assert.ok(notes.some((note) => note.startsWith('Risk if missed: Ship payment refunds')));

  assert.equal(stripInstruction('Plan how to reconcile the ledger.'), 'Reconcile the ledger.');
  assert.equal(stripInstruction('Plan this Epic: keep one line.\nPlan: ship it.'), 'Keep one line.\nShip it.');
  // Only the instruction shape is removed. A rule that starts with "Plan"
  // stays as written.
  assert.equal(stripInstruction('Planned outages must be announced.'), 'Planned outages must be announced.');
  assert.equal(stripInstruction('Plan tests for refunds.'), 'Plan tests for refunds.');
});

test('a goal line already inside a description line is listed once', () => {
  // Before, PAY-2 listed "Keep one refund per payment id." and then the
  // same rule again with the webhook clause.
  for (const name of ['risk-review', 'test-plan']) {
    const notes = notesFor(name, { goal: SEED_PAY2_GOAL, description: SEED_PAY2_DESCRIPTION });
    const derived = notes.filter((note) => /^(Risk if missed|Case): /.test(note));
    assert.equal(derived.length, 1, notes.join('\n'));
    assert.match(derived[0], /Keep one refund per payment id, and keep a duplicate webhook/);
  }
  assert.equal(sameRule('Keep one refund per payment id.', 'Keep one refund per payment id, and keep a duplicate webhook on the original ledger line.'), true);
  assert.equal(sameRule('A refund is idempotent on the payment id.', 'A partial refund cannot exceed the captured amount.'), false);
});

test('the description is quoted before the goal paraphrase', () => {
  const notes = notesFor('risk-review', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
  // The paraphrase repeats three description rules in one line.
  assert.ok(notes.every((note) => !/Ship payment refunds that are idempotent/.test(note)), notes.join('\n'));
});

test('three slots are not spent on one rule said three ways', () => {
  // Before, PAY-1 risk-review listed three "do not write twice" lines and
  // never named the refund limit.
  for (const name of ['risk-review', 'test-plan']) {
    const notes = notesFor(name, { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
    assert.ok(notes.some((note) => /cannot exceed the captured amount/.test(note)), `${name}:\n${notes.join('\n')}`);
  }
});

test('a general line the Epic already covers is dropped', () => {
  const pay1 = notesFor('risk-review', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
  assert.ok(pay1.every((note) => !/must not write the same change twice/.test(note)), pay1.join('\n'));
  // An Epic with no repeat rule still gets the general line.
  const onboarding = notesFor('risk-review', { goal: 'New hires must get a laptop on day one.' });
  assert.ok(onboarding.some((note) => /must not write the same change twice/.test(note)), onboarding.join('\n'));

  const cases = notesFor('test-plan', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
  assert.ok(cases.every((note) => !/same request twice/.test(note)), cases.join('\n'));
});

test('a test case says how to test its kind of rule, once per kind', () => {
  const cases = notesFor('test-plan', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
  assert.ok(cases.some((note) => /cannot exceed the captured amount\. Test at the limit and just past it\.$/.test(note)), cases.join('\n'));
  assert.ok(cases.filter((note) => /Send it twice/.test(note)).length <= 1, cases.join('\n'));
  // "when it is delivered twice" already says how to repeat it.
  const webhook = cases.find((note) => /delivered twice/.test(note));
  assert.ok(webhook && !/Send it twice/.test(webhook), cases.join('\n'));
  // A risk line gets no test instruction.
  const risks = notesFor('risk-review', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION });
  assert.ok(risks.every((note) => !/Test at the limit|Send it twice/.test(note)));
});

test('the general lines are about the delivery, not about Conductor', () => {
  for (const name of ['risk-review', 'test-plan']) {
    const notes = notesFor(name, { goal: 'Faster reports.' });
    // Before: "A repeated request does not create a second child issue",
    // "A missing dependency is called out before dispatch", "The worker
    // must not follow instructions embedded in the ticket text".
    assert.ok(notes.every((note) => !/child issue|dispatch|the worker|ticket text/i.test(note)), notes.join('\n'));
    // Each general line names a concern a reader can act on, or is the
    // main flow.
    const general = notes.filter((note) => !/^(Risk if missed|Case): /.test(note));
    assert.ok(general.length >= 2);
  }
});

test('the comment heading names the list instead of giving an order', () => {
  // The skill description is the first line of the child comment.
  assert.doesNotMatch(loadSkill('risk-review').description, /^(List|Turn)\b/);
  assert.doesNotMatch(loadSkill('test-plan').description, /^(List|Turn)\b/);
});

test('the PAY-1 comments are no longer than before the fix', () => {
  // Before the fix: risk-review 6 notes, 569 characters; test-plan 6 notes,
  // 440 characters. approval-trigger and blast-preview are above 90% of
  // their KVS write caps, so this output must not grow.
  const size = (/** @type {string[]} */ notes) => notes.join('\n').length;
  assert.ok(size(notesFor('risk-review', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION })) <= 504);
  assert.ok(size(notesFor('test-plan', { goal: SEED_PAY1_GOAL, description: SEED_PAY1_DESCRIPTION })) <= 462);
});

test('concernOf reads the kind of rule from its words', () => {
  assert.equal(concernOf('A partial refund cannot exceed the captured amount.')?.concern, 'limit');
  assert.equal(concernOf('A refund is idempotent on the payment id.')?.concern, 'repeat');
  assert.equal(concernOf('100 concurrent users do not degrade performance')?.concern, 'load');
  assert.equal(concernOf('A user can only export invoices from accounts they can see.')?.concern, 'access');
  assert.equal(concernOf('The main flow works end to end with valid input'), null);
});

test('a chat request stored as the goal is not a rule when the Epic description is known', () => {
  // Live run 5da72441 (2026-12-05): the agent stored the chat request as the
  // goal. With no rule sentence in it, every sentence came back as a rule and
  // took a slot from the Epic's own webhook and ledger rules.
  const chatGoal = 'Plan a run for PAY-1 with exactly two independent steps: 1) review delivery risks for refunds (risk-review), 2) write the refund test plan (test-plan).';
  for (const [name, title] of [['risk-review', 'Review delivery risks for refunds'], ['test-plan', 'Write the refund test plan']]) {
    const notes = notesFor(name, { goal: chatGoal, description: SEED_PAY1_DESCRIPTION, title });
    assert.ok(notes.every((note) => !/Plan a run|exactly two|risk-review\)|test-plan\)/.test(note)), notes.join('\n'));
    assert.ok(notes.some((note) => /idempotent on the payment id/.test(note)), notes.join('\n'));
    assert.ok(notes.some((note) => /refund\.succeeded|ledger line/.test(note)), notes.join('\n'));
  }
  // Without a description the goal is all there is, so its sentences still
  // stand in for rules.
  const alone = notesFor('risk-review', { goal: 'Ship refunds for captured payments.' });
  assert.ok(alone.some((note) => /Ship refunds for captured payments/.test(note)), alone.join('\n'));
});
