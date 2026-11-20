import assert from 'node:assert/strict';
import test from 'node:test';

import { readFileSync } from 'node:fs';

import {
  awaitingReviewCopy,
  blockedRunCopy,
  budgetBadgeCopy,
  canRetry,
  chaosSummary,
  effectMetricsSummary,
  emptyRunCopy,
  eventAppearance,
  hasChaosActivity,
  hasEffectMetrics,
  isRunning,
  lozengeAppearance,
  subAgentLines,
} from '../status.js';

test('lozenge appearance covers run, step, and effect statuses', () => {
  assert.equal(lozengeAppearance('running'), 'inprogress');
  assert.equal(lozengeAppearance('done'), 'success');
  assert.equal(lozengeAppearance('blocked'), 'removed');
  assert.equal(lozengeAppearance('failed'), 'removed');
  assert.equal(lozengeAppearance('applied'), 'success');
  assert.equal(lozengeAppearance('mystery'), 'default');
});

test('flight-recorder markers use a distinct lozenge', () => {
  assert.equal(eventAppearance('watchdog.self-heal'), 'moved');
  assert.equal(eventAppearance('replan'), 'new');
  assert.equal(eventAppearance('step.succeeded'), 'success');
  assert.equal(eventAppearance('step.failed'), 'removed');
});

test('chaos summary stays quiet until a counter moves', () => {
  assert.equal(chaosSummary(null), '0 injected, 0 healed, 0 duplicate writes');
  assert.equal(hasChaosActivity(null), false);
  assert.equal(hasChaosActivity({ injected: 0, healed: 0, duplicateWrites: 0 }), false);
  assert.equal(
    chaosSummary({ injected: 3, healed: 3, duplicateWrites: 0 }),
    '3 injected, 3 healed, 0 duplicate writes',
  );
  assert.equal(hasChaosActivity({ injected: 1, healed: 0, duplicateWrites: 0 }), true);
});

test('effect metrics stay quiet until a counter moves', () => {
  assert.equal(effectMetricsSummary(null), '0 applied, 0 deduped, 0 retried');
  assert.equal(hasEffectMetrics(null), false);
  assert.equal(hasEffectMetrics({ applied: 0, deduped: 0, retried: 0 }), false);
  assert.equal(
    effectMetricsSummary({ applied: 4, deduped: 1, retried: 1 }),
    '4 applied, 1 deduped, 1 retried',
  );
  assert.equal(hasEffectMetrics({ applied: 0, deduped: 0, retried: 1 }), true);
});

test('retry is offered only for failed and blocked steps', () => {
  assert.equal(canRetry('failed'), true);
  assert.equal(canRetry('blocked'), true);
  assert.equal(canRetry('running'), false);
  assert.equal(isRunning('running'), true);
});

test('sub-agent lines show the brief and stay empty without one', () => {
  assert.deepEqual(subAgentLines({}), []);
  const lines = subAgentLines({
    idx: 0,
    skill: 'research',
    workerType: 'research',
    brief: {
      objective: 'Find refund issues. Goal: Ship refunds',
      allowedTools: ['searchIssues'],
      doneWhen: 'The summary names the related issues.',
      budget: { maxToolCalls: 4, maxOutputBytes: 2048, maxRepairAttempts: 1 },
    },
  });
  assert.equal(lines.length, 4);
  assert.match(lines[0], /research/);
  assert.match(lines[1], /searchIssues/);
  assert.match(lines[2], /Done when/);
  assert.match(lines[3], /2048/);
});

test('empty panel copy tells a Jira user how to start a run', () => {
  const copy = emptyRunCopy();
  assert.equal(copy.header, 'No run yet');
  assert.match(copy.description, /plan this Epic/);
  assert.match(copy.description, /confirm the plan/);
  assert.match(copy.description, /Refresh/);
  assert.doesNotMatch(`${copy.header} ${copy.description}`, /plan-split|workerType|KVS/i);
});

test('blocked copy names a schema repair failure and a refused tool call', () => {
  const schema = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 1,
      title: 'Risk review',
      status: 'blocked',
      childIssueKey: 'PAY-12',
      error: {
        code: 'SCHEMA_INVALID',
        message: 'Skill "risk-review" output failed its schema after one repair: $.notes must be an array',
        details: ['$.notes must be an array'],
      },
    }],
  });
  assert.equal(schema.title, 'This run is blocked');
  assert.match(schema.body, /1\. Risk review is blocked/);
  assert.match(schema.body, /after one repair/);
  assert.match(schema.body, /\$\.notes must be an array/);
  assert.match(schema.body, /PAY-12/);
  assert.match(schema.body, /Retry step/);

  const tool = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 0,
      title: 'Research',
      status: 'blocked',
      error: {
        code: 'TOOL_NOT_ALLOWED',
        message: 'Tool "searchIssues" is not in this brief (allowed: none)',
      },
    }],
  });
  assert.match(tool.body, /0\. Research is blocked/);
  assert.match(tool.body, /searchIssues is not allowed on this step/);
  assert.match(tool.body, /Retry step/);

  const failed = blockedRunCopy({
    run: { status: 'failed' },
    steps: [{ idx: 0, title: 'Research', status: 'failed' }],
  });
  assert.equal(failed.title, 'This run failed');
  assert.match(failed.body, /no retries left/);
  assert.match(failed.body, /Retry step/);

  const watchdog = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 0,
      title: 'Research refunds',
      status: 'failed',
      error: {
        code: 'WATCHDOG_ATTEMPTS_EXHAUSTED',
        message: 'research step "Research refunds" is blocked because its deadline passed while it was still running.',
      },
    }],
  });
  assert.match(watchdog.body, /deadline budget was used up/);
  assert.match(watchdog.body, /Retry step/);

  const jira = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 2,
      title: 'Draft the spec',
      status: 'blocked',
      error: { code: 'EFFECT_APPLY_FAILED', message: 'Jira POST /issue returned status 500' },
    }],
  });
  assert.match(jira.body, /Jira write for this step failed/);

  const unknown = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 0,
      title: 'Delegate',
      status: 'failed',
      error: { code: 'UNKNOWN_WORKER_TYPE', message: 'Unknown workerType "delegate-agent"' },
    }],
  });
  assert.match(unknown.body, /worker the app does not run/);

  assert.equal(blockedRunCopy({ run: { status: 'running' }, steps: [] }), null);
});

test('awaiting review names the child issue to move to Done', () => {
  const copy = awaitingReviewCopy({
    run: { status: 'running' },
    steps: [
      { idx: 0, title: 'Research', workerType: 'research', status: 'done', childIssueKey: 'PAY-10' },
      { idx: 1, title: 'Approve refunds', workerType: 'approval', status: 'waiting', childIssueKey: 'PAY-11' },
    ],
  });
  assert.equal(copy.gate.title, 'Waiting for your approval');
  assert.match(copy.gate.body, /Move PAY-11 to Done to approve "Approve refunds"/);
  assert.match(copy.gate.body, /stays paused/);
  assert.doesNotMatch(copy.gate.body, /PAY-10/);
  assert.equal(copy.lead, null);

  const pending = awaitingReviewCopy({
    steps: [{ workerType: 'approval', status: 'waiting', title: 'Approve refunds' }],
  });
  assert.match(pending.gate.body, /has no issue yet/);
  assert.match(pending.gate.body, /Refresh/);
  assert.match(pending.gate.body, /move that issue to Done/);

  const lead = awaitingReviewCopy({
    run: {
      status: 'awaiting-review',
      ledger: { lastDecision: { why: 'The next wave needs a person.' } },
    },
    steps: [],
  });
  assert.equal(lead.gate, null);
  assert.equal(lead.lead.title, 'Report back, you decide');
  assert.match(lead.lead.body, /The next wave needs a person/);
  assert.match(lead.lead.body, /conductor continue/);
  assert.match(lead.lead.body, /conductor stop/);
  assert.match(lead.lead.body, /In Progress/);

  assert.equal(awaitingReviewCopy({ run: { status: 'running' }, steps: [] }), null);
});

test('budget badge shows used versus cap and the critical-path ETA', () => {
  const copy = budgetBadgeCopy({
    budget: {
      usedSteps: 2,
      maxSteps: 8,
      usedModelCalls: 1,
      maxModelCalls: 28,
      elapsedMs: 12 * 60 * 1000,
      wallClockMs: 96 * 60 * 1000,
    },
    schedule: {
      criticalPath: { indexes: [0, 2], durationMs: 24 * 60 * 1000 },
      eta: { remainingMs: 24 * 60 * 1000, finishAt: 1 },
      budgetOutlook: { over: false, reasons: [] },
    },
  });
  assert.equal(copy.label, 'Within budget');
  assert.equal(copy.over, false);
  assert.match(copy.body, /2\/8 steps/);
  assert.match(copy.body, /1\/28 model calls/);
  assert.match(copy.body, /12 min of 96 min/);
  assert.match(copy.body, /ETA 24 min \(steps 0 → 2\)/);

  // What the panel passes: the run row plus the schedule loadRun already attached.
  const fromPanel = budgetBadgeCopy({
    run: {
      budget: {
        usedSteps: 2,
        maxSteps: 8,
        usedModelCalls: 1,
        maxModelCalls: 28,
        elapsedMs: 12 * 60 * 1000,
        wallClockMs: 96 * 60 * 1000,
      },
    },
    schedule: {
      criticalPath: { indexes: [0, 2], durationMs: 24 * 60 * 1000 },
      eta: { remainingMs: 24 * 60 * 1000, finishAt: 1 },
      budgetOutlook: { over: false, reasons: [] },
    },
  });
  assert.equal(fromPanel.body, copy.body);
  assert.equal(fromPanel.label, 'Within budget');

  // The same sentence from the object get-run-status already returns.
  const fromStatus = budgetBadgeCopy({
    budget: {
      usedSteps: 9,
      maxSteps: 8,
      usedModelCalls: 0,
      maxModelCalls: 28,
      elapsedMs: 0,
      wallClockMs: 96 * 60 * 1000,
    },
    eta: { remainingMs: 0, finishAt: 0 },
    criticalPath: { indexes: [], durationMs: 0 },
    budgetOutlook: { over: true, reasons: ['steps', 'wall-clock'] },
  });
  assert.equal(fromStatus.label, 'Over budget');
  assert.equal(fromStatus.over, true);
  assert.match(fromStatus.body, /9\/8 steps/);
  assert.match(fromStatus.body, /0\/28 model calls/);
  assert.match(fromStatus.body, /0 min of 96 min/);
  assert.match(fromStatus.body, /Critical path is clear/);
  assert.match(fromStatus.body, /Past the step cap and the time cap/);
});

test('the panel renders the four copy helpers', () => {
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  assert.match(source, /emptyRunCopy\(/);
  assert.match(source, /blockedRunCopy\(/);
  assert.match(source, /awaitingReviewCopy\(/);
  assert.match(source, /budgetBadgeCopy\(/);
  assert.doesNotMatch(source, /No Conductor run on this issue/);
  assert.doesNotMatch(source, /exhausted its retries/);
});
