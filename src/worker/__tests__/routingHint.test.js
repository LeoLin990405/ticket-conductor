/**
 * Novelty #8 spike. The hint is a suggestion from Jira fields the research
 * search already reads. It is not a Teamwork Graph client.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

import { parsePlanSteps } from '../../actions/index.js';
import { publicStatusStep } from '../../actions/contract.js';
import { normalizeIssues } from '../sources.js';
import { researchWorker } from '../workerTypes.js';
import {
  JIRA_ROUTING_FIELDS,
  issueWithoutRoutingFields,
  publicRoutingHint,
  routingFieldsFromJiraIssue,
  routingHintFromIssues,
  routingHintSentence,
} from '../routingHint.js';

const root = new URL('../../../', import.meta.url);

/**
 * @param {string} path
 * @returns {string}
 */
function read(path) {
  return readFileSync(new URL(path, root), 'utf8');
}

const ada = { accountId: 'acct-ada', displayName: 'Ada Lovelace' };
const grace = { accountId: 'acct-grace', displayName: 'Grace Hopper' };

test('the manifest does not request a Teamwork Graph scope', () => {
  const manifest = parse(read('manifest.yml'));
  assert.deepEqual(manifest.permissions.scopes, [
    'read:jira-work',
    'write:jira-work',
    'storage:app',
    'search:confluence',
  ]);
  const text = read('manifest.yml');
  assert.equal(/read:graph:/.test(text), false);
  assert.equal(/requestTeamworkGraph/.test(text), false);
  assert.equal(/teamwork-graph/i.test(text), false);
  const sources = [
    'src/worker/routingHint.js',
    'src/worker/sources.js',
    'src/worker/content.js',
    'src/run/forgeJiraClient.js',
    'src/actions/index.js',
  ];
  for (const path of sources) {
    assert.equal(read(path).includes('requestTeamworkGraph'), false, path);
  }
  assert.equal(read('src/actions/index.js').includes('routingHint'), false);
});

test('Jira search asks for assignee and reporter on the existing endpoint', () => {
  assert.equal(JIRA_ROUTING_FIELDS, 'assignee,reporter,components');
  const rich = `fields=summary,status,issuetype,description,${JIRA_ROUTING_FIELDS}`;
  assert.ok(read('src/worker/sources.js').includes(rich));
  assert.ok(read('tests/simulation/fakes.mjs').includes(rich));
  const plain = `fields=summary,status,issuetype,${JIRA_ROUTING_FIELDS}`;
  assert.ok(read('src/run/forgeJiraClient.js').includes(plain));
  assert.ok(read('tests/e2e/fakes.mjs').includes(plain));
});

test('a search with no person does not grow the issue object', () => {
  const raw = {
    key: 'PAY-3',
    fields: {
      summary: 'Refund the payment',
      status: { name: 'To Do' },
      issuetype: { name: 'Story' },
      description: 'Once.',
      assignee: null,
      reporter: null,
      components: [],
    },
  };
  const normalized = normalizeIssues({ issues: [raw] });
  assert.deepEqual(Object.keys(normalized[0]), ['key', 'summary', 'status', 'issueType', 'excerpt', 'url']);
  assert.equal(routingFieldsFromJiraIssue(raw).assignee, undefined);
  assert.equal(routingHintFromIssues(normalized), null);
  assert.equal(routingHintSentence(null), '');
  assert.equal(issueWithoutRoutingFields(normalized[0]), normalized[0]);
});

test('the hint names the assignee who shows up most, and a second call matches', () => {
  const issues = [
    {
      key: 'PAY-80',
      summary: 'Refund API',
      assignee: ada,
      reporter: grace,
      components: [{ name: 'Payments' }],
    },
    {
      key: 'PAY-81',
      summary: 'Refund ledger',
      assignee: ada,
      components: ['Payments', 'Payments'],
    },
    {
      key: 'PAY-82',
      summary: 'Ledger export',
      assignee: grace,
      components: [{ name: 'Ledger' }],
    },
    {
      key: 'PAY-3',
      summary: 'Unassigned story',
      assignee: null,
    },
  ];
  const before = JSON.stringify(issues);
  const hint = routingHintFromIssues(issues);
  const again = routingHintFromIssues(issues);
  assert.deepEqual(hint, again);
  assert.equal(JSON.stringify(issues), before);
  assert.deepEqual(hint, {
    source: 'jira-work',
    accountId: 'acct-ada',
    displayName: 'Ada Lovelace',
    role: 'assignee',
    count: 2,
    components: ['Payments'],
    issueKeys: ['PAY-80', 'PAY-81'],
  });
  assert.equal(
    routingHintSentence(hint),
    'Likely owner: Ada Lovelace (assignee on 2 related issues, component Payments).',
  );
  assert.deepEqual(publicRoutingHint(hint), hint);
  assert.equal(publicRoutingHint({ source: 'teamwork-graph', accountId: 'acct-ada', role: 'assignee', count: 1 }), null);
});

test('a tie breaks on account id and a reporter is used only when nobody is assigned', () => {
  const tied = routingHintFromIssues([
    { key: 'PAY-1', assignee: { accountId: 'acct-z', displayName: 'Zed' } },
    { key: 'PAY-2', assignee: { accountId: 'acct-a', displayName: 'Ann' } },
  ]);
  assert.equal(tied.accountId, 'acct-a');
  assert.equal(tied.role, 'assignee');

  const reported = routingHintFromIssues([
    {
      key: 'PAY-9',
      assignee: null,
      reporter: grace,
      components: [{ name: 'Payments' }],
    },
  ]);
  assert.equal(reported.role, 'reporter');
  assert.equal(reported.accountId, 'acct-grace');
  assert.equal(
    routingHintSentence(reported),
    'Likely prior contributor: Grace Hopper (reporter on 1 related issue, component Payments).',
  );
  assert.equal(routingHintFromIssues([
    { key: 'PAY-4', components: [{ name: 'Payments' }] },
  ]), null);
});

test('an empty search and a permission-shaped person are not a hint', () => {
  assert.equal(routingHintFromIssues([]), null);
  assert.equal(routingHintFromIssues(null), null);
  assert.equal(routingHintFromIssues([
    { key: 'PAY-1', assignee: {} },
    { key: 'PAY-2', assignee: { accountId: '', displayName: 'Hidden' } },
    { key: 'PAY-3', assignee: { accountId: 'not an id', displayName: 'Spaces' } },
    { key: 'PAY-4', assignee: { accountId: 'user@example.com', displayName: 'Mail' } },
    { key: 'PAY-5', assignee: { accountId: 'sk-livetestkey', displayName: 'Secret' } },
  ]), null);
  const scrubbed = routingHintFromIssues([
    { key: 'PAY-6', assignee: { accountId: 'acct-ada', displayName: 'token = sk-livetestkey' } },
  ]);
  assert.equal(scrubbed.displayName, '');
  assert.equal(routingHintSentence(scrubbed), 'Likely owner: acct-ada (assignee on 1 related issue).');
});

test('parsePlanSteps still rejects a cycle before any hint exists', () => {
  assert.throws(
    () => parsePlanSteps([
      { title: 'A', workerType: 'research', dependsOn: [1] },
      { title: 'B', workerType: 'research', dependsOn: [0] },
    ]),
    /cycle/i,
  );
});

test('research stores the hint on output, keeps the issue list, and only comments', async () => {
  const result = await researchWorker(
    {
      stepId: 'step-1',
      runId: 'run-1',
      idx: 0,
      title: 'Research refunds',
      workerType: 'research',
      status: 'running',
      attempt: 0,
      createdAt: 1,
      childIssueKey: 'PAY-101',
      input: { jql: 'project = PAY', confluence: false },
    },
    {
      run: {
        runId: 'run-1',
        epicKey: 'PAY-1',
        projectKey: 'PAY',
        goal: 'Refunds',
        status: 'running',
      },
      store: { async listSteps() { return []; } },
      jira: {
        async searchIssues() {
          return [
            {
              key: 'PAY-80',
              summary: 'Refund API',
              status: 'To Do',
              issueType: 'Story',
              assignee: ada,
              components: ['Payments'],
            },
            {
              key: 'PAY-3',
              summary: 'Unassigned',
              status: 'To Do',
              issueType: 'Story',
            },
          ];
        },
      },
      now: () => 1,
      logger: { warn() {}, error() {}, info() {} },
      attempt: 0,
    },
  );
  assert.equal(Object.hasOwn(result.output.issues[0], 'assignee'), false);
  assert.equal(Object.hasOwn(result.output.issues[1], 'assignee'), false);
  assert.equal(result.output.routingHint.accountId, 'acct-ada');
  assert.equal(result.output.routingHint.issueKeys.includes('PAY-3'), false);
  assert.equal(result.effects.length, 1);
  assert.equal(result.effects[0].kind, 'comment');
  assert.equal(result.effects[0].discriminator, 'research-comment');
  assert.equal(result.effects[0].payload.bodyText.includes('Likely owner: Ada Lovelace'), true);
  assert.equal(result.effects[0].payload.bodyText.split('Likely owner:').length, 2);
  const status = publicStatusStep({ ...result, idx: 0, title: 'Research refunds', workerType: 'research', status: 'done', attempt: 0 });
  assert.deepEqual(status.routingHint, result.output.routingHint);
  assert.equal(Object.hasOwn(status, 'output'), false);

  const quiet = await researchWorker(
    {
      stepId: 'step-2',
      runId: 'run-1',
      idx: 0,
      title: 'Research refunds',
      workerType: 'research',
      status: 'running',
      attempt: 0,
      createdAt: 1,
      childIssueKey: 'PAY-102',
      input: { jql: 'project = PAY', confluence: false },
    },
    {
      run: {
        runId: 'run-1',
        epicKey: 'PAY-1',
        projectKey: 'PAY',
        goal: 'Refunds',
        status: 'running',
      },
      store: { async listSteps() { return []; } },
      jira: {
        async searchIssues() {
          return [{ key: 'PAY-3', summary: 'Unassigned', status: 'To Do', issueType: 'Story' }];
        },
      },
      now: () => 1,
      logger: { warn() {}, error() {}, info() {} },
      attempt: 0,
    },
  );
  assert.equal(Object.hasOwn(quiet.output, 'routingHint'), false);
  assert.equal(quiet.effects[0].payload.bodyText.includes('Likely owner:'), false);
  assert.equal(Object.hasOwn(publicStatusStep(quiet), 'routingHint'), false);
});

test('a refused search throws before any effect is returned', async () => {
  await assert.rejects(
    () => researchWorker(
      {
        stepId: 'step-1',
        runId: 'run-1',
        idx: 0,
        title: 'Research refunds',
        workerType: 'research',
        status: 'running',
        attempt: 0,
        createdAt: 1,
        childIssueKey: 'PAY-101',
        input: { jql: 'project = PAY', confluence: false },
      },
      {
        run: {
          runId: 'run-1',
          epicKey: 'PAY-1',
          projectKey: 'PAY',
          goal: 'Refunds',
          status: 'running',
        },
        store: { async listSteps() { return []; } },
        jira: {
          async searchIssues() {
            throw new Error('Jira 403 missing access to billing-api');
          },
        },
        now: () => 1,
        logger: { warn() {}, error() {}, info() {} },
        attempt: 0,
      },
    ),
    /403/,
  );
});
