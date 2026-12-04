/**
 * A recalled memory must not be appended to a research query.
 *
 * Live, 2026-12-04, run b387145a on PAY-1: after a decision was recorded
 * for PAY, a one-step plan whose research input was JQL got the memory
 * line appended. Jira answered "Expecting either 'OR' or 'AND' but got
 * 'Memory'. (line 2, character 1)" and the step failed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore } from '../../store/index.js';
import { resolveResearchJql } from '../../worker/sources.js';
import { applyMemoriesToPlan } from '../lessons.js';

const RUN = { runId: 'r', epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Research settlement batch refunds' };

async function storeWithDecision() {
  const store = createMemoryStore();
  await store.addMemory({
    projectKey: 'PAY',
    memType: 'decision',
    scope: 'project',
    text: 'A refund is idempotent on the payment id for every settlement batch.',
    sourceIssue: 'PAY-1',
    validUntil: 0,
  });
  return store;
}

test('a JQL research input keeps its query when a memory is applied', async () => {
  const jql = 'project = PAY AND text ~ "settlement refunds"';
  const plan = await applyMemoriesToPlan({
    projectKey: 'PAY',
    epicKey: 'PAY-1',
    goal: RUN.goal,
    steps: [{ title: 'Research settlement batch refunds', workerType: 'research', input: jql, dependsOn: [] }],
    maxSteps: 8,
  }, { store: await storeWithDecision() });

  assert.equal(plan.usedMemory.length, 1, 'the memory is still applied');
  const [step] = plan.steps;
  assert.equal(typeof step.input, 'object');
  assert.equal(step.input.jql, jql);
  assert.equal(step.input.memoryNotes.length, 1);
  assert.match(step.input.memoryNotes[0], /^Memory /);
  assert.equal(resolveResearchJql(step, { run: RUN }), jql, 'research runs the same query');
});

test('a plain text input still gets the memory line appended', async () => {
  const plan = await applyMemoriesToPlan({
    projectKey: 'PAY',
    epicKey: 'PAY-1',
    goal: RUN.goal,
    steps: [{ title: 'Research settlement batch refunds', workerType: 'research', input: 'settlement batch refunds', dependsOn: [] }],
    maxSteps: 8,
  }, { store: await storeWithDecision() });
  const [step] = plan.steps;
  assert.equal(typeof step.input, 'string');
  assert.match(step.input, /^settlement batch refunds\nMemory /);
});
