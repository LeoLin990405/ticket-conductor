/**
 * One full stop between the sentences of a sub-agent brief.
 *
 * The objective is printed under Step briefs on the panel's Run tab and on
 * the child issue. Live on development 5.57.0 (2026-12-09), TMG-1's Step
 * briefs read 'Upstream: 0: No related issues found for "Research related
 * issues"..'. On main f801df0 a goal with no full stop also ran into the
 * next sentence: "Goal: Export invoices Depends on steps 0.". These tests
 * fail on f801df0.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildBrief, clipUpstream, endSentence } from '../brief.js';

const SKILL = { tools: [], doneWhen: 'Done.', budget: {} };

function objective(step, goal) {
  return buildBrief({ skill: SKILL, step: { input: 'x', dependsOn: [], ...step }, run: { goal } }).objective;
}

test('an upstream result that ends with a full stop keeps one', () => {
  const text = objective({
    title: 'Draft the specification',
    dependsOn: [0],
    dependencyContext: [{ idx: 0, output: { summary: 'No related issues found for "Research related issues".' } }],
  }, 'Export invoices');
  assert.equal(
    text,
    'Draft the specification. Goal: Export invoices. Depends on steps 0. Upstream: 0: No related issues found for "Research related issues".',
  );
  assert.doesNotMatch(text, /\.\./);
});

test('a goal that ends with a question mark or a full stop is not given another', () => {
  assert.equal(
    objective({ title: 'Check it', dependsOn: [0] }, 'Is the capture done?'),
    'Check it. Goal: Is the capture done? Depends on steps 0.',
  );
  assert.equal(
    objective({ title: 'Summarize run: Ship refunds.' }, 'Ship refunds.'),
    'Summarize run: Ship refunds. Goal: Ship refunds.',
  );
});

test('a cut upstream result ends with an ellipsis, not a full stop', () => {
  const summary = `Found 6 related issues: ${'PAY-3 Define the refund API; '.repeat(6)}`;
  const clipped = clipUpstream(summary);
  assert.equal(clipped.length, 120);
  assert.ok(clipped.endsWith('…'));
  const text = objective({
    title: 'Draft',
    dependsOn: [0],
    dependencyContext: [{ idx: 0, output: { summary } }],
  }, 'Ship refunds');
  assert.ok(text.endsWith(`Upstream: 0: ${clipped}`));
  assert.equal(clipUpstream('  short   text '), 'short text');
});

test('endSentence', () => {
  assert.equal(endSentence('Done'), 'Done.');
  assert.equal(endSentence('Done.'), 'Done.');
  assert.equal(endSentence('Said "done."'), 'Said "done."');
  assert.equal(endSentence('Said "done".'), 'Said "done".');
  assert.equal(endSentence('Wait…'), 'Wait…');
  assert.equal(endSentence('  '), '');
});
