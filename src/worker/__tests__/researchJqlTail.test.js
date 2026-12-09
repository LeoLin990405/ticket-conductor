/**
 * A research step's JQL without what the plan or the agent added after it.
 *
 * Live on development 5.68.0 (run a991ae7d, TMG-1, 2026-12-09) the agent
 * copied the recalled decision onto the only step, a research step whose
 * input was JQL: "… ORDER BY created DESC. Constraint: An invoice CSV export
 * only lists accounts …". Jira answered HTTP 400 ("Expecting either 'ASC' or
 * 'DESC' but got 'DESC.'"), the step failed without a retry and the run was
 * blocked. The first two tests fail on main 44d1731.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { cleanResearchJql, resolveResearchJql } from '../sources.js';

const RUN = { runId: 'r1', projectKey: 'TMG', epicKey: 'TMG-1', goal: 'Export monthly invoices as CSV' };

function jqlFor(input) {
  return resolveResearchJql({ title: 'Research related issues', workerType: 'research', input }, { run: RUN });
}

test('the live input: an agent-labelled decision after the query is dropped', () => {
  assert.equal(
    jqlFor('project = TMG AND issuetype = Epic ORDER BY created DESC. Constraint: An invoice CSV export only lists accounts the requesting user can see.'),
    'project = TMG AND issuetype = Epic ORDER BY created DESC',
  );
});

test('a recall line the plan appended to a JQL input is dropped', () => {
  assert.equal(
    jqlFor('project = PAY AND labels = refunds ORDER BY created ASC\nMemory e24ad039 (confidence 0.75, scope project): Refunds are idempotent on the payment id.'),
    'project = PAY AND labels = refunds ORDER BY created ASC',
  );
});

test('a full stop or semicolon at the end is dropped; the object inputs are cleaned too', () => {
  assert.equal(jqlFor('project = PAY AND labels = refunds ORDER BY created ASC.'), 'project = PAY AND labels = refunds ORDER BY created ASC');
  assert.equal(cleanResearchJql('project = PAY; Decision — keep one ledger line'), 'project = PAY');
  assert.equal(
    resolveResearchJql({ input: { jql: 'labels = refunds. Rule: one refund per payment id' } }, { run: RUN }),
    'labels = refunds',
  );
  assert.equal(
    resolveResearchJql({ input: { query: 'labels = refunds;' } }, { run: RUN }),
    'labels = refunds',
  );
});

test('a label inside a quoted value is part of the query', () => {
  const jql = 'project = PAY AND text ~ "rule: x. Decision: y" ORDER BY created ASC';
  assert.equal(cleanResearchJql(jql), jql);
  assert.equal(cleanResearchJql('summary ~ "say \\"Rule: x\\"" ORDER BY key'), 'summary ~ "say \\"Rule: x\\"" ORDER BY key');
});

test('a query that is wrong on its own stays wrong (the lesson shot)', () => {
  assert.equal(jqlFor('project = PAY AND AND labels = refunds'), 'project = PAY AND AND labels = refunds');
  assert.equal(cleanResearchJql('project = PAY AND labels = refunds'), 'project = PAY AND labels = refunds');
});
