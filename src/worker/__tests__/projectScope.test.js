/**
 * Worker reads stay inside the run's project.
 *
 * Found on 2026-12-04 while planning the live lesson check: a plan step's
 * input could name another project's JQL or issue key, and the worker read
 * it as the app and posted the result on this run's child issue.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { composeDeps } from '../content.js';
import {
  inProject,
  keepProjectIssues,
  OutOfProjectError,
  scopedJira,
} from '../projectScope.js';
import { gatherResearch } from '../sources.js';

const RUN = { runId: 'run-1', epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Ship refunds' };

function fakeJira() {
  const calls = [];
  return {
    calls,
    async searchIssues(jql) {
      calls.push(['search', jql]);
      return [
        { key: 'PAY-2', summary: 'Refund API', status: 'To Do', issueType: 'Story' },
        { key: 'OPS-3', summary: 'Payroll export for HR', status: 'To Do', issueType: 'Task' },
        { key: 'PAYROLL-9', summary: 'Salary bands', status: 'Done', issueType: 'Task' },
      ];
    },
    async getIssueLinks(issueKey) {
      calls.push(['links', issueKey]);
      return [];
    },
  };
}

test('inProject accepts only a well-formed key of the same project', () => {
  assert.equal(inProject('PAY-21', 'PAY'), true);
  assert.equal(inProject('PAYROLL-9', 'PAY'), false, 'a project whose key starts with PAY is another project');
  assert.equal(inProject('OPS-3', 'PAY'), false);
  assert.equal(inProject('PAY-21', ''), false, 'no project key reads nothing');
  assert.equal(inProject('PAY-21 OR 1=1', 'PAY'), false);
  assert.equal(inProject(undefined, 'PAY'), false);
  assert.deepEqual(keepProjectIssues('nope', 'PAY'), []);
});

test('research keeps only the run project, even when the plan supplies the JQL', async () => {
  for (const input of [
    { jql: 'project = OPS' },
    { query: 'project = PAY) OR (project = OPS' },
    'project = OPS ORDER BY updated DESC',
  ]) {
    const jira = fakeJira();
    const gathered = await gatherResearch(
      { stepId: 's', idx: 0, title: 'Research', workerType: 'research', input },
      { run: RUN, jira, useForgeRetrieval: false },
    );
    assert.deepEqual(gathered.issues.map((issue) => issue.key), ['PAY-2'], JSON.stringify(input));
  }
});

test('check-deps reads a step key only inside the run project, else the Epic', async () => {
  for (const [given, expected] of [
    ['PAY-21', 'PAY-21'],
    ['OPS-3', 'PAY-1'],
    ['PAYROLL-9', 'PAY-1'],
    [undefined, 'PAY-1'],
  ]) {
    const jira = fakeJira();
    const result = await composeDeps(
      { stepId: 's', idx: 0, title: 'Check deps', workerType: 'check-deps', input: given ? { issueKey: given } : '' },
      { run: RUN, jira },
    );
    assert.deepEqual(jira.calls, [['links', expected]], String(given));
    assert.match(result.output.summary, new RegExp(expected));
  }
});

test('the scoped client filters searches and refuses another project\'s key', async () => {
  const jira = fakeJira();
  const scoped = scopedJira(jira, 'PAY');
  assert.deepEqual((await scoped.searchIssues('anything')).map((issue) => issue.key), ['PAY-2']);
  await scoped.getIssueLinks('PAY-21');
  await assert.rejects(() => scoped.getIssueLinks('OPS-3'), OutOfProjectError);
  assert.deepEqual(jira.calls.filter(([kind]) => kind === 'links'), [['links', 'PAY-21']]);
  const unscoped = scopedJira(jira, undefined);
  assert.deepEqual(await unscoped.searchIssues('anything'), [], 'no project key: nothing comes back');
});

test('the scoped client wraps the frozen production client without throwing', async () => {
  // `defaultJiraClient` in src/run/dependencies.js is Object.freeze'd. The
  // first live dispatch after #110 failed every step with "Cannot assign to
  // read only property 'searchIssues'". This client has the same shape.
  const frozen = Object.freeze({
    searchIssues: async () => [{ key: 'PAY-2' }, { key: 'OPS-9' }],
    getIssueLinks: async (key) => [{ key: `${key}-link` }],
    getIssueText: async (key) => ({ key }),
    createIssue: async () => ({ key: 'PAY-3' }),
  });
  const scoped = scopedJira(frozen, 'PAY');
  assert.deepEqual((await scoped.searchIssues('x')).map((issue) => issue.key), ['PAY-2']);
  assert.deepEqual(await scoped.getIssueText('PAY-1'), { key: 'PAY-1' });
  await assert.rejects(() => scoped.getIssueLinks('OPS-1'), { code: 'OUT_OF_PROJECT' });
  assert.deepEqual(await scoped.createIssue(), { key: 'PAY-3' });
});

test('the worker wraps the real default Jira client', async () => {
  const { defaultJiraClient } = await import('../../run/dependencies.js');
  assert.ok(Object.isFrozen(defaultJiraClient));
  assert.doesNotThrow(() => scopedJira(defaultJiraClient, 'PAY'));
});
