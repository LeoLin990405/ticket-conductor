import assert from 'node:assert/strict';
import test from 'node:test';

import { readFileSync } from 'node:fs';

import { EFFECT_STATUSES, RUN_STATUSES, STEP_STATUSES } from '../../store/types.js';
import {
  awaitingReviewCopy,
  blockedRunCopy,
  budgetBadgeCopy,
  canRetry,
  chaosSummary,
  effectMetricsSummary,
  emptyRunCopy,
  effectKindLabel,
  effectRowCopy,
  eventAppearance,
  formatDay,
  hasChaosActivity,
  hasEffectMetrics,
  isRunning,
  lessonDisplayOrder,
  lessonMetaLine,
  lessonStatusLabel,
  lozengeAppearance,
  memoryLine,
  replaySummaryCopy,
  routingHintCopy,
  runWhy,
  statusLozenge,
  stepList,
  stepWhy,
  subAgentLines,
  workerLabel,
} from '../status.js';
import { EVENT_LABELS } from '../../recorder/timeline.js';
import { EFFECT_KINDS, EVENT_KINDS } from '../../store/types.js';

const UI_KIT_APPEARANCES = ['default', 'inprogress', 'moved', 'new', 'removed', 'success'];

test('lozenge appearance covers run, step, and effect statuses', () => {
  assert.equal(lozengeAppearance('running'), 'inprogress');
  assert.equal(lozengeAppearance('done'), 'success');
  assert.equal(lozengeAppearance('blocked'), 'removed');
  assert.equal(lozengeAppearance('failed'), 'removed');
  assert.equal(lozengeAppearance('applied'), 'success');
  assert.equal(lozengeAppearance('mystery'), 'default');
  assert.equal(statusLozenge('mystery').label, 'mystery');
  assert.equal(statusLozenge('').label, 'Unknown');
});

test('every stored status has its own lozenge label', () => {
  // UI Kit has six colours. Related statuses share one. The label is what
  // distinguishes them, and it is explicit for every status the store writes.
  const pairs = [
    ['planning', 'queued', 'default'],
    ['waiting', 'pending', 'new'],
    ['running', 'applying', 'inprogress'],
    ['awaiting-review', 'retrying', 'moved'],
    ['blocked', 'failed', 'removed'],
    ['done', 'applied', 'success'],
  ];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const [left, right, appearance] of pairs) {
    const a = statusLozenge(left);
    const b = statusLozenge(right);
    assert.equal(a.appearance, appearance);
    assert.equal(b.appearance, appearance);
    assert.notEqual(a.label, b.label);
    assert.equal(lozengeAppearance(left), appearance);
    seen.add(left);
    seen.add(right);
  }
  const distinct = [...new Set([...RUN_STATUSES, ...STEP_STATUSES, ...EFFECT_STATUSES])];
  assert.deepEqual([...seen].sort(), [...distinct].sort());
  const labels = distinct.map((status) => statusLozenge(status).label);
  assert.equal(new Set(labels).size, labels.length);
  for (const status of distinct) {
    assert.ok(UI_KIT_APPEARANCES.includes(statusLozenge(status).appearance));
  }
});

test('flight-recorder markers use a distinct lozenge', () => {
  assert.equal(eventAppearance('watchdog.self-heal'), 'moved');
  assert.equal(eventAppearance('replan'), 'new');
  assert.equal(eventAppearance('step.succeeded'), 'success');
  assert.equal(eventAppearance('step.failed'), 'removed');
});

test('chaos summary stays quiet until a counter moves', () => {
  assert.equal(chaosSummary(null), 'Fault drill: 0 faults injected, 0 recovered automatically, 0 duplicate Jira writes.');
  assert.equal(hasChaosActivity(null), false);
  assert.equal(hasChaosActivity({ injected: 0, healed: 0, duplicateWrites: 0 }), false);
  assert.equal(
    chaosSummary({ injected: 3, healed: 3, duplicateWrites: 0 }),
    'Fault drill: 3 faults injected, 3 recovered automatically, 0 duplicate Jira writes.',
  );
  assert.equal(hasChaosActivity({ injected: 1, healed: 0, duplicateWrites: 0 }), true);
});

test('effect metrics stay quiet until a counter moves', () => {
  assert.equal(effectMetricsSummary(null), 'Jira changes: 0 written, 0 duplicates skipped, 0 retried.');
  assert.equal(hasEffectMetrics(null), false);
  assert.equal(hasEffectMetrics({ applied: 0, deduped: 0, retried: 0 }), false);
  assert.equal(
    effectMetricsSummary({ applied: 4, deduped: 1, retried: 1 }),
    'Jira changes: 4 written, 1 duplicate skipped, 1 retried.',
  );
  assert.equal(hasEffectMetrics({ applied: 0, deduped: 0, retried: 1 }), true);
});

test('routing hint copy is empty until a step already has one', () => {
  assert.equal(routingHintCopy(null), '');
  assert.equal(routingHintCopy([{ status: 'done', output: { summary: 'Found 1 related issue(s).' } }]), '');
  const hint = {
    source: 'jira-work',
    accountId: 'acct-ada',
    displayName: 'Ada Lovelace',
    role: 'assignee',
    count: 2,
    components: ['Payments'],
    issueKeys: ['PAY-80', 'PAY-81'],
  };
  const sentence = 'Likely owner: Ada Lovelace (assignee on 2 related issues, component Payments).';
  assert.equal(routingHintCopy([{ output: { routingHint: hint } }]), sentence);
  assert.equal(routingHintCopy([{ routingHint: hint }]), sentence);
  assert.equal(routingHintCopy([{ routingHint: { source: 'teamwork-graph', accountId: 'x' } }]), '');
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
  assert.equal(lines[0], 'Step 0 · Research: Find refund issues. Goal: Ship refunds');
  assert.equal(lines[1], 'Can use: Jira search');
  assert.match(lines[2], /Done when/);
  assert.equal(lines[3], 'Limits: 4 Jira lookups, 2 KB of output, 1 automatic fix');

  const checklist = subAgentLines({
    idx: 2,
    skill: 'risk-review',
    workerType: 'research',
    brief: { objective: 'Review risk', allowedTools: [], doneWhen: 'x', budget: { maxToolCalls: 1 }, dependsOn: [0, 1] },
  });
  assert.equal(checklist[0], 'Step 2 · Risk review: Review risk');
  assert.equal(checklist[1], 'Can use: no Jira tools');
  assert.equal(checklist[3], 'Limits: 1 Jira lookup, 0 bytes of output, 1 automatic fix');
  assert.equal(checklist[4], 'Waits for: steps 0, 1');
});

test('empty panel copy tells a Jira user how to start a run', () => {
  const copy = emptyRunCopy();
  assert.equal(copy.header, 'Nothing planned for this Epic yet');
  // Where to start: Ask Rovo and its agent picker, the agent's name, and
  // the starter chip, exactly as manifest.yml spells them. Not the issue's
  // Agents menu, which opens a session that plans by itself.
  assert.match(copy.description, /click Ask Rovo, pick Ticket Conductor in the agent picker/);
  assert.doesNotMatch(copy.description, /Agents menu/);
  assert.match(copy.description, /Ticket Conductor/);
  // A site without Rovo: say why the button is missing and what to do.
  assert.match(copy.description, /This site does not have Rovo yet: a site admin can turn it on, or install the app on a site that has Rovo\.$/);
  assert.match(copy.description, /"Plan and run this Epic"/);
  // The two confirmation cards, by their titles.
  assert.match(copy.description, /Plan split card/);
  assert.match(copy.description, /Dispatch run card/);
  assert.match(copy.description, /Nothing is created in Jira before Dispatch run/);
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
  assert.match(schema.body, /after one automatic fix/);
  // The validator's JSON path is not judge copy.
  assert.doesNotMatch(schema.body, /\$\.notes|schema/);
  assert.match(schema.body, /child issue is PAY-12/);
  // What Retry step does, in plain words.
  assert.match(schema.body, /Retry step runs it again from the start\. Jira changes it already made are not made a second time\./);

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
  assert.match(failed.body, /no automatic retries left/);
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
  assert.match(watchdog.body, /time limit on every try/);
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
  assert.match(jira.body, /Jira write for this step did not go through/);

  const unknown = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 0,
      title: 'Delegate',
      status: 'failed',
      error: { code: 'UNKNOWN_WORKER_TYPE', message: 'Unknown workerType "delegate-agent"' },
    }],
  });
  assert.match(unknown.body, /step type Ticket Conductor does not have/);

  // A stopped run with no stopped step still says what to do.
  const bare = blockedRunCopy({ run: { status: 'failed' }, steps: [] });
  assert.equal(bare.title, 'This run failed');
  assert.match(bare.body, /"Show the status of this run"/);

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
  assert.match(lead.lead.body, /"conductor continue"/);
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
  assert.equal(
    copy.body,
    '2 of 8 planned steps · 1 of 28 AI calls · 12 min of 96 min used · About 24 min left (longest chain: steps 0 → 2).',
  );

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
  assert.match(fromStatus.body, /9 of 8 planned steps/);
  assert.match(fromStatus.body, /0 of 28 AI calls/);
  assert.match(fromStatus.body, /0 min of 96 min used/);
  assert.match(fromStatus.body, /Nothing left on the longest chain/);
  assert.match(fromStatus.body, /Over the step limit and the time limit\.$/);

  const unknownEta = budgetBadgeCopy({ budget: {} });
  assert.equal(unknownEta.label, 'Run budget');
  assert.match(unknownEta.body, /Time left unknown\.$/);
});

test('step why reuses the banner sentences and stays short', () => {
  const watchdog = {
    idx: 0,
    title: 'Research refunds',
    status: 'failed',
    error: {
      code: 'WATCHDOG_ATTEMPTS_EXHAUSTED',
      message: 'research step "Research refunds" is blocked because its deadline passed while it was still running. '.repeat(20),
    },
  };
  const watchdogCopy = blockedRunCopy({ run: { status: 'blocked' }, steps: [watchdog] });
  assert.equal(stepWhy(watchdog), 'It ran past its time limit on every try, so Ticket Conductor stopped retrying it.');
  assert.ok(watchdogCopy.body.includes(stepWhy(watchdog)));
  assert.ok(stepWhy(watchdog).length <= 180);

  const schema = {
    idx: 1,
    title: 'Risk review',
    status: 'blocked',
    error: {
      code: 'SCHEMA_INVALID',
      message: 'schema after one repair',
      details: ['$.notes must be an array'],
    },
  };
  assert.match(stepWhy(schema), /after one automatic fix/);
  assert.doesNotMatch(stepWhy(schema), /\$\.notes/);

  const tool = {
    status: 'blocked',
    error: { code: 'TOOL_NOT_ALLOWED', message: 'Tool "searchIssues" is not in this brief (allowed: none)' },
  };
  assert.equal(stepWhy(tool), 'searchIssues is not allowed on this step.');

  const jira = {
    status: 'blocked',
    error: { code: 'EFFECT_APPLY_FAILED', message: 'Jira POST /issue returned status 500 and then a long worker log' },
  };
  assert.equal(stepWhy(jira), 'A Jira write for this step did not go through.');
  assert.doesNotMatch(stepWhy(jira), /worker log|status 500/);

  const unknown = {
    status: 'failed',
    error: { code: 'UNKNOWN_WORKER_TYPE', message: 'Unknown workerType "delegate-agent"' },
  };
  assert.equal(stepWhy(unknown), 'This step asks for a step type Ticket Conductor does not have.');

  const gate = {
    idx: 1,
    title: 'Approve refunds',
    workerType: 'approval',
    status: 'waiting',
    childIssueKey: 'PAY-11',
  };
  const review = awaitingReviewCopy({ run: { status: 'running' }, steps: [gate] });
  assert.equal(stepWhy(gate), 'Move PAY-11 to Done to approve "Approve refunds".');
  assert.ok(review.gate.body.includes(stepWhy(gate)));

  assert.equal(
    stepWhy({ status: 'running', attempt: 2, workerType: 'research' }),
    'Running again (retry 2).',
  );
  assert.equal(stepWhy({ status: 'running', attempt: 0, workerType: 'research' }), '');
  assert.equal(stepWhy({ status: 'done', attempt: 2 }), '');

  const cited = {
    status: 'queued',
    attempt: 0,
    input: {
      lessonId: 'les-1',
      citation: 'Lesson les-1 (confidence 0.80, scope project): last run blocked on billing, so added a check-deps step first',
    },
  };
  assert.equal(
    stepWhy(cited),
    'Past lesson (this project): last run blocked on billing, so added a check-deps step first',
  );

  const memory = {
    status: 'done',
    input: { memoryNotes: ['Memory mem-9 (confidence 0.50, scope project): refunds settle next day'] },
  };
  assert.equal(stepWhy(memory), 'Saved memory (this project): refunds settle next day');

  const secret = {
    status: 'queued',
    input: { citation: 'Lesson les-2: api_key=sk-live-secret-value do not show this' },
  };
  assert.equal(stepWhy(secret), 'A lesson is applied on this step.');
  assert.doesNotMatch(stepWhy(secret), /sk-live|api_key/);

  const logged = {
    status: 'done',
    output: { log: 'x'.repeat(5000) },
    input: 'plain task text without a citation',
  };
  assert.equal(stepWhy(logged), '');
  assert.equal(stepWhy(null), '');
});

test('run why is the lead pause, clipped, and empty otherwise', () => {
  const run = {
    status: 'awaiting-review',
    ledger: { lastDecision: { why: 'The next wave needs a person.' } },
  };
  const copy = awaitingReviewCopy({ run, steps: [] });
  assert.equal(runWhy(run), 'The next wave needs a person.');
  assert.ok(copy.lead.body.startsWith(runWhy(run)));

  const quiet = { status: 'awaiting-review', ledger: {} };
  const quietCopy = awaitingReviewCopy({ run: quiet, steps: [] });
  assert.equal(runWhy(quiet), 'Ticket Conductor paused this run and is waiting for you.');
  assert.ok(quietCopy.lead.body.startsWith(runWhy(quiet)));

  const long = { status: 'awaiting-review', ledger: { lastDecision: { why: 'w'.repeat(400) } } };
  assert.equal(runWhy(long).length, 180);
  assert.ok(runWhy(long).endsWith('...'));
  assert.equal(runWhy({ status: 'running' }), '');
  assert.equal(runWhy(null), '');
});

test('the panel renders the four copy helpers', () => {
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  assert.match(source, /emptyRunCopy\(/);
  assert.match(source, /blockedRunCopy\(/);
  assert.match(source, /awaitingReviewCopy\(/);
  assert.match(source, /budgetBadgeCopy\(/);
  assert.doesNotMatch(source, /No Conductor run on this issue/);
  assert.doesNotMatch(source, /exhausted its retries/);
  assert.match(source, /nextPollDelayMs/);
  assert.match(source, /<Tooltip content=\{why\}/);
  assert.match(source, /stepWhy\(/);
  assert.match(source, /runWhy\(/);
  assert.match(source, /routingHintCopy\(panelSteps\)/);
  assert.doesNotMatch(source, /setInterval\(/);
  const invokes = [...source.matchAll(/invoke\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(invokes, [
    'getRunsForIssue',
    'getRun',
    'lessonOp',
    'retryStep',
    'replayRun',
    'forkRun',
    'exportRunTrace',
  ]);
});

test('internal statuses read as plain words on the lozenge', () => {
  assert.equal(statusLozenge('applying').label, 'Writing');
  assert.equal(statusLozenge('applied').label, 'Written');
  assert.equal(statusLozenge('awaiting-review').label, 'Needs your input');
  assert.equal(statusLozenge('running').label, 'Running');
});

test('worker and effect names are plain words, with the stored value as fallback', () => {
  assert.equal(workerLabel('research'), 'Research');
  assert.equal(workerLabel('draft-spec'), 'Draft spec');
  assert.equal(workerLabel('check-deps'), 'Check dependencies');
  assert.equal(workerLabel('summarize'), 'Summary');
  assert.equal(workerLabel('approval'), 'Approval');
  assert.equal(workerLabel('test-plan'), 'Test plan');
  assert.equal(workerLabel('delegate-agent'), 'delegate-agent');
  assert.equal(workerLabel(undefined), 'Step');
  assert.equal(workerLabel('constructor'), 'constructor');

  // Every effect kind the store can write has its own label.
  const labels = EFFECT_KINDS.map((kind) => effectKindLabel(kind));
  assert.equal(new Set(labels).size, EFFECT_KINDS.length);
  for (const [index, label] of labels.entries()) {
    assert.notEqual(label, EFFECT_KINDS[index]);
  }
  assert.equal(effectKindLabel('createIssue'), 'Create child issue');
  assert.equal(effectKindLabel('closeIssue'), 'Close issue (undo)');
  assert.equal(effectKindLabel('mystery'), 'mystery');
  assert.equal(effectKindLabel(undefined), 'Jira change');

  assert.equal(stepList([3]), 'step 3');
  assert.equal(stepList([0, 1]), 'steps 0, 1');
  assert.equal(stepList([]), '');
});

test('a Jira change row names the step and issue, never the request key', () => {
  const steps = [{ stepId: 's1', idx: 1 }];
  assert.equal(
    effectRowCopy({ requestKey: 'abc123', kind: 'comment', stepId: 's1', result: { issueKey: 'PAY-102' } }, steps),
    'Add comment · step 1 · PAY-102',
  );
  assert.equal(
    effectRowCopy({ requestKey: 'abc123', kind: 'comment', stepId: null, payload: { issueKey: 'PAY-1' } }, steps),
    'Add comment · Epic · PAY-1',
  );
  assert.equal(effectRowCopy({ kind: 'createIssue', stepId: 'gone' }, steps), 'Create child issue');
  assert.doesNotMatch(effectRowCopy({ requestKey: 'abc123', kind: 'transition', stepId: 's1' }, steps), /abc123/);
});

test('memory lines drop the app header and name the type', () => {
  assert.equal(memoryLine({ memType: 'decision', text: 'Keep the ledger' }), 'Decision: Keep the ledger');
  assert.equal(
    memoryLine({ memType: 'fact', text: '[Conductor memory]\nRefunds settle   next day' }),
    'Fact: Refunds settle next day',
  );
  assert.equal(memoryLine({ memType: 'other', text: 'x' }), 'Note: x');
  assert.equal(memoryLine(null), 'Note: ');
});

test('the Lessons tab lists proposed, then accepted, then expired and rejected lessons', () => {
  // A reject writes a new version, so a lesson rejected a moment ago is the
  // newest row. Newest first alone listed it above the lesson to accept.
  const input = [
    { lessonId: 'r-new', status: 'rejected', validFrom: 900 },
    { lessonId: 'a-old', status: 'accepted', validFrom: 100 },
    { lessonId: 'p-old', status: 'proposed', validFrom: 200 },
    { lessonId: 'x', status: 'odd', validFrom: 999 },
    { lessonId: 'e', status: 'expired', validFrom: 800 },
    { lessonId: 'p-new', status: 'proposed', validFrom: 700 },
    { lessonId: 'r-old', status: 'rejected', validFrom: 50 },
    { lessonId: 'a-new', status: 'accepted', validFrom: 600 },
  ];
  const before = JSON.stringify(input);
  assert.deepEqual(
    lessonDisplayOrder(input).map((lesson) => lesson.lessonId),
    ['p-new', 'p-old', 'a-new', 'a-old', 'e', 'r-new', 'r-old', 'x'],
  );
  assert.equal(JSON.stringify(input), before, 'the input keeps its order');
  assert.deepEqual(lessonDisplayOrder(null), []);
  assert.deepEqual(lessonDisplayOrder([{ status: 'proposed' }, { status: 'proposed', validFrom: 5 }]).map((l) => l.validFrom ?? 0), [5, 0]);
});

test('lesson status and the lesson small print are readable', () => {
  assert.equal(lessonStatusLabel('proposed'), 'Proposed');
  assert.equal(lessonStatusLabel('accepted'), 'Accepted');
  assert.equal(lessonStatusLabel('rejected'), 'Rejected');
  assert.equal(lessonStatusLabel('expired'), 'Expired');
  assert.equal(lessonStatusLabel('odd'), 'odd');

  assert.equal(formatDay(Date.UTC(2026, 11, 4, 23, 59)), '2026-12-04');
  assert.equal(formatDay(0), '');
  assert.equal(formatDay(undefined), '');

  const from = Date.UTC(2026, 10, 20);
  const to = Date.UTC(2026, 11, 20);
  assert.equal(
    lessonMetaLine({ lessonId: 'les-1', votes: 1, confidence: 0.8, scope: 'project', validFrom: from, validTo: 0 }),
    '1 vote · confidence 0.80 · applies to this project · valid since 2026-11-20',
  );
  assert.equal(
    lessonMetaLine({ lessonId: 'les-2', votes: 3, confidence: 0.55, scope: 'global', validFrom: from, validTo: to }),
    '3 votes · confidence 0.55 · applies to all projects · valid 2026-11-20 to 2026-12-20',
  );
  // Raw epoch milliseconds never reach the panel.
  assert.doesNotMatch(lessonMetaLine({ lessonId: 'les-3', validFrom: from }), /\d{10,}/);
});

test('replay copy is built from the structured result and says nothing was written', () => {
  assert.equal(
    replaySummaryCopy({
      changedSteps: [],
      effects: [{ verdict: 'already-applied-skipped' }, { verdict: 'already-applied-skipped' }, { verdict: 'would-apply' }],
      lessons: { newer: [] },
    }),
    'Run against Jira as it is today, every step would produce the same result. 2 Jira changes from this run already happened and would be skipped. Replay wrote nothing.',
  );
  assert.equal(
    replaySummaryCopy({
      changedSteps: [1],
      effects: [{ verdict: 'already-applied-skipped' }],
      lessons: { newer: [{ lessonId: 'les-9' }] },
    }),
    'Run against Jira as it is today, step 1 would produce a different result. 1 Jira change from this run already happened and would be skipped. 1 newer lesson would change the plan. Replay wrote nothing.',
  );
  // An older resolver shape falls back to its own sentence.
  assert.equal(replaySummaryCopy({ summary: 'Replay against today\'s Jira.' }), 'Replay against today\'s Jira.');
  assert.equal(replaySummaryCopy(null), '');
});

test('every event kind has a plain label on the timeline', () => {
  for (const kind of EVENT_KINDS) {
    const label = EVENT_LABELS[kind];
    assert.equal(typeof label, 'string', `${kind} has a label`);
    assert.doesNotMatch(label, /[._]|effect|digest|self-heal|replan/i, `${kind} label is plain`);
  }
});

/**
 * Words that mean something inside this codebase but not to a person who
 * knows Jira. None of them may reach a panel string.
 */
const JARGON = /\b(effect|effects|requestKey|request key|discriminator|DAG|consumer|workerType|dependsOn|plan-split|dispatch-run|deduped|dedupe|OTLP|KVS|enqueue|payload|idempotent)\b/i;

test('panel helper strings carry no internal jargon', () => {
  const samples = [
    emptyRunCopy().header,
    emptyRunCopy().description,
    chaosSummary({ injected: 1, healed: 1, duplicateWrites: 0 }),
    effectMetricsSummary({ applied: 2, deduped: 1, retried: 1 }),
    budgetBadgeCopy({ budget: {} }).body,
    ...subAgentLines({ idx: 0, workerType: 'research', brief: { objective: 'o', allowedTools: ['searchIssues'], doneWhen: 'd', budget: {}, dependsOn: [1], upstream: 'u' } }),
    ...EFFECT_KINDS.map((kind) => effectKindLabel(kind)),
    replaySummaryCopy({ changedSteps: [0], effects: [], lessons: { newer: [] } }),
    awaitingReviewCopy({ run: { status: 'awaiting-review' }, steps: [{ workerType: 'approval', status: 'waiting', title: 'Approve' }] }).gate.body,
    awaitingReviewCopy({ run: { status: 'awaiting-review' }, steps: [] }).lead.body,
    ...['SCHEMA_INVALID', 'TOOL_NOT_ALLOWED', 'BUDGET_EXCEEDED', 'WATCHDOG_ATTEMPTS_EXHAUSTED', 'EFFECT_APPLY_FAILED', 'UNKNOWN_WORKER_TYPE', '']
      .map((code) => blockedRunCopy({ steps: [{ idx: 0, title: 'T', status: 'blocked', error: { code, message: '' } }] }).body),
    stepWhy({ status: 'running', attempt: 1 }),
  ];
  for (const text of samples) {
    assert.doesNotMatch(text, JARGON, text);
  }
});

test('panel source copy carries no internal jargon', () => {
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  // Strings a person reads in the JSX: titles, intros, placeholders,
  // empty-state text, table headers, and the text between tags.
  const props = [...source.matchAll(/\b(?:title|intro|placeholder|header|description|label)="([^"]+)"/g)].map((match) => match[1]);
  const heads = [...source.matchAll(/content: '([^']*)'/g)].map((match) => match[1]);
  const texts = [...source.matchAll(/>\s*([A-Z][^<>{}]*?)\s*</g)].map((match) => match[1]);
  const copy = [...props, ...heads, ...texts];
  assert.ok(copy.length > 30, 'found the panel copy');
  for (const text of copy) {
    assert.doesNotMatch(text, JARGON, text);
  }
  for (const gone of ['Dependency graph', 'Plan card', 'Export OTLP JSON', 'Sub-agents', 'Replay dry-run', 'No effects yet']) {
    assert.doesNotMatch(source, new RegExp(gone), gone);
  }
  // What is happening now comes before history: banners sit above the tabs.
  assert.ok(source.indexOf('blockedCopy ? (') < source.indexOf('<Tabs id="conductor-run">'));
  assert.ok(source.indexOf('reviewCopy?.gate ? (') < source.indexOf('<Tabs id="conductor-run">'));
  const tabs = [...source.matchAll(/<Tab>([^<]+)<\/Tab>/g)].map((match) => match[1]);
  assert.deepEqual(tabs, ['Run', 'Timeline', 'Memory', 'Lessons']);
});
