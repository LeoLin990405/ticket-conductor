import test from 'node:test';
import assert from 'node:assert/strict';

import { goalRequirements, relevantRequirements } from '../requirements.js';
import { runChecklist } from '../../skills/procedures.js';
import { displayGoal } from '../../frontend/status.js';
import { goalWithPlaybookName, PLAYBOOK_NAME_MARK } from '../../memory/playbook.js';

// The PAY-1 description from demo/seed.json, as the live agent used it.
const PAY_GOAL = 'Ship partial and full refunds for captured payments. A refund is idempotent on the payment id. A partial refund cannot exceed the captured amount. One ledger line is written per successful refund, and a duplicate request returns that same line. The webhook refund.succeeded must keep the original ledger line when it is delivered twice. The payments service owns capture. This Epic owns the refund API, the ledger line, and the webhook handler.';

test('goalRequirements keeps the rule sentences and drops the playbook line', () => {
  const goal = goalWithPlaybookName(PAY_GOAL, 'ship-refunds');
  const rules = goalRequirements(goal);
  assert.ok(rules.includes('A refund is idempotent on the payment id.'));
  assert.ok(rules.includes('A partial refund cannot exceed the captured amount.'));
  // "refund.succeeded" is one token, not a sentence break.
  assert.ok(rules.some((rule) => rule.includes('refund.succeeded must keep the original ledger line')));
  assert.ok(rules.every((rule) => !rule.includes(PLAYBOOK_NAME_MARK)));
});

test('goalRequirements returns every sentence when none states a rule', () => {
  assert.deepEqual(goalRequirements('Improve onboarding docs. Add screenshots.'), [
    'Improve onboarding docs.',
    'Add screenshots.',
  ]);
  assert.deepEqual(goalRequirements(''), []);
});

test('relevantRequirements picks the sentences that share words with the step', () => {
  const rules = goalRequirements(PAY_GOAL);
  const webhook = relevantRequirements(rules, 'Draft Webhook Handler Spec refund.succeeded duplicate delivery', 2);
  assert.ok(webhook.some((rule) => rule.includes('refund.succeeded')));
  assert.ok(webhook.length <= 2);
  // No overlap still returns the Epic's own rules, never an empty spec.
  assert.deepEqual(relevantRequirements(rules, 'zzz', 2), rules.slice(0, 2));
});

test('a checklist lists different lines for a different Epic', () => {
  const skill = {
    name: 'risk-review',
    body: '## Checklist\n- A retry must not repeat a write the first attempt already made\n',
  };
  const brief = { objective: 'Review delivery risks' };
  const refunds = runChecklist({ skill, brief, step: { title: 'Review risks' }, run: { goal: PAY_GOAL } });
  const onboarding = runChecklist({
    skill,
    brief,
    step: { title: 'Review risks' },
    run: { goal: 'New hires must get laptop access on day one. Each request needs a manager approval.' },
  });
  assert.ok(refunds.notes.some((note) => note.startsWith('Risk if missed: ') && /refund|ledger|payment/.test(note)));
  assert.ok(onboarding.notes.some((note) => /manager approval/.test(note)));
  assert.ok(onboarding.notes.every((note) => !/refund/.test(note)));
});

test('displayGoal hides the playbook line with the same marker the memory module writes', () => {
  const stored = goalWithPlaybookName('Ship payment refunds.', 'ship-refunds');
  assert.ok(stored.includes(PLAYBOOK_NAME_MARK));
  assert.equal(displayGoal(stored), 'Ship payment refunds.');
  assert.equal(displayGoal('No marker here.'), 'No marker here.');
  assert.equal(displayGoal(undefined), '');
});

test('an access rule without must or should still makes the three-line spec', () => {
  // TMG-1 on the demo site, 2026-12-04: draft-spec kept three lines and the
  // permission rule, which says "can only", was the one it dropped.
  const epic = "Finance needs a CSV export of each month's invoices. The export must include invoice id, customer, amount, currency and status. It must finish within 30 seconds for 10,000 invoices. A user can only export invoices from accounts they can see. The file name must include the month.";
  const top3 = goalRequirements(epic).slice(0, 3);
  assert.ok(top3.includes('A user can only export invoices from accounts they can see.'), top3.join(' | '));
  assert.ok(goalRequirements('Only admins can delete a ledger line.').includes('Only admins can delete a ledger line.'));
});

test('a scope sentence does not push a real rule out of a three-line spec', () => {
  // Seen in the harness on 2026-12-05: "This Epic owns the refund API..."
  // shared "refund" and "api" with the step and beat the webhook rule.
  const rules = goalRequirements(PAY_GOAL);
  const picked = relevantRequirements(rules, 'Draft the refund API spec Idempotent on payment id', 3);
  assert.equal(picked.length, 3);
  assert.ok(picked.every((rule) => !rule.startsWith('This Epic owns')), picked.join(' | '));
  assert.ok(picked.some((rule) => rule.includes('refund.succeeded must keep')), picked.join(' | '));
  // A "This feature must..." sentence still says what must happen.
  assert.ok(goalRequirements('This feature must load in two seconds. Reports are blue.').includes('This feature must load in two seconds.'));
});

test('rulesOnly returns nothing for text with no rule sentence', () => {
  const chat = 'Plan a run for PAY-1 with exactly two independent steps: 1) review delivery risks, 2) write the test plan.';
  assert.deepEqual(goalRequirements(chat, 8, { rulesOnly: true }), []);
  assert.ok(goalRequirements(chat).length > 0);
  assert.deepEqual(goalRequirements('A refund is idempotent on the payment id.', 8, { rulesOnly: true }), ['A refund is idempotent on the payment id.']);
});
