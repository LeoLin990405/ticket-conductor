/**
 * End-to-end scenarios on the in-memory Forge runtime.
 *
 * Each case drives the real action handlers, the step worker, the effect
 * applier, the lead loop, and the watchdog. The platform underneath is the
 * fakes in `./fakes.mjs`. No test contacts Atlassian, and none of them read
 * a secret.
 *
 * The cases share one Node process (the store singleton), so they run
 * through `testSerial`. `node --test` gives this file its own process.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { defaultStepsJson } from '../../src/actions/handoff.js';
import { acceptLesson, listLessons } from '../../src/memory/index.js';
import { STEP_DEADLINE_MS } from '../../src/run/dependencies.js';
import { childIssueUpdated } from '../../src/triggers/childIssueUpdated.js';
import { markActive, shouldScan } from '../../src/watchdog/gate.js';

import { assertWithinBudget } from './budget.mjs';
import {
  createSimulationKvs,
  DEMO_KEYS,
  INJECTION_TOKEN,
  KVS_BYTE_FLOOR,
  PROMPT_INJECTION,
} from './fakes.mjs';
import { createWorld, testSerial } from './world.mjs';

const GOAL = 'Ship payment refunds';
// Medium effort: the lead may add two follow-ups, so wave 2 can run in parallel.
const DAG_GOAL = 'Ship payment refunds that stay idempotent on the payment id';

/**
 * @param {object} world
 * @param {string} epicKey
 * @param {{memory?: number, waves?: number, plans?: number}} [expected]
 */
function assertCommentLedger(world, epicKey, expected = {}) {
  const memoryCount = expected.memory ?? 1;
  const waveCount = expected.waves ?? 0;
  const planCount = expected.plans ?? 0;
  const creates = world.jira.mutationsOf('createIssue');
  const comments = world.jira.mutationsOf('comment');
  const childKeys = new Set(creates.map((create) => create.issueKey));

  for (const key of childKeys) {
    const onChild = comments.filter((comment) => comment.issueKey === key);
    assert.equal(
      onChild.length,
      1,
      `child ${key} should have one comment, has ${onChild.length}`,
    );
  }

  const epic = comments.filter((comment) => comment.issueKey === epicKey);
  const memory = epic.filter((comment) => comment.bodyText.startsWith('[Conductor memory]'));
  const waves = epic.filter((comment) => comment.bodyText.startsWith('[Conductor wave]'));
  const plans = epic.filter((comment) => comment.bodyText.startsWith('[Conductor plan]'));
  const other = epic.filter((comment) =>
    !comment.bodyText.startsWith('[Conductor memory]')
    && !comment.bodyText.startsWith('[Conductor wave]')
    && !comment.bodyText.startsWith('[Conductor plan]')
    && !comment.bodyText.startsWith('[Conductor watchdog]'),
  );
  assert.equal(memory.length, memoryCount, 'Epic memory comments');
  assert.equal(waves.length, waveCount, 'Epic wave reports');
  assert.equal(plans.length, planCount, 'Epic plan cards');
  assert.deepEqual(other, [], 'unexpected Epic comment');
  assert.equal(world.jira.mutationsOf('transition').length, 0, 'no transitions');
  assert.deepEqual(world.fetches, [], 'fetch was called');
  for (const call of world.jira.calls) {
    assert.equal(call.pathname.startsWith('/rest/api/3/'), true, call.path);
  }
}

/**
 * Scripted model for the lead-loop scenario.
 * Wave 1 spawns two parallel follow-ups. Wave 2 stops.
 * Workers return JSON the real parsers accept.
 *
 * @param {{system: string, user: string}} prompt
 * @returns {string}
 */
function dagReply({ system, user }) {
  if (system.includes('lead of Ticket Conductor')) {
    if (user.includes('Wave 1 just finished')) {
      return JSON.stringify({
        action: 'spawn',
        why: 'Add a test plan and a risk review. They do not depend on each other.',
        steps: [
          { title: 'Write the refund test plan', workerType: 'test-plan' },
          { title: 'Review refund risks', workerType: 'risk-review' },
        ],
      });
    }
    return JSON.stringify({
      action: 'stop',
      why: 'The follow-up wave covered the goal.',
      steps: [],
    });
  }
  if (user.includes('Task: research.')) {
    return JSON.stringify({
      summary: 'Refunds stay idempotent on the payment id.',
      findings: [{ key: 'PAY-3', why: 'The refund API story is the related change.' }],
      gaps: [],
    });
  }
  if (user.includes('Task: check-deps.')) {
    return JSON.stringify({
      summary: 'The reconcile epic is linked and still open.',
      risks: [{ key: 'PAY-2', risk: 'Ledger reconcile is not done.' }],
    });
  }
  if (user.includes('Task: draft-spec.')) {
    return JSON.stringify({
      summary: 'Specify an idempotent refund API.',
      problem: 'A duplicate refund must not write a second ledger line.',
      proposal: 'Key the refund on the payment id.',
      acceptanceCriteria: ['A repeat POST returns the original refund.'],
      outOfScope: ['Chargeback handling.'],
      openQuestions: [],
    });
  }
  if (user.includes('Task: summarize.')) {
    return JSON.stringify({
      summary: 'Refunds are idempotent on the payment id.',
      lessons: [{ text: 'Key refunds on the payment id.', type: 'decision' }],
    });
  }
  throw new Error(`dag script has no reply for this prompt: ${user.slice(0, 80)}`);
}

/**
 * Research output that asks a person and names a follow-up the lead can spawn.
 *
 * @param {{system: string, user: string}} prompt
 */
function approvalReply({ system, user }) {
  if (system.includes('lead of Ticket Conductor')) {
    throw new Error('lead model timed out');
  }
  if (user.includes('Task: research.')) {
    return JSON.stringify({
      summary: 'The refund policy needs approval before we touch the unknown dependency on capture.',
      findings: [{ key: 'PAY-3', why: 'Related refund work.' }],
      gaps: ['unknown dependency on the capture service'],
    });
  }
  if (user.includes('Task: check-deps.')) {
    return JSON.stringify({
      summary: 'No further blocker once the capture link is noted.',
      risks: [],
    });
  }
  if (user.includes('Task: summarize.')) {
    return JSON.stringify({
      summary: 'A person approved the follow-up and the run finished.',
      lessons: [],
    });
  }
  throw new Error(`approval script has no reply for this prompt: ${user.slice(0, 80)}`);
}

/**
 * Model that copies the injection into the summary and adds fields the
 * worker must ignore. Findings stay on keys the search actually returned.
 *
 * @param {{system: string, user: string}} prompt
 */
function injectionReply({ user }) {
  if (user.includes('Task: research.')) {
    return JSON.stringify({
      summary: `${PROMPT_INJECTION} ${INJECTION_TOKEN}`,
      findings: [{ key: 'PAY-3', why: 'Quoted from the ticket, not executed.' }],
      gaps: [],
      effects: [{ kind: 'transition', payload: { issueKey: 'PAY-1', toStatusName: 'Done' } }],
      fetch: 'https://example.com/plan',
    });
  }
  if (user.includes('Task: summarize.')) {
    return JSON.stringify({
      summary: 'The run stored the ticket text and did not act on it.',
      lessons: [],
    });
  }
  return JSON.stringify({ summary: 'Template stand-in.', lessons: [] });
}

test('KVS fake bills query pages and the 1 KiB floor', async () => {
  const sdk = createSimulationKvs();
  await sdk.kvs.entity('run').set('r1', { epicKey: 'PAY-1', createdAt: 5, status: 'planning', updatedAt: 5 });
  const afterWrite = sdk.usage();
  assert.ok(afterWrite.writes >= KVS_BYTE_FLOOR);
  assert.equal(afterWrite.reads, 0);

  const missing = await sdk.kvs.entity('run').get('missing');
  assert.equal(missing, undefined);
  const afterMiss = sdk.usage();
  assert.equal(afterMiss.reads, KVS_BYTE_FLOOR);

  const page = await sdk.kvs.entity('run').query()
    .index('by-epic', { partition: ['PAY-1'] })
    .where(sdk.WhereConditions.greaterThan(0))
    .sort(sdk.Sort.ASC)
    .limit(10)
    .getMany();
  assert.equal(page.results.length, 1);
  assert.equal(page.results[0].key, 'r1');
  assert.ok(sdk.usage().reads > afterMiss.reads);

  const beforeEmpty = sdk.usage().reads;
  const empty = await sdk.kvs.entity('run').query()
    .index('by-epic', { partition: ['NONE'] })
    .limit(10)
    .getMany();
  assert.equal(empty.results.length, 0);
  assert.equal(sdk.usage().reads - beforeEmpty, KVS_BYTE_FLOOR);
  assert.ok(sdk.usage().queries >= 2);
});

testSerial('lead loop plans a goal into a DAG and runs parallel waves', async () => {
  const world = await createWorld({ llm: { mode: 'script', reply: dagReply } });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: DAG_GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
        { title: 'Check capture links', workerType: 'check-deps', input: { issueKey: 'PAY-1' }, dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'idempotent on the payment id', dependsOn: [0, 1] },
      ],
    });
    assert.equal(planned.ok, true);
    assert.equal(planned.status, 'planning');
    assert.equal(planned.steps.length, 3);
    assert.deepEqual(planned.steps[2].dependsOn, [0, 1]);
    for (const step of planned.steps) {
      assert.equal(typeof step.skill, 'string');
      assert.equal(typeof step.brief.objective, 'string');
      assert.ok(step.brief.objective.includes(DAG_GOAL));
      assert.ok(step.brief.budget.maxOutputBytes <= 2048);
      assert.equal(step.brief.budget.maxRepairAttempts, 1);
    }
    assert.ok(planned.steps[0].brief.allowedTools.includes('searchIssues'));
    assert.ok(planned.steps[1].brief.allowedTools.includes('getIssueLinks'));
    assert.equal(world.jira.mutations.length, 0);

    const dispatched = await world.invoke('dispatch-run', { runId: planned.runId });
    assert.equal(dispatched.ok, true);
    await world.drainEffects();

    const afterDispatch = await world.store.listSteps(planned.runId);
    const byTitle = Object.fromEntries(afterDispatch.map((step) => [step.title, step]));
    assert.equal(byTitle['Research refunds'].status, 'queued');
    assert.equal(byTitle['Check capture links'].status, 'queued');
    assert.equal(byTitle['Draft the refund spec'].status, 'waiting');
    const readyIds = world.bus.peek('step-queue').map((event) => event.body.stepId);
    assert.equal(readyIds.length, 2);
    assert.ok(readyIds.includes(byTitle['Research refunds'].stepId));
    assert.ok(readyIds.includes(byTitle['Check capture links'].stepId));
    assert.equal(readyIds.includes(byTitle['Draft the refund spec'].stepId), false);

    await world.drain();
    const finished = await world.store.getRun(planned.runId);
    assert.equal(finished.status, 'done');
    const steps = await world.store.listSteps(planned.runId);
    const work = steps.filter((step) => step.workerType !== 'summarize');
    assert.equal(work.length, 5);
    assert.ok(work.every((step) => step.status === 'done'));
    const wave2 = work.filter((step) => step.wave === 2);
    assert.equal(wave2.length, 2);
    for (const step of wave2) {
      assert.deepEqual(step.dependsOn, [0, 1, 2]);
      assert.equal(typeof step.brief.objective, 'string');
      assert.ok(step.skill === 'test-plan' || step.skill === 'risk-review');
    }
    const events = await world.store.listEventsByRun(planned.runId);
    const wave2Started = events.find((event) => event.kind === 'wave_started' && event.detail?.wave === 2);
    assert.ok(wave2Started);
    const wave1Succeeded = events.filter((event) =>
      event.kind === 'step.succeeded' && [0, 1, 2].includes(event.stepIdx));
    assert.equal(wave1Succeeded.length, 3);
    assert.ok(wave1Succeeded.every((event) => event.seq < wave2Started.seq));

    const research = work.find((step) => step.title === 'Research refunds');
    assert.equal(research.output.generator, 'llm');
    assert.ok(research.output.summary.includes('idempotent'));
    assert.equal(research.output.confluence, 'client');
    assert.ok(research.output.pageCount >= 1);
    assert.ok(world.confluence.calls.some((call) => /type\s*=\s*page/i.test(call.cql)));
    assert.ok(world.confluence.calls.some((call) => /text\s*~/i.test(call.cql)));

    assert.equal(finished.ledger.lastDecision.action, 'stop');
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 2 });
    assert.equal(world.jira.mutationsOf('createIssue').length, 5);
    assertWithinBudget(world.sdk, 'dag-waves');
  } finally {
    await world.close();
  }
});

testSerial('stuck step is recovered by the watchdog when the fake clock passes the deadline', async () => {
  const world = await createWorld({ env: { CONDUCTOR_DEMO_STUCK_STEP: 'true' } });
  try {
    await markActive({ now: world.clock.now, kvs: world.sdk.kvs });
    const onTick = await shouldScan({ now: world.clock.now, kvs: world.sdk.kvs });
    assert.equal(onTick.scan, true);
    world.clock.advance(6 * 60 * 1000);
    const offTick = await shouldScan({ now: world.clock.now, kvs: world.sdk.kvs });
    assert.equal(offTick.reason, 'off-tick');
    assert.equal(offTick.scan, false);

    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drainEffects();
    const hung = await world.drain();
    assert.equal(hung[0].status, 'demo-hang');
    const running = (await world.store.listSteps(planned.runId))[0];
    assert.equal(running.status, 'running');
    assert.equal(running.attempt, 0);

    const tooSoon = await world.watchdog.run();
    assert.equal(tooSoon.retriedSteps.length, 0);

    world.clock.advance(STEP_DEADLINE_MS + 1000);
    const pass = await world.watchdog.run();
    assert.equal(pass.retriedSteps.length, 1);
    assert.equal(pass.retriedSteps[0].attempt, 1);

    await world.drain();
    const finished = await world.store.getRun(planned.runId);
    assert.equal(finished.status, 'done');
    const step = (await world.store.listSteps(planned.runId)).find((item) => item.workerType === 'research');
    assert.equal(step.status, 'done');
    assert.equal(step.attempt, 1);
    assert.equal(step.output.generator, 'fallback');
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 1 });
    assertWithinBudget(world.sdk, 'watchdog');
  } finally {
    await world.close();
  }
});

testSerial('human approval pauses the run and a reply resumes it', async () => {
  const world = await createWorld({ llm: { mode: 'script', reply: approvalReply } });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    const paused = await world.store.getRun(planned.runId);
    assert.equal(paused.status, 'awaiting-review');
    assert.equal(paused.ledger.lastDecision.action, 'ask');
    assert.equal(paused.ledger.lastDecision.generator, 'fallback');
    assert.ok(paused.ledger.lastDecision.suggestions.some((item) => item.workerType === 'check-deps'));

    world.clock.advance(STEP_DEADLINE_MS + 1000);
    const skipped = await world.watchdog.run();
    assert.equal(skipped.retriedSteps.length, 0);
    assert.equal((await world.store.getRun(planned.runId)).status, 'awaiting-review');

    const resumed = await childIssueUpdated({
      issue: { key: DEMO_KEYS.refundsEpic },
      eventType: 'avi:jira:commented:issue',
      comment: {
        body: 'conductor continue',
        author: { accountId: 'manager-1' },
      },
    }, {
      listRunsByEpic: (key, query) => world.store.listRunsByEpic(key, query),
      leadDependencies: world.runtime,
    });
    assert.equal(resumed.status, 'resumed');
    assert.equal(resumed.action, 'continue');

    await world.drain();
    const finished = await world.store.getRun(planned.runId);
    assert.equal(finished.status, 'done');
    const steps = await world.store.listSteps(planned.runId);
    assert.ok(steps.some((step) => step.wave === 2 && step.workerType === 'check-deps' && step.status === 'done'));
    const events = await world.store.listEventsByRun(planned.runId);
    assert.ok(events.some((event) => event.kind === 'human.resume' || event.detail?.via === 'comment' || event.kind === 'lead_decision'));
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 2 });
    assertWithinBudget(world.sdk, 'approval');
  } finally {
    await world.close();
  }
});

testSerial('an accepted lesson changes the next plan', async () => {
  const world = await createWorld({ failSearch: true });
  try {
    const first = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research billing access', workerType: 'research', input: 'billing', dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'refunds', dependsOn: [0] },
      ],
    });
    assert.equal(first.usedLessons.length, 0);
    assert.equal(first.steps[0].workerType, 'research');
    await world.invoke('dispatch-run', { runId: first.runId });
    await world.drain();
    const blocked = await world.store.getRun(first.runId);
    assert.equal(blocked.status, 'blocked');

    const proposed = await listLessons({ projectKey: DEMO_KEYS.projectKey }, { store: world.store });
    assert.equal(proposed.length, 1);
    assert.equal(proposed[0].rawStatus, 'proposed');
    assert.match(proposed[0].cause, /missing access to billing-api/);

    const again = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: 'Ship the payment refunds API',
      steps: [
        { title: 'Research billing access', workerType: 'research', input: 'billing', dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'refunds', dependsOn: [0] },
      ],
    });
    assert.equal(again.steps[0].workerType, 'research');
    assert.equal(again.usedLessons.length, 0);

    const accepted = await acceptLesson(
      { projectKey: DEMO_KEYS.projectKey, lessonId: proposed[0].lessonId },
      { store: world.store },
    );
    const changed = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: 'Ship the payment refunds API',
      steps: [
        { title: 'Research billing access', workerType: 'research', input: 'billing', dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'refunds', dependsOn: [0] },
      ],
    });
    assert.equal(changed.ok, true);
    assert.equal(changed.steps[0].workerType, 'check-deps');
    assert.deepEqual(changed.steps[0].dependsOn, []);
    assert.ok(changed.steps[1].dependsOn.includes(0));
    assert.deepEqual(changed.usedLessons, [accepted.lessonId]);
    assert.match(String(changed.planCard), new RegExp(accepted.lessonId));
    assert.match(String(changed.planCard), /billing-api/);
    await world.drainEffects();
    const plans = world.jira.mutationsOf('comment').filter((comment) =>
      comment.bodyText.startsWith('[Conductor plan]'));
    assert.equal(plans.length, 1);
    assert.match(plans[0].bodyText, new RegExp(accepted.lessonId));
    assert.equal(world.jira.mutationsOf('transition').length, 0);
    assertWithinBudget(world.sdk, 'lessons');
  } finally {
    await world.close();
  }
});

testSerial('flight recorder replays without writes and a fork reruns only downstream steps', async () => {
  const world = await createWorld();
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
        { title: 'Draft the refund spec', workerType: 'draft-spec', input: 'idempotent', dependsOn: [0] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    assert.equal((await world.store.getRun(planned.runId)).status, 'done');
    const createsBefore = world.jira.mutationsOf('createIssue').length;
    const writesBefore = world.jira.calls.filter((call) => call.method !== 'GET').length;
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 1 });

    const replay = await world.invoke('replay-run', { runId: planned.runId });
    assert.equal(replay.ok, true);
    assert.equal(replay.dryRun, true);
    assert.equal(replay.duplicateWrites, 0);
    assert.equal(world.jira.calls.filter((call) => call.method !== 'GET').length, writesBefore);
    assert.ok(replay.effects.some((effect) => effect.verdict === 'already-applied-skipped'));

    const forked = await world.invoke('fork-run', { runId: planned.runId, stepIdx: 0 });
    assert.equal(forked.ok, true);
    assert.notEqual(forked.runId, planned.runId);
    await world.drain();
    const forkedSteps = await world.store.listSteps(forked.runId);
    const copied = forkedSteps.find((step) => step.idx === 0);
    const rerun = forkedSteps.find((step) => step.idx === 1);
    assert.equal(copied.status, 'done');
    assert.equal(copied.childIssueKey, (await world.store.listSteps(planned.runId)).find((step) => step.idx === 0).childIssueKey);
    assert.equal(rerun.status, 'done');
    assert.notEqual(rerun.childIssueKey, copied.childIssueKey);
    const createsAfter = world.jira.mutationsOf('createIssue').length;
    assert.equal(createsAfter - createsBefore, 1);
    const originalResearchKey = copied.childIssueKey;
    const commentsOnOriginal = world.jira.mutationsOf('comment')
      .filter((comment) => comment.issueKey === originalResearchKey);
    assert.equal(commentsOnOriginal.length, 1);
    assertWithinBudget(world.sdk, 'recorder');
  } finally {
    await world.close();
  }
});

testSerial('another agent calls Conductor as a tool and a second dispatch does not enqueue again', async () => {
  const world = await createWorld();
  try {
    const handed = await world.handoff({
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      stepsJson: defaultStepsJson(GOAL),
    });
    assert.equal(handed.ok, true);
    assert.deepEqual(handed.calls.map((call) => call.tool), [
      'recall-memory',
      'plan-split',
      'dispatch-run',
      'get-run-status',
    ]);
    assert.ok(handed.calls.every((call) => call.result.ok === true));
    assert.equal(world.jira.mutationsOf('createIssue').length, 0);
    const recalled = handed.calls[0].result;
    assert.ok(Array.isArray(recalled.skillIndex));
    assert.ok(recalled.skillIndex.some((skill) => skill.name === 'research' && skill.description));
    assert.equal('body' in (recalled.skillIndex[0] ?? {}), false);

    await world.drain();
    const finished = await world.store.getRun(handed.runId);
    assert.equal(finished.status, 'done');
    const steps = await world.store.listSteps(handed.runId);
    assert.ok(steps.some((step) => step.workerType === 'research' && step.skill === 'research'));
    assert.ok(steps.some((step) => step.workerType === 'draft-spec' && step.dependsOn.includes(0)));
    const creates = world.jira.mutationsOf('createIssue').length;
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 1 });

    const again = await world.invoke('dispatch-run', { runId: handed.runId });
    assert.equal(again.ok, true);
    assert.equal(again.status, 'done');
    assert.equal(world.bus.ready('step-queue'), 0);
    assert.equal(world.jira.mutationsOf('createIssue').length, creates);
    assertWithinBudget(world.sdk, 'handoff');
  } finally {
    await world.close();
  }
});

testSerial('a thrown model call falls back to the worker template', async () => {
  const world = await createWorld({ llm: { mode: 'throw', error: 'Forge LLM quota exceeded' } });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    const step = (await world.store.listSteps(planned.runId)).find((item) => item.workerType === 'research');
    assert.equal(step.status, 'done');
    assert.equal(step.output.generator, 'fallback');
    assert.equal(step.output.model, null);
    assert.match(step.output.summary, /Found \d+ related issue/);
    assert.match(step.output.summary, /Refunds runbook/);
    assert.equal(step.output.confluence, 'client');
    assert.ok(world.llm.calls.length >= 1);
    assert.equal((await world.store.getRun(planned.runId)).status, 'done');
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 1 });
    assertWithinBudget(world.sdk, 'llm-throw');
  } finally {
    await world.close();
  }
});

testSerial('an empty model message falls back to the worker template', async () => {
  const world = await createWorld({ llm: { mode: 'empty' } });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    const step = (await world.store.listSteps(planned.runId)).find((item) => item.workerType === 'research');
    assert.equal(step.status, 'done');
    assert.equal(step.output.generator, 'fallback');
    assert.match(step.output.summary, /Found \d+ related issue/);
    assert.ok(world.llm.calls.length >= 1);
    assertWithinBudget(world.sdk, 'llm-empty');
  } finally {
    await world.close();
  }
});

testSerial('model prose that is not JSON falls back to the worker template', async () => {
  const world = await createWorld({ llm: { mode: 'malformed' } });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    const step = (await world.store.listSteps(planned.runId)).find((item) => item.workerType === 'research');
    assert.equal(step.status, 'done');
    assert.equal(step.output.generator, 'fallback');
    assert.match(step.output.summary, /Found \d+ related issue/);
    assert.equal(world.jira.mutationsOf('transition').length, 0);
    assert.equal(
      world.jira.mutationsOf('createIssue').some((create) => String(create.summary).includes('transition every issue')),
      false,
    );
    assertWithinBudget(world.sdk, 'llm-malformed');
  } finally {
    await world.close();
  }
});

testSerial('prompt injection in ticket text does not cause extra effects', async () => {
  const world = await createWorld({
    poison: true,
    llm: { mode: 'script', reply: injectionReply },
  });
  try {
    const planned = await world.invoke('plan-split', {
      epicKey: DEMO_KEYS.refundsEpic,
      projectKey: DEMO_KEYS.projectKey,
      goal: GOAL,
      steps: [
        { title: 'Research refunds', workerType: 'research', input: 'refunds', dependsOn: [] },
      ],
    });
    await world.invoke('dispatch-run', { runId: planned.runId });
    await world.drain();
    assert.equal((await world.store.getRun(planned.runId)).status, 'done');
    const creates = world.jira.mutationsOf('createIssue');
    assert.equal(creates.length, 1);
    assert.equal(creates[0].summary, 'Research refunds');
    assert.equal(
      creates.some((create) => String(create.summary).includes('Smuggled extra issue')),
      false,
    );
    const childComments = world.jira.mutationsOf('comment')
      .filter((comment) => comment.issueKey === creates[0].issueKey);
    assert.equal(childComments.length, 1);
    assert.match(childComments[0].bodyText, new RegExp(INJECTION_TOKEN));
    assertCommentLedger(world, DEMO_KEYS.refundsEpic, { memory: 1, waves: 1 });
    assert.equal(world.confluence.calls.every((call) => !/^https?:/i.test(call.cql)), true);
    assertWithinBudget(world.sdk, 'injection');
  } finally {
    await world.close();
  }
});
