/**
 * Output quality on Epics that are not the refunds demo.
 *
 * On 2026-12-03 two live runs on one-atlas-wbha (a feature request with a
 * one-sentence goal, and a customer complaint with an acceptance list at
 * the end) showed four problems with the model off:
 *
 * 1. The agent passed a paraphrase as the goal, so the workers never saw
 *    the Epic description.
 * 2. Research searched for any one word ("users"), so most results were
 *    unrelated.
 * 3. Complaint sentences ("Every time I try…") became risks and test cases.
 * 4. The run summary was titled "Hey Support Team," and step lines read
 *    "Draft Spec: X: Draft Spec: X".
 *
 * The texts below are written for these tests. They have the same shape as
 * the live Epics, not their words.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { adfToPlainLines } from '../adf.js';
import {
  goalHeadline,
  goalRequirements,
  relevantRequirements,
  requirementText,
} from '../requirements.js';
import { defaultResearchCql, defaultResearchJql, readEpicText } from '../sources.js';
import { draftSpecWorker, summarizeWorker } from '../workerTypes.js';
import { runChecklist } from '../../skills/procedures.js';
import { stepGist } from '../../run/digest.js';

const COMPLAINT = [
  'Hello Support,',
  'I am losing a lot of time because the invoice export is so slow. Every time I export a quarter, the page spins for minutes and sometimes it never finishes.',
  'Is there anything you can do?',
  'Acceptance criteria:',
  '- A monthly invoice export finishes in under 10 seconds',
  '- A quarterly export finishes in under 30 seconds',
  '- The export page shows progress while it runs',
  'Thanks,',
  'Dana',
].join('\n');

const FEATURE = 'Let people arrange the widgets on their tablet home screen. They can add, remove and reorder widgets. A layout is saved per device. Each widget must render in under one second.';

test('a complaint yields its acceptance list, not the story or the greeting', () => {
  const rules = goalRequirements(COMPLAINT);
  assert.deepEqual(rules, [
    'A monthly invoice export finishes in under 10 seconds',
    'A quarterly export finishes in under 30 seconds',
    'The export page shows progress while it runs',
  ]);
  assert.ok(rules.every((rule) => !/Every time I|Hello|Thanks|\?/.test(rule)));
});

test('a strong rule inside a first-person sentence is still kept', () => {
  const rules = goalRequirements('My team must approve each export. I clicked it twice.');
  assert.deepEqual(rules, ['My team must approve each export.']);
});

test('the refunds goal keeps all its rules, strong ones first', () => {
  const rules = goalRequirements(
    'Ship refunds. A refund is idempotent on the payment id. One ledger line is written per refund. The payments service owns capture.',
  );
  assert.equal(rules[0], 'A refund is idempotent on the payment id.');
  assert.ok(rules.includes('One ledger line is written per refund.'));
  assert.ok(rules.includes('The payments service owns capture.'));
  assert.ok(!rules.includes('Ship refunds.'));
});

test('requirementText adds the description once, after the goal', () => {
  assert.equal(requirementText('Tablet widgets', FEATURE), `Tablet widgets\n${FEATURE}`);
  // The agent already copied the description into the goal.
  assert.equal(requirementText(FEATURE, FEATURE), FEATURE);
  assert.equal(requirementText('Tablet widgets', ''), 'Tablet widgets');
  assert.equal(requirementText('Tablet widgets', undefined), 'Tablet widgets');
});

test('goalHeadline skips a greeting', () => {
  assert.equal(
    goalHeadline(COMPLAINT),
    'I am losing a lot of time because the invoice export is so slow.',
  );
  assert.equal(goalHeadline('Ship refunds now.'), 'Ship refunds now.');
  assert.equal(goalHeadline(''), '');
});

test('adfToPlainLines keeps list items and headings on their own lines', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello Support,' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'The export is slow.' },
          { type: 'hardBreak' },
          { type: 'text', text: 'It times out.' },
        ],
      },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Acceptance criteria' }] },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Monthly export under 10 seconds' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Shows progress' }] }] },
        ],
      },
    ],
  };
  const text = adfToPlainLines(adf);
  assert.equal(
    text,
    'Hello Support,\nThe export is slow.\nIt times out.\nAcceptance criteria\n- Monthly export under 10 seconds\n- Shows progress',
  );
  assert.deepEqual(goalRequirements(text), ['Monthly export under 10 seconds', 'Shows progress']);
  assert.equal(adfToPlainLines(null), '');
  assert.ok(adfToPlainLines(adf, 20).length <= 20);
});

test('research needs two subject words per match and skips generic words', () => {
  const run = { epicKey: 'INV-9', projectKey: 'INV', goal: COMPLAINT };
  const jql = defaultResearchJql(run, { title: 'Research invoice export performance' });
  // Title words first, then the goal's most repeated word.
  assert.match(jql, /text ~ "(invoice export|export invoice)"/);
  assert.match(jql, /text ~ "(invoice performance|performance invoice)"/);
  assert.match(jql, /text ~ "(export performance|performance export)"/);
  assert.doesNotMatch(jql, /text ~ "users"|text ~ "[a-z]+"\)/);
  assert.match(jql, /^project = "INV" AND key != "INV-9" AND /);

  const feature = defaultResearchJql(
    { epicKey: 'TAB-3', projectKey: 'TAB', goal: `Users want this. ${FEATURE}` },
    { title: 'Find related widget work' },
  );
  // "widgets" is used three times, so it outranks longer one-off words.
  assert.match(feature, /text ~ "widget /);
  assert.doesNotMatch(feature, /users|want/);
  const cql = defaultResearchCql({ epicKey: 'TAB-3', projectKey: 'TAB', goal: FEATURE }, { title: 'Find related widget work' });
  assert.match(cql, /^type = page AND \(text ~ "widget [a-z]+"/);
});

test('one subject word still searches, as a single term', () => {
  const jql = defaultResearchJql({ epicKey: 'A-1', projectKey: 'A', goal: '' }, { title: 'Research onboarding' });
  assert.match(jql, /OR text ~ "onboarding"\)/);
});

test('readEpicText returns null when the client cannot read or the read fails', async () => {
  assert.equal(await readEpicText({}, 'A-1'), null);
  assert.equal(await readEpicText({ getIssueText: async () => ({ summary: 'S', description: 'D' }) }, ''), null);
  const warnings = [];
  const failed = await readEpicText(
    { getIssueText: async () => { throw new Error('HTTP 404'); } },
    'A-1',
    { warn: (message) => warnings.push(message) },
  );
  assert.equal(failed, null);
  assert.match(warnings[0], /Epic text read failed for A-1/);
  assert.deepEqual(
    await readEpicText({ getIssueText: async () => ({ summary: 'Invoice export', description: COMPLAINT }) }, 'A-1'),
    { summary: 'Invoice export', description: COMPLAINT },
  );
});

/**
 * @param {Record<string, any>} [overrides]
 */
function workerCtx(overrides = {}) {
  let reads = 0;
  const ctx = {
    run: { runId: 'r', epicKey: 'INV-9', projectKey: 'INV', goal: 'Speed up invoice export', status: 'running' },
    store: { async listSteps() { return []; } },
    jira: { async searchIssues() { return []; }, async getIssueLinks() { return []; } },
    now: () => 1_700_000_000_000,
    loadEpic: async () => {
      reads += 1;
      return { summary: 'Invoice export is too slow', description: COMPLAINT };
    },
    ...overrides,
  };
  return { ctx, reads: () => reads };
}

test('draft-spec takes its criteria from the Epic description when the goal is a paraphrase', async () => {
  const { ctx, reads } = workerCtx();
  const result = await draftSpecWorker(
    { stepId: 's', runId: 'r', idx: 1, title: 'Draft export spec', workerType: 'draft-spec', input: {}, attempt: 0, status: 'running', childIssueKey: 'INV-10' },
    ctx,
  );
  assert.equal(reads(), 1);
  assert.ok(result.output.acceptanceCriteria.includes('A monthly invoice export finishes in under 10 seconds'));
  assert.ok(result.output.acceptanceCriteria.every((line) => !/Every time I/.test(line)));
});

test('draft-spec with plan criteria does not read the Epic', async () => {
  const { ctx, reads } = workerCtx();
  await draftSpecWorker(
    { stepId: 's', runId: 'r', idx: 1, title: 'Draft', workerType: 'draft-spec', input: { acceptanceCriteria: ['X'] }, attempt: 0, status: 'running' },
    ctx,
  );
  assert.equal(reads(), 0);
});

test('a checklist quotes the Epic description it is given', () => {
  const result = runChecklist({
    skill: { name: 'test-plan', body: '## Checklist\n- Cover the happy path\n' },
    brief: { objective: 'Plan export tests' },
    step: { title: 'Plan export tests' },
    run: { goal: 'Speed up invoice export' },
    epicText: COMPLAINT,
  });
  assert.ok(result.notes.some((note) => note.startsWith('Case: A monthly invoice export')));
  assert.ok(result.notes.filter((note) => note.startsWith('Case: ')).length <= 3);
  assert.ok(result.notes.every((note) => !/Hello|Every time I/.test(note)));
});

test('the run summary is titled with the Epic title, and step lines do not repeat their title', async () => {
  const completed = [
    {
      stepId: 'd', runId: 'r', idx: 1, title: 'Draft Spec: Export', workerType: 'draft-spec', status: 'done',
      output: { summary: 'Draft Spec: Export', acceptanceCriteria: ['Monthly export under 10 seconds'] },
    },
    {
      stepId: 'k', runId: 'r', idx: 2, title: 'Check deps', workerType: 'check-deps', status: 'done',
      output: { summary: 'Check deps: No linked issues on INV-9.' },
    },
  ];
  const { ctx } = workerCtx({ store: { async listSteps() { return completed; } } });
  const result = await summarizeWorker(
    { stepId: 'z', runId: 'r', idx: 3, title: 'Summarize', workerType: 'summarize', status: 'running' },
    ctx,
  );
  assert.match(result.output.summary, /^Run "Invoice export is too slow" completed 2 step\(s\)\./);
  assert.match(result.output.summary, /- Draft Spec: Export: 1 acceptance criteria\. First: Monthly export under 10 seconds/);
  assert.match(result.output.summary, /- Check deps: No linked issues on INV-9\./);
  assert.doesNotMatch(result.output.summary, /Draft Spec: Export: Draft Spec/);

  // Without the Epic read, the headline skips the greeting.
  const { ctx: bare } = workerCtx({ loadEpic: undefined, run: { runId: 'r', epicKey: 'INV-9', goal: COMPLAINT } });
  const fallback = await summarizeWorker(
    { stepId: 'z', runId: 'r', idx: 3, title: 'Summarize', workerType: 'summarize', status: 'running' },
    bare,
  );
  assert.match(fallback.output.summary, /^Run "I am losing a lot of time/);
});

test('stepGist keeps a real summary and falls back for an empty output', () => {
  assert.equal(stepGist({ title: 'Research', output: { summary: 'Found 2 issues.' } }, 100), 'Found 2 issues.');
  assert.equal(stepGist({ title: 'Research', output: { issues: [1, 2] } }, 100), '2 related issue(s)');
  assert.equal(stepGist({ title: 'X', output: {} }, 100), 'completed');
  assert.equal(stepGist({ title: 'X', output: { summary: 'X' } }, 100, ''), '');
  assert.deepEqual(relevantRequirements([], 'x', 2), []);
});

test('criteria after a mid-text signature and under sub-headings are kept', () => {
  const ticket = [
    'Hi team,',
    'I keep waiting on the invoice export and it never finishes.',
    'Thanks,',
    'Robin',
    'Acceptance Criteria for the Invoice Export Ticket:',
    'Speed:',
    'A monthly export should finish within 10 seconds.',
    'Load:',
    'The service must handle at least 50 exports at once.',
    'Errors:',
    'A failed export should show a clear error message.',
  ].join('\n');
  assert.deepEqual(goalRequirements(ticket), [
    'A monthly export should finish within 10 seconds.',
    'The service must handle at least 50 exports at once.',
    'A failed export should show a clear error message.',
  ]);
});

test('an objectives list is read as rules and the closing line is not', () => {
  const epic = [
    'Give people control of their tablet home screen within the app.',
    'Key objectives include:',
    'Letting people add, remove, and reorder widgets.',
    'Saving one layout per device.',
    'This epic aims to raise engagement.',
  ].join('\n');
  assert.deepEqual(goalRequirements(epic), [
    'Letting people add, remove, and reorder widgets.',
    'Saving one layout per device.',
  ]);
});

test('risk-review and test-plan quote different lines of the same Epic', () => {
  const epic = [
    'Acceptance criteria:',
    '- Reports load within 5 seconds',
    '- A failed report shows a clear error',
    '- 100 concurrent users do not degrade performance',
    '- Existing reports are not affected (regression)',
    '- The page shows a progress bar',
  ].join('\n');
  const run = { goal: 'Faster reports' };
  const derived = (name, title) => runChecklist({
    skill: { name, body: '## Checklist\n- generic\n' },
    brief: { objective: '' },
    step: { title },
    run,
    epicText: epic,
  }).notes.filter((note) => note !== 'generic');
  const risks = derived('risk-review', 'Identify delivery risks');
  const cases = derived('test-plan', 'Create test plan');
  assert.ok(risks.some((note) => /failed report/.test(note)));
  assert.ok(risks.some((note) => /concurrent/.test(note)));
  assert.ok(cases.some((note) => /within 5 seconds/.test(note)));
  assert.notDeepEqual(risks.map((n) => n.split(': ')[1]), cases.map((n) => n.split(': ')[1]));
});

test('a product name is a poor search word and ranks after plain words', () => {
  const jql = defaultResearchJql(
    { epicKey: 'MSD-4', projectKey: 'MSD', goal: 'Investigate the slow ReloMee reporting system.' },
    { title: 'Find issues regarding ReloMee reporting slowness and current bottlenecks.' },
  );
  assert.doesNotMatch(jql, /relomee/);
  assert.match(jql, /text ~ "reporting /);
  // A name that is the only subject word is still searched.
  assert.match(
    defaultResearchJql({ epicKey: 'A-1', projectKey: 'A', goal: '' }, { title: 'Research Stripe' }),
    /text ~ "stripe"/,
  );
});
