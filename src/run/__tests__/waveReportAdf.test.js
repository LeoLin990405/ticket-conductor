/**
 * The `[Conductor wave]` comment Jira shows is `bodyAdf`
 * (src/effects/jira.js posts it when it is set). docs/RECORDING.md shot 3
 * quotes the headings "What the wave found" and "You decide". They were in
 * `bodyText` only, so the comment on PAY-1 had neither (dress rehearsal,
 * development 5.46.0, run bc18cbf5).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { buildWaveReport } from '../leadLoop.js';

/** Every heading and text line of an ADF tree, in document order. */
function adfLines(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.type === 'heading') {
    out.push(`# ${node.content.map((child) => child.text).join('')}`);
    return out;
  }
  if (node.type === 'text') {
    out.push(node.text);
    return out;
  }
  for (const child of node.content || []) adfLines(child, out);
  return out;
}

const DIGEST = {
  wave: 1,
  text: [
    'Wave 1 (3 steps)',
    '0 research Find refund work already on this Epic: Found 4 related issues: PAY-2, PAY-3, PAY-4, PAY-5.',
    '1 draft-spec Draft the refund API: 3 acceptance criteria. First: A refund is idempotent on the payment id.',
    '2 check-deps Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking.',
  ].join('\n'),
};

test('wave report ADF: both headings, each above its own lines (stop)', () => {
  const report = buildWaveReport(
    { action: 'stop', why: 'The wave covered the goal and left no follow-up, so the run stops.' },
    DIGEST,
    3,
  );
  assert.deepEqual(adfLines(report.bodyAdf), [
    '# [Conductor wave]',
    'Report back, you decide.',
    'Wave 1 finished (3 steps).',
    'The wave covered the goal and left no follow-up, so the run stops.',
    '# What the wave found',
    'Find refund work already on this Epic: Found 4 related issues: PAY-2, PAY-3, PAY-4, PAY-5.',
    'Draft the refund API: 3 acceptance criteria. First: A refund is idempotent on the payment id.',
    'Check the payment capture dependency: 1 linked issue on PAY-1; 1 not done, 0 blocking.',
    '# You decide',
    'The lead is stopping the run. A summary comment follows.',
  ]);
  // The plain text keeps the same two headings.
  assert.match(report.bodyText, /\nWhat the wave found\n- Find refund work/);
  assert.match(report.bodyText, /\nYou decide\nThe lead is stopping the run\./);
});

test('wave report ADF: "You decide" heads the reply lines when the lead asks', () => {
  const report = buildWaveReport({ action: 'ask', why: 'The wave named a dependency to check.' }, DIGEST, 3);
  const lines = adfLines(report.bodyAdf);
  const at = lines.indexOf('# You decide');
  assert.ok(at > lines.indexOf('# What the wave found'));
  assert.deepEqual(lines.slice(at + 1, at + 3), ['The run is paused. Reply on this Epic with one line:', 'conductor continue']);
});
