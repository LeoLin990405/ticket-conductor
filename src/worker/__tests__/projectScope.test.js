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
