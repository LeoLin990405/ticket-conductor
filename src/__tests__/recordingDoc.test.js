/**
 * Doc guard for docs/RECORDING.md, the page the owner follows to film the
 * demo video with the model off.
 *
 * The runbook quotes panel and Epic comment text word for word, so the
 * owner can tell on camera whether a take is right. The first version
 * quoted main at 563e0a8. Three PRs then changed that text (#135 plan row
 * hints, #136 Epic comment wording, #140 the approved gate line). The page
 * kept the old words until someone re-read it by hand.
 *
 * This test runs the real copy functions on small inputs and checks that
 * each result still appears in the runbook. It covers a handful of strings
 * that each shot depends on, not every quote:
 *
 * - Plan row hints (`planRowAfter`): before Dispatch, on a waiting gate,
 *   behind the gate, and on a copied fork step.
 * - Hovers (`stepWhy`): before Dispatch, and on a queued or running retry.
 * - The planning banner title, the finished progress line, and the
 *   progress line while the approval gate waits.
 * - The wave report: the stop reason, its two headings, and its last line.
 * - The approved gate line in the wave digest.
 *
 * If this fails after a copy change, fix the runbook quote (and the
 * expectation here) in the same PR. If a quote was deliberately dropped
 * from the runbook, drop it here too.
 *
 * Nothing here imports src/index.js or Forge. The frontend copy modules
 * and the lead loop are plain JavaScript.
 *
 * @module __tests__/recordingDoc
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { planRowAfter } from '../frontend/graph.js';
import { runProgressCopy, runStageCopy, stepWhy } from '../frontend/status.js';
import { compressWave } from '../run/digest.js';
import { buildWaveReport, deterministicDecision } from '../run/leadLoop.js';

const runbook = readFileSync(
  fileURLToPath(new URL('../../docs/RECORDING.md', import.meta.url)),
  'utf8',
);

/**
 * Fails with the missing string in the message, so a reader sees what to
 * re-quote without opening the runbook first.
 *
 * @param {string} text
 */
function assertQuoted(text) {
  assert.ok(text.length > 0, 'the copy function returned an empty string');
  assert.ok(runbook.includes(text), `docs/RECORDING.md no longer quotes: ${text}`);
}

test('RECORDING.md quotes the plan row hints of shots 2, 5, 6 and 10', () => {
  // Shots 2 and 5: every step of a saved plan is queued until Dispatch.
  assertQuoted(planRowAfter({ idx: 1, status: 'queued', dependsOn: [0] }, { runStatus: 'planning' }));
  // Shot 6: the gate waits for a person, the steps behind it for the gate.
  assertQuoted(planRowAfter(
    { idx: 6, status: 'waiting', workerType: 'approval', dependsOn: [], childIssueKey: 'PAY-g' },
    { runStatus: 'running', done: new Set() },
  ));
  assertQuoted(planRowAfter({ idx: 0, status: 'waiting', dependsOn: [6] }, { runStatus: 'running', done: new Set() }));
  // Shot 10: a step the fork copied.
  assertQuoted(planRowAfter({ idx: 0, status: 'done' }, { runStatus: 'running', copied: new Set([0]) }));
});

test('RECORDING.md quotes the hovers of shot 2 and procedure D', () => {
  assertQuoted(stepWhy({ status: 'queued', attempt: 0 }, 'planning'));
  assertQuoted(stepWhy({ status: 'queued', attempt: 1 }, 'running'));
  assertQuoted(stepWhy({ status: 'running', attempt: 1 }, 'running'));
});

test('RECORDING.md quotes the planning banner title and the finished progress line', () => {
  assertQuoted(runStageCopy({ run: { status: 'planning' }, steps: [{}, {}, {}] })?.title ?? '');
  const done = (idx, workerType) => ({ idx, workerType, status: 'done' });
  assertQuoted(runProgressCopy(
    [done(0, 'research'), done(1, 'draft-spec'), done(2, 'check-deps'), done(3, 'summarize')],
    'done',
  ));
  // Shot 6: a gate whose inputs are done waits for a person (#146).
  const waiting = (idx, workerType, dependsOn) => ({ idx, workerType, status: 'waiting', dependsOn });
  assertQuoted(runProgressCopy(
    [waiting(6, 'approval', []), ...[0, 1, 2, 3, 4, 5].map((idx) => waiting(idx, 'research', [6]))],
    'running',
  ));
});

test('RECORDING.md quotes the wave report of a run that stops after wave 1', () => {
  const steps = [
    { idx: 0, title: 'Find refund work already on this Epic', workerType: 'research', status: 'done', wave: 1, output: { summary: 'Found 1 related issue: PAY-3 Define the refund API.' } },
  ];
  const decision = deterministicDecision({ goal: 'Refunds', projectKey: 'PAY', wave: 1, steps, existingSteps: 1 });
  assert.equal(decision.action, 'stop');
  assertQuoted(decision.why);
  const report = buildWaveReport(decision, compressWave(1, steps), 1).bodyText;
  for (const line of ['Report back, you decide.', 'What the wave found', 'You decide', 'The lead is stopping the run. A summary comment follows.']) {
    assert.ok(report.includes(line), `the wave report no longer has: ${line}`);
    assertQuoted(line);
  }
});

test('RECORDING.md quotes the approved gate line', () => {
  const gate = {
    idx: 6,
    title: 'Approve blast radius',
    workerType: 'approval',
    status: 'done',
    wave: 1,
    output: { approved: true, note: 'Transitioned to Done', generator: 'human' },
  };
  const line = compressWave(1, [gate]).text.split('\n').pop() ?? '';
  // The digest line keeps the index and worker type for the lead's model;
  // the Epic comment drops them.
  assertQuoted(line.replace(/^6 approval /, ''));
});
