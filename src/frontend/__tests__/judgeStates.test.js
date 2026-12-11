/**
 * The Run panel as a first-time judge sees it with the model off: one test
 * per state the panel can be in, checked through the pure helpers in
 * `status.js` (the same strings `index.jsx` renders), plus a source check
 * that the panel actually renders them.
 *
 * Fixtures use the row shapes the store writes: steps start `queued` when
 * `plan-split` saves them, a fork stores `forkedFromRunId` and
 * `forkedFromStepIdx`, and lesson citations are `lessonCitation` strings.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import {
  appliedMemoryLine,
  blockedRunCopy,
  citationDisplay,
  emptyMemoryCopy,
  emptyRunCopy,
  forkedRunCopy,
  formatWhen,
  lessonMetaLine,
  parseForkStep,
  replayNewerLessonsCopy,
  replaySummaryCopy,
  retryNoticeCopy,
  runChoiceLabel,
  runProgressCopy,
  runStageCopy,
  stepLozenge,
  stepWhy,
  subAgentLines,
  toolLabel,
} from '../status.js';

const STEPS = [
  { stepId: 's0', idx: 0, title: 'Research refunds', workerType: 'research', status: 'queued', dependsOn: [] },
  { stepId: 's1', idx: 1, title: 'Draft the spec', workerType: 'draft-spec', status: 'queued', dependsOn: [0] },
  { stepId: 's2', idx: 2, title: 'Summary', workerType: 'summarize', status: 'queued', dependsOn: [] },
];

/**
 * Words and shapes a judge should never read: codebase terms, work
 * package names, storage ids, and the model-on/off switch.
 */
const JUDGE_JARGON = /\b(fallback|WP\d+|requestKey|request key|workerType|dependsOn|plan-split|dispatch-run|stepIdx|runId|memId|lessonId|schema|OTLP|KVS|payload|enqueue|idempotent|CONDUCTOR_LLM)\b|[0-9a-f]{8}-[0-9a-f]{4}-|\$\.|AI model on/i;

test('empty state: says where to start in Rovo and which two cards to confirm', () => {
  const copy = emptyRunCopy();
  assert.equal(copy.header, 'Nothing planned for this Epic yet');
  assert.equal(
    copy.description,
    'To start, click Ask Rovo, pick Ticket Conductor in the agent picker, and choose "Plan and run this Epic". It shows a plan first. Confirm the Plan split card to save it and the Dispatch run card to start it. Nothing is created in Jira before Dispatch run. Then press Refresh to follow the steps here. No Ask Rovo button, or no Ticket Conductor in the picker? This site does not have Rovo yet: a site admin can turn it on, or install the app on a site that has Rovo.',
  );
});

test('the empty-state words match the Rovo agent in manifest.yml', () => {
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  const copy = emptyRunCopy().description;
  assert.match(manifest, /name: Ticket Conductor\n/);
  assert.match(manifest, /- Plan and run this Epic\n/);
  assert.match(manifest, /name: Plan split\n/);
  assert.match(manifest, /name: Dispatch run\n/);
  assert.match(manifest, /name: Record decision\n/);
  assert.match(manifest, /name: Replay run\n/);
  assert.match(manifest, /name: Fork run\n/);
  for (const words of ['Ticket Conductor', 'Plan and run this Epic', 'Plan split', 'Dispatch run']) {
    assert.ok(copy.includes(words), words);
  }
  // The panel buttons use the same action names.
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  assert.match(source, /'Replay run'/);
  assert.match(source, /'Fork run'/);
  assert.match(emptyMemoryCopy(), /Record decision card/);
  assert.match(source, /<Text>\{emptyMemoryCopy\(\)\}<\/Text>/);
});

test('memory tab, nothing saved: says why with the model off and how to add one', () => {
  const copy = emptyMemoryCopy();
  // With the model off a finished run stores no memory row (only recorded
  // decisions become rows), so a judge sees this on every run. Two short
  // sentences: why it is empty, then the Rovo action that fills it.
  assert.equal(
    copy,
    'Nothing saved yet. Without an AI model a run saves no decisions by itself; to keep one for the next plan, ask Ticket Conductor in Rovo to record a decision and confirm the Record decision card.',
  );
  assert.doesNotMatch(copy, JUDGE_JARGON);
  assert.ok(copy.split(/(?<=\.)\s+/).length <= 2, 'one or two sentences');
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /- key: record-decision\n\s+name: Record decision\n/);
});

test('planning run: a banner says it is saved, not started, and how to start it', () => {
  const detail = { run: { status: 'planning', epicKey: 'PAY-1' }, steps: STEPS, effects: [] };
  const stage = runStageCopy(detail);
  assert.equal(stage.appearance, 'information');
  assert.equal(stage.title, 'Plan saved, not started');
  assert.equal(
    stage.body,
    '3 steps saved. Nothing has been created in Jira yet. Check the preview below, then confirm the Dispatch run card in Rovo (or ask Ticket Conductor to start the run). Press Refresh after you confirm. For about 30 seconds after each Refresh the panel checks by itself whether the run has started.',
  );
  // Stored `queued` reads "Not started" while the run is planning, with a
  // hover that names what starts it.
  assert.deepEqual(stepLozenge('queued', 'planning'), { appearance: 'default', label: 'Not started' });
  assert.equal(stepWhy(STEPS[0], 'planning'), 'Starts after you confirm the Dispatch run card in Rovo.');
  // No progress line: the banner covers it.
  assert.equal(runProgressCopy(STEPS, 'planning'), '');
  // Once dispatched, the same stored status reads as before.
  assert.deepEqual(stepLozenge('queued', 'running'), { appearance: 'default', label: 'Queued' });
  assert.equal(stepWhy(STEPS[0], 'running'), '');
  // `poll.js` calls stepWhy with the step only; that output is unchanged.
  assert.equal(stepWhy(STEPS[0]), '');
});

test('planning run: a lesson citation still wins the hover over the planning sentence', () => {
  const cited = {
    status: 'queued',
    input: { citation: 'Lesson 6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c (confidence 0.80, scope project): last run blocked on billing, so added a check-deps step first' },
  };
  assert.equal(
    stepWhy(cited, 'planning'),
    'Past lesson (this project): last run blocked on billing, so added a check-deps step first',
  );
});

test('running run: one line of step counts, zero counts left out', () => {
  const steps = [
    { status: 'done' },
    { status: 'running' },
    { status: 'queued' },
    { status: 'waiting' },
    { status: 'waiting' },
  ];
  assert.equal(
    runProgressCopy(steps, 'running'),
    '1 of 5 steps done · 1 running · 1 about to start · 2 waiting for earlier steps',
  );
  assert.equal(runProgressCopy([{ status: 'done' }], 'done'), '1 of 1 step done');
  assert.equal(
    runProgressCopy([{ status: 'done' }, { status: 'blocked' }], 'blocked'),
    '1 of 2 steps done · 1 stopped',
  );
  assert.equal(runProgressCopy([], 'running'), '');
  assert.equal(runStageCopy({ run: { status: 'running' }, steps }), null);
});

test('failed or retried step: what failed, and what Retry step does', () => {
  const blocked = blockedRunCopy({
    run: { status: 'blocked' },
    steps: [{
      idx: 1,
      title: 'Draft the spec',
      status: 'blocked',
      childIssueKey: 'PAY-12',
      error: { code: 'EFFECT_APPLY_FAILED', message: 'Jira POST /issue returned status 500' },
    }],
  });
  assert.equal(blocked.title, 'This run is blocked');
  assert.equal(
    blocked.body,
    '1. Draft the spec is blocked. A Jira write for this step did not go through. Its child issue is PAY-12. Retry step runs it again from the start. Jira changes it already made are not made a second time.',
  );

  // A step that is running again after a retry does not claim who retried it.
  assert.equal(stepWhy({ status: 'queued', attempt: 1 }), 'Queued to run again (retry 1).');
  assert.doesNotMatch(stepWhy({ status: 'running', attempt: 1 }), /automatically|stalled/);

  // After Retry step, the note points at Refresh: a stopped run does not poll.
  assert.equal(
    retryNoticeCopy({ idx: 1, title: 'Draft the spec' }),
    '1. Draft the spec is queued to run again. Press Refresh in a minute to see how it went.',
  );
  assert.equal(
    retryNoticeCopy(undefined),
    'This step is queued to run again. Press Refresh in a minute to see how it went.',
  );
});

test('done run: names the child issues and where the results are', () => {
  const detail = {
    run: { status: 'done', epicKey: 'PAY-1' },
    steps: [
      { idx: 0, status: 'done', childIssueKey: 'PAY-2' },
      { idx: 1, status: 'done', childIssueKey: 'PAY-3' },
      { idx: 2, status: 'done', childIssueKey: 'PAY-4' },
    ],
    effects: [
      { kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-1' } },
      { kind: 'comment', status: 'applied', result: { issueKey: 'PAY-1' }, payload: {} },
      { kind: 'comment', status: 'pending', payload: { issueKey: 'PAY-1' } },
      { kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-2' } },
      { kind: 'createIssue', status: 'applied', result: { issueKey: 'PAY-2' } },
    ],
  };
  const stage = runStageCopy(detail);
  assert.equal(stage.appearance, 'success');
  assert.equal(stage.title, 'Run finished');
  assert.equal(
    stage.body,
    '3 child issues were made: PAY-2, PAY-3, and PAY-4. Each step wrote its result as a comment on its own child issue. Open them from the Steps table. Ticket Conductor also added 2 comments to this Epic with the run report.',
  );

  const one = runStageCopy({ run: { status: 'done', epicKey: 'PAY-1' }, steps: [{ childIssueKey: 'PAY-2' }], effects: [] });
  assert.equal(
    one.body,
    '1 child issue was made: PAY-2. Each step wrote its result as a comment on its own child issue. Open them from the Steps table.',
  );
  const none = runStageCopy({ run: { status: 'done' }, steps: [{ status: 'done' }] });
  assert.equal(none.body, 'No child issues were made.');
});

test('forked run: says where it came from and that the earlier run is unchanged', () => {
  const fork = forkedRunCopy({ forkedFromRunId: 'run-a1b2', forkedFromStepIdx: 1 });
  assert.equal(fork.title, 'This run is a fork');
  assert.equal(
    fork.body,
    'It was copied from an earlier run on this Epic, starting from step 1. The steps that depend on step 1 run again, and so does step 1 if it was given new input. Copied steps keep their results and their child issues, and their Jira changes are not made again. The earlier run is unchanged. To open it, use "Runs on this Epic" on the Timeline tab.',
  );
  assert.doesNotMatch(fork.body, /run-a1b2/);
  assert.match(forkedRunCopy({ forkedFromRunId: 'r' }).body, /starting from one of its steps/);
  assert.equal(forkedRunCopy({ runId: 'r' }), null);
  assert.equal(forkedRunCopy(null), null);
});

test('fork step field: plain errors before the resolver is called', () => {
  assert.deepEqual(parseForkStep('1', STEPS), { ok: true, stepIdx: 1 });
  assert.deepEqual(parseForkStep(' 0 ', STEPS), { ok: true, stepIdx: 0 });
  assert.deepEqual(parseForkStep('', STEPS), { ok: false, error: 'Type a step number from the plan. Use one of: 0, 1.' });
  assert.deepEqual(parseForkStep('two', STEPS), { ok: false, error: 'Type a step number from the plan. Use one of: 0, 1.' });
  assert.deepEqual(parseForkStep('-1', STEPS), { ok: false, error: 'Type a step number from the plan. Use one of: 0, 1.' });
  assert.deepEqual(parseForkStep('7', STEPS), { ok: false, error: 'This run has no step 7. Use one of: 0, 1.' });
  assert.deepEqual(
    parseForkStep('2', STEPS),
    { ok: false, error: 'Step 2 is the final summary, which cannot be forked. Use one of: 0, 1.' },
  );
  assert.deepEqual(parseForkStep('0', []), { ok: false, error: 'This run has no step 0.' });
});

test('replay: newer lessons are quoted by what they say, never by id', () => {
  const result = {
    changedSteps: [],
    effects: [],
    lessons: {
      newer: [
        { lessonId: '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', summary: 'Check billing access first' },
        { lessonId: 'les-2', summary: 'Say "refund" not "return"' },
        { lessonId: 'les-3' },
      ],
    },
  };
  const line = replayNewerLessonsCopy(result);
  assert.equal(
    line,
    'Newer lessons that would change the plan: "Check billing access first"; "Say \'refund\' not \'return\'"; "a lesson with no text".',
  );
  assert.doesNotMatch(line, /6b0f3a2c|les-2/);
  assert.equal(replayNewerLessonsCopy({ lessons: { newer: [] } }), '');
  assert.equal(replayNewerLessonsCopy(null), '');
  assert.match(replaySummaryCopy(result), /Replay wrote nothing\.$/);
});

test('runs on this Epic: labels by time and status, never by run id', () => {
  const at = Date.UTC(2026, 11, 4, 14, 5);
  assert.equal(formatWhen(at), '2026-12-04 14:05 UTC');
  assert.equal(formatWhen(0), '');
  assert.equal(runChoiceLabel({ runId: 'run-x', createdAt: at, status: 'done' }, 0), 'Newest · 2026-12-04 14:05 UTC · Done');
  assert.equal(runChoiceLabel({ runId: 'run-y', createdAt: at, status: 'blocked' }, 2), '2026-12-04 14:05 UTC · Blocked');
  assert.equal(runChoiceLabel({ status: 'planning' }, 1), 'Run · Planning');
});

test('citations drop the storage id and the score', () => {
  assert.equal(
    citationDisplay('Lesson 6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c (confidence 0.80, scope project): added a check-deps step first'),
    'Past lesson (this project): added a check-deps step first',
  );
  assert.equal(
    citationDisplay('Memory m-1 (confidence 0.50, scope epic): refunds settle next day'),
    'Saved memory (this Epic): refunds settle next day',
  );
  assert.equal(citationDisplay('Lesson les-2: keep it short'), 'Past lesson: keep it short');
  assert.equal(
    citationDisplay('applied memory e24ad039-c172-4f59-a731-791cc1f6be1d (confidence 0.75, scope project) by adding it as a constraint on "Draft the refund API"'),
    'Saved memory (this project), added as a constraint on "Draft the refund API"',
  );
  assert.equal(citationDisplay('Reused the billing-close playbook'), 'Reused the billing-close playbook');
  assert.equal(citationDisplay(undefined), '');
});

test('a reused memory reads as its kind, its step, and its text, without the storage id', () => {
  // Seen live on 5.54.0, run 52a73630: the Memory tab printed the stored
  // note, "applied memory e24ad039-c172-4f59-a731-791cc1f6be1d (confidence
  // 0.75, scope project) by adding it as a constraint on …".
  const how = 'applied memory e24ad039-c172-4f59-a731-791cc1f6be1d (confidence 0.75, scope project) by adding it as a constraint on "Draft the refund API"';
  const decision = 'Refunds are idempotent on the payment id. A duplicate webhook returns the original ledger line and does not create a second one.';
  const line = appliedMemoryLine({ kind: 'memory', memType: 'decision', scope: 'project', text: decision, how, citation: how });
  assert.equal(line, `Decision (this project), added as a constraint on "Draft the refund API": ${decision}`);
  assert.doesNotMatch(line, /e24ad039|confidence|applied memory/);
  // Header lines the app reads back are not printed; long text is clipped.
  const long = appliedMemoryLine({ memType: 'fact', text: `[Conductor memory]\n${'a'.repeat(300)}`, how });
  assert.match(long, /^Fact \(this project\), added as a constraint on "Draft the refund API": a+…$/);
  assert.ok(long.length < 330);
  // No target in the note: kind, scope and text only. No text: the note, without the id.
  assert.equal(appliedMemoryLine({ memType: 'decision', scope: 'epic', text: 'Keep it.' }), 'Decision (this Epic): Keep it.');
  assert.equal(appliedMemoryLine({ how }), 'Saved memory (this project), added as a constraint on "Draft the refund API"');
  assert.equal(appliedMemoryLine(null), '');
});

test('step briefs name tools by what they do', () => {
  assert.equal(toolLabel('searchIssues'), 'Jira search');
  assert.equal(toolLabel('getIssueLinks'), 'issue links');
  assert.equal(toolLabel('getIssueText'), 'read an issue');
  assert.equal(toolLabel('someNewTool'), 'someNewTool');
  const lines = subAgentLines({
    idx: 1,
    workerType: 'check-deps',
    brief: { objective: 'o', allowedTools: ['getIssueLinks', 'searchIssues'], doneWhen: 'd', budget: { maxToolCalls: 3, maxOutputBytes: 512 } },
  });
  assert.equal(lines[1], 'Can use: issue links, Jira search');
  assert.equal(lines[3], 'Limits: 3 Jira lookups, 512 bytes of output, 1 automatic fix');
});

test('no judge-facing string carries ids, work package names, or developer words', () => {
  const samples = [
    emptyRunCopy().header,
    emptyRunCopy().description,
    runStageCopy({ run: { status: 'planning' }, steps: STEPS }).body,
    runStageCopy({ run: { status: 'done', epicKey: 'PAY-1' }, steps: [{ childIssueKey: 'PAY-2' }], effects: [] }).body,
    runProgressCopy([{ status: 'done' }, { status: 'failed' }], 'failed'),
    forkedRunCopy({ forkedFromRunId: '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', forkedFromStepIdx: 0 }).body,
    parseForkStep('x', STEPS).error,
    parseForkStep('2', STEPS).error,
    retryNoticeCopy({ idx: 0, title: 'Research' }),
    replayNewerLessonsCopy({ lessons: { newer: [{ lessonId: '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', summary: 's' }] } }),
    runChoiceLabel({ runId: '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', createdAt: 1, status: 'done' }, 0),
    lessonMetaLine({ lessonId: '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', votes: 1, confidence: 0.8, scope: 'project' }),
    stepWhy({ status: 'blocked', error: { code: 'SCHEMA_INVALID', message: 'schema after one repair', details: ['$.notes must be an array'] } }),
    stepWhy({ status: 'queued', input: { citation: 'Lesson 6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c (confidence 0.80, scope project): x' } }),
    ...['SCHEMA_INVALID', 'TOOL_NOT_ALLOWED', 'BUDGET_EXCEEDED', 'WATCHDOG_ATTEMPTS_EXHAUSTED', 'EFFECT_APPLY_FAILED', 'UNKNOWN_WORKER_TYPE', '']
      .map((code) => blockedRunCopy({ steps: [{ idx: 0, title: 'T', status: 'failed', error: { code, message: 'x', details: ['$.a'] } }] }).body),
    blockedRunCopy({ run: { status: 'blocked' }, steps: [] }).body,
  ];
  for (const text of samples) {
    assert.doesNotMatch(text, JUDGE_JARGON, text);
    // The agent is "Ticket Conductor" everywhere a person reads its name.
    assert.doesNotMatch(text.replaceAll('Ticket Conductor', ''), /\bConductor\b/, text);
  }
});

test('the panel source renders every state helper and keeps the agent name whole', () => {
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  for (const helper of ['runStageCopy(', 'runProgressCopy(', 'forkedRunCopy(', 'parseForkStep(', 'replayNewerLessonsCopy(', 'retryNoticeCopy(', 'runChoiceLabel(', 'citationDisplay']) {
    assert.ok(source.includes(helper), helper);
  }
  // The replay result no longer prints lesson ids.
  assert.doesNotMatch(source, /lesson\) => lesson\.lessonId/);
  // The model-on/off switch is not something a judge can act on.
  assert.doesNotMatch(source, /AI model on/);
  // Every string a person reads names the agent in full.
  const props = [...source.matchAll(/\b(?:title|intro|placeholder|header|description|label)="([^"]+)"/g)].map((match) => match[1]);
  const texts = [...source.matchAll(/>\s*([A-Z][^<>{}]*?)\s*</g)].map((match) => match[1]);
  for (const text of [...props, ...texts]) {
    assert.doesNotMatch(text.replaceAll('Ticket Conductor', ''), /\bConductor\b/, text);
    assert.doesNotMatch(text, JUDGE_JARGON, text);
  }
  // State banners sit above the tabs with the other banners.
  const tabs = source.indexOf('<Tabs id="conductor-run">');
  assert.ok(source.indexOf('stageCopy ? (') < tabs);
  assert.ok(source.indexOf('forkCopy ? (') < tabs);
  assert.ok(source.indexOf('notice ? (') < tabs);
});

test('the progress line counts planned steps and names the summary apart', () => {
  // Live run 5da72441: "3 of 3 steps done" sat above "2 of 8 steps".
  assert.equal(
    runProgressCopy([
      { status: 'done', workerType: 'risk-review' },
      { status: 'done', workerType: 'test-plan' },
      { status: 'done', workerType: 'summarize' },
    ], 'done'),
    '2 of 2 planned steps done · summary done',
  );
  assert.equal(
    runProgressCopy([
      { status: 'running', workerType: 'research' },
      { status: 'waiting', workerType: 'summarize' },
    ], 'running'),
    '0 of 1 planned step done · 1 running · summary waits for the steps',
  );
  // The run is done and the summary step is queued behind nothing. It read
  // "summary waits for the steps" with every step done (seen live on
  // 2026-12-08, run 52cf7743, development 5.51.0).
  assert.equal(
    runProgressCopy([
      { status: 'done', workerType: 'research' },
      { status: 'done', workerType: 'draft-spec' },
      { status: 'queued', workerType: 'summarize' },
    ], 'done'),
    '2 of 2 planned steps done · summary about to start',
  );
  // A queued summary with a planned step still open keeps the old clause.
  assert.equal(
    runProgressCopy([
      { status: 'done', workerType: 'research' },
      { status: 'waiting', workerType: 'draft-spec' },
      { status: 'queued', workerType: 'summarize' },
    ], 'running'),
    '1 of 2 planned steps done · 1 waiting for earlier steps · summary waits for the steps',
  );
});

test('a finished fork counts only the child issues it made and names the copied ones apart', async () => {
  const { planRowContext } = await import('../graph.js');
  // Shot 10 on 2026-12-07: fork 8e4342da of R1 from step 0. Steps 0 and 2
  // were copied with PAY-113 and PAY-115; only step 1 ran, making PAY-125.
  const run = { status: 'done', epicKey: 'PAY-1', forkedFromRunId: 'r1', forkedFromStepIdx: 0 };
  const steps = [
    { idx: 0, status: 'done', workerType: 'research', childIssueKey: 'PAY-113', dependsOn: [] },
    { idx: 1, status: 'done', workerType: 'draft-spec', childIssueKey: 'PAY-125', dependsOn: [0] },
    { idx: 2, status: 'done', workerType: 'check-deps', childIssueKey: 'PAY-115', dependsOn: [] },
    { idx: 3, status: 'done', workerType: 'summarize', dependsOn: [0, 1, 2] },
  ];
  const events = [{ kind: 'run.forked', detail: { forkedFromRunId: 'r1', rerun: [1, 3] } }];
  const effects = [
    { kind: 'createIssue', status: 'applied', result: { issueKey: 'PAY-125' } },
    { kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-125' } },
    { kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-1' } },
    { kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-1' } },
  ];
  const { copied } = planRowContext(steps, run, events);
  assert.deepEqual([...copied].sort(), [0, 2]);
  const stage = runStageCopy({ run, steps, effects, copied });
  assert.equal(
    stage.body,
    '1 new child issue was made: PAY-125. Each step that ran wrote its result as a comment on its own child issue. Open them from the Steps table. The copied steps kept the earlier run\'s child issues: PAY-113 and PAY-115. Ticket Conductor also added 2 comments to this Epic with the run report.',
  );
  // Without the copied set (no `run.forked` event loaded) it falls back to
  // the old count, the same as the plan rows falling back to "finished".
  assert.match(runStageCopy({ run, steps, effects }).body, /^3 child issues were made: PAY-113, PAY-125, and PAY-115\./);
  // A run that is not a fork reads as before.
  assert.match(runStageCopy({ run: { status: 'done', epicKey: 'PAY-1' }, steps, effects, copied: new Set() }).body, /^3 child issues were made:/);
});

test('a saved plan whose lesson comment is on the Epic does not say nothing was created', () => {
  // Shot 13 on 2026-12-07 (run b275baf4): the card said "This run has made
  // 1 comment so far" and the header "Jira changes: 1 written", while the
  // banner said "Nothing has been created in Jira yet". The comment is the
  // `[Conductor plan]` one plan split posts when a past lesson changed the
  // plan, so the card was right and the banner was wrong.
  const run = { status: 'planning', epicKey: 'PAY-1' };
  const steps = [{}, {}, {}];
  const posted = runStageCopy({
    run,
    steps,
    effects: [{ kind: 'comment', status: 'applied', payload: { issueKey: 'PAY-1' } }],
  });
  assert.equal(posted.title, 'Plan saved, not started');
  assert.equal(
    posted.body,
    '3 steps saved. No child issues have been created yet. The only change in Jira so far is one comment on this Epic about the plan. Check the preview below, then confirm the Dispatch run card in Rovo (or ask Ticket Conductor to start the run). Press Refresh after you confirm. For about 30 seconds after each Refresh the panel checks by itself whether the run has started.',
  );
  assert.doesNotMatch(posted.body, /Nothing has been created/);
  // A queued comment that has not landed is not counted.
  const queued = runStageCopy({
    run,
    steps,
    effects: [{ kind: 'comment', status: 'pending', payload: { issueKey: 'PAY-1' } }],
  });
  assert.match(queued.body, /^3 steps saved\. Nothing has been created in Jira yet\./);
});

test('the lesson lozenge sits on its own line, not squeezed beside the lesson text', () => {
  const source = readFileSync(new URL('../index.jsx', import.meta.url), 'utf8');
  // On 2026-12-07 "Proposed", "Accepted" and "Rejected" rendered as "P..",
  // "A.." and "R.." in one Inline with the long lesson text.
  assert.doesNotMatch(source, /<Lozenge appearance=\{lessonAppearance\(lesson\.status\)\}>[^\n]*<\/Lozenge>\s*<Text>\{lesson\.summary\}<\/Text>\s*<\/Inline>/);
  assert.match(source, /<Inline>\s*<Lozenge appearance=\{lessonAppearance\(lesson\.status\)\}>\{lessonStatusLabel\(lesson\.status\)\}<\/Lozenge>\s*<\/Inline>\s*<Text>\{lesson\.summary\}<\/Text>/);
});
