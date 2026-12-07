import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { NotFoundError, StoreValidationError } from '../../store/errors.js';
import { resetWorkerTypes } from '../../worker/index.js';
import { TOOL_DESCRIPTIONS } from '../contract.js';
import { handoffGoal } from '../handoff.js';
import {
  actionHandler,
  dispatchRun,
  forkRun,
  getRunStatus,
  planSplit,
  recallMemory,
  recordDecision,
  replayRun,
} from '../index.js';
import { installationOf, withHint } from '../replies.js';

const JIRA = { installContext: 'ari:cloud:jira::site/00000000-0000-0000-0000-000000000000' };
const CONFLUENCE = { installContext: 'ari:cloud:confluence::site/00000000-0000-0000-0000-000000000000' };

function installStore() {
  const store = createMemoryStore({ now: () => 1_700_000_000_000 });
  setStore(store);
  return store;
}

function queues(store) {
  return {
    store,
    enqueueEffect: async () => ({ requestKey: 'k', created: true }),
    enqueueStep: async () => ({ jobId: 'job' }),
  };
}

function jiraStub() {
  return {
    async searchIssues() { return []; },
    async getIssueLinks() { return []; },
  };
}

async function withStore(body) {
  const store = installStore();
  try {
    return await body(store);
  } finally {
    resetStore();
    resetWorkerTypes();
  }
}

async function plannedRun() {
  return planSplit({
    epicKey: 'PAY-1',
    projectKey: 'PAY',
    goal: 'Ship refunds',
    steps: [
      { title: 'Research', workerType: 'research', input: 'x' },
      { title: 'Spec', workerType: 'draft-spec', input: 'y', dependsOn: [0] },
    ],
  });
}

/**
 * Silence the `[action]` lines actionHandler prints.
 * @param {() => Promise<any>} body
 */
async function quietly(body) {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try {
    return await body();
  } finally {
    console.log = log;
    console.error = error;
  }
}

// --- helpers -------------------------------------------------------------

test('installationOf reads the installation ARI from either context', () => {
  assert.equal(installationOf({}, CONFLUENCE), 'confluence');
  assert.equal(installationOf({}, JIRA), 'jira');
  assert.equal(installationOf({ context: CONFLUENCE }, {}), 'confluence');
  assert.equal(installationOf({}, {}), null);
  assert.equal(installationOf(undefined, undefined), null);
});

test('withHint keeps the original sentence, class, and code, and is idempotent', () => {
  const error = new NotFoundError('run', 'r1');
  withHint(error, 'Try again.');
  withHint(error, 'Try again.');
  assert.equal(error.message, 'run r1 not found. Try again.');
  assert.equal(error.code, 'NOT_FOUND');
  assert.ok(error instanceof NotFoundError);
  const ended = withHint(new StoreValidationError('Done.'), 'Next.');
  assert.equal(ended.message, 'Done. Next.');
  assert.equal(withHint('not an error', 'x'), 'not an error');
});

// --- get-run-status ------------------------------------------------------

test('get-run-status with no run for the Epic keeps {ok,run,steps} and says why', async () => {
  await withStore(async () => {
    const status = await getRunStatus({ epicKey: 'TMG-1' });
    assert.equal(status.ok, true);
    assert.equal(status.run, null);
    assert.deepEqual(status.steps, []);
    assert.deepEqual(Object.keys(status), ['ok', 'run', 'steps', 'message']);
    assert.match(status.message, /^No Conductor run found for Epic TMG-1 in this installation of the app\./);
    assert.match(status.message, /\(1\) No plan has been saved for this Epic yet/);
    assert.match(status.message, /\(2\) This call reached a different installation/);
    assert.match(status.message, /Jira and for Confluence/);
    assert.match(status.message, /\(3\) TMG-1 is not the Epic the run was planned on/);
    assert.match(status.message, /Next: pass the Epic key/);
    assert.match(status.message, /plan-split/);
    assert.doesNotMatch(status.message, /upper case/);
  });
});

test('get-run-status reached through the Confluence installation says so', async () => {
  // The reported MCP call: TMG-1 has a run in Jira storage, but the call
  // landed on the Confluence installation, whose storage is empty.
  await withStore(async () => {
    const wrapped = actionHandler(getRunStatus, 'getRunStatus');
    const status = await quietly(() => wrapped({ epicKey: 'TMG-1' }, CONFLUENCE));
    assert.equal(status.ok, true);
    assert.equal(status.run, null);
    assert.match(status.message, /^No Conductor run found for Epic TMG-1 here\./);
    assert.match(status.message, /reached the Confluence installation/);
    assert.match(status.message, /Expose tools to MCP-compatible apps/);
    assert.doesNotMatch(status.message, /Likely reasons/);
  });
});

test('get-run-status in the Jira installation drops the other-installation reason', async () => {
  await withStore(async () => {
    const status = await getRunStatus({ epicKey: 'TMG-1' }, JIRA);
    assert.match(status.message, /in this Jira installation of the app/);
    assert.match(status.message, /\(1\) No plan has been saved/);
    assert.match(status.message, /\(2\) TMG-1 is not the Epic/);
    assert.doesNotMatch(status.message, /different installation/);
  });
});

test('get-run-status names the upper-case key when the caller sent lower case', async () => {
  await withStore(async () => {
    await plannedRun();
    const status = await getRunStatus({ epicKey: 'pay-1' });
    assert.equal(status.run, null);
    assert.match(status.message, /Jira keys are upper case: try PAY-1\./);
    assert.match(status.message, /\(2\) This call reached .*\(3\) pay-1 is not the Epic/);
  });
});

test('get-run-status with an unknown runId names the runId and the Epic-key fallback', async () => {
  await withStore(async () => {
    const status = await getRunStatus({ runId: 'run-missing' });
    assert.equal(status.run, null);
    assert.match(status.message, /^No Conductor run with runId run-missing in this installation/);
    assert.match(status.message, /call get-run-status with the Epic key/);
  });
});

test('get-run-status with a run found gives the status and the budget line', async () => {
  // Before the dress rehearsal (development 5.46.0, shot 7) a found run had
  // no `message`, and the agent relayed no budget, chain or time left.
  await withStore(async () => {
    await plannedRun();
    const status = await getRunStatus({ epicKey: 'PAY-1' });
    assert.equal(status.run.epicKey, 'PAY-1');
    assert.match(status.message, /^Run status: planning\. Within budget: 2 of 8 planned steps · 0 of 28 AI calls · /);
    assert.match(status.message, /About 24 min left \(longest chain: steps 0 → 1\)\.$/);
  });
});

test('get-run-status with neither runId nor epicKey says which to pass', async () => {
  await withStore(async () => {
    await assert.rejects(
      () => getRunStatus({}),
      (error) => {
        assert.equal(error.code, 'VALIDATION');
        assert.match(error.message, /^epicKey is required\. Pass runId \(from plan-split\), or epicKey/);
        return true;
      },
    );
    const wrapped = actionHandler(getRunStatus, 'getRunStatus');
    const reply = await quietly(() => wrapped({}, {}));
    assert.deepEqual(Object.keys(reply), ['ok', 'error', 'code']);
    assert.equal(reply.code, 'VALIDATION');
  });
});

// --- recall-memory -------------------------------------------------------

test('recall-memory with nothing stored says planning without memory is normal', async () => {
  await withStore(async () => {
    const recalled = await recallMemory({ projectKey: 'TMG', query: 'refunds' });
    assert.equal(recalled.ok, true);
    assert.deepEqual(recalled.memories, []);
    assert.ok(recalled.skillIndex.length > 0);
    assert.match(recalled.message, /^No stored memory for project TMG matches this query\./);
    assert.match(recalled.message, /plan without memory/);
    assert.match(recalled.message, /accepts them/);
  });
});

test('recall-memory in the Confluence installation names it', async () => {
  await withStore(async () => {
    const recalled = await recallMemory({ projectKey: 'TMG', query: 'refunds' }, CONFLUENCE);
    assert.match(recalled.message, /reached the Confluence installation/);
    assert.match(recalled.message, /skillIndex is still valid/);
  });
});

test('recall-memory with a match has no message key', async () => {
  await withStore(async (store) => {
    await store.addMemory({ projectKey: 'PAY', memType: 'decision', text: 'Refunds stay on the ledger' });
    const recalled = await recallMemory({ projectKey: 'PAY', query: 'refunds ledger' });
    assert.equal(recalled.memories.length, 1);
    assert.equal('message' in recalled, false);
  });
});

test('recall-memory refuses a missing projectKey or query with what to pass', async () => {
  await withStore(async () => {
    await assert.rejects(() => recallMemory({ query: 'x' }), /^StoreValidationError: projectKey is required\. Pass the Jira project key, such as PAY\.$/);
    await assert.rejects(() => recallMemory({ projectKey: 'PAY' }), /query is required\. Pass the goal or the Epic summary/);
  });
});

// --- plan-split ----------------------------------------------------------

test('plan-split refusals say how to fix the input and that no run was stored', async () => {
  await withStore(async (store) => {
    const base = { epicKey: 'PAY-1', projectKey: 'PAY', goal: 'Ship refunds' };
    await assert.rejects(
      () => planSplit({ ...base }),
      /stepsJson must be a JSON array\. Send stepsJson as one JSON string, for example \[\{"title".*No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({ ...base, stepsJson: 'not json' }),
      /not valid JSON.*Send stepsJson as one JSON string.*No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({ ...base, steps: Array.from({ length: 9 }, (_, i) => ({ title: `S${i}`, workerType: 'research' })) }),
      /1 to 8 steps\. Merge steps, or plan the rest in a later run\. No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({
        ...base,
        steps: [
          { title: 'A', workerType: 'research', dependsOn: [1] },
          { title: 'B', workerType: 'research', dependsOn: [0] },
        ],
      }),
      /dependency cycle.*dependsOn lists other step indexes in this plan, starting at 0.*No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({ ...base, steps: [{ title: 'A', workerType: 'agent-b' }] }),
      /workerType must be one of .*No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({ goal: 'x', stepsJson: '[]' }),
      /^StoreValidationError: epicKey is required\. Pass the Jira Epic key, such as PAY-1.* No run was stored\./,
    );
    await assert.rejects(
      () => planSplit({ epicKey: 'PAY-1', stepsJson: '[]' }),
      /goal is required\. Pass the outcome/,
    );
    await assert.rejects(
      () => planSplit({ epicKey: 'NOPREFIX', goal: 'x', stepsJson: '[]' }),
      /projectKey is required\. Pass projectKey, or an epicKey with a project prefix/,
    );
    assert.deepEqual(await store.listRunsByEpic('PAY-1'), []);
  });
});

// --- dispatch-run --------------------------------------------------------

test('dispatch-run with an unknown runId keeps NOT_FOUND and says to call plan-split', async () => {
  await withStore(async (store) => {
    await assert.rejects(
      () => dispatchRun({ runId: 'run-missing' }, {}, queues(store)),
      (error) => {
        assert.equal(error.code, 'NOT_FOUND');
        assert.match(error.message, /^run run-missing not found\. No saved run has this runId in this installation\./);
        assert.match(error.message, /different installation/);
        assert.match(error.message, /Next: call plan-split first/);
        return true;
      },
    );
    await assert.rejects(
      () => dispatchRun({ runId: 'run-missing' }, CONFLUENCE, queues(store)),
      /reached the Confluence installation/,
    );
    await assert.rejects(() => dispatchRun({}, {}, queues(store)), /runId is required\. Pass the runId that plan-split returned/);
  });
});

test('a repeat dispatch-run says nothing was enqueued again; the first has no message', async () => {
  await withStore(async (store) => {
    const planned = await plannedRun();
    const first = await dispatchRun({ runId: planned.runId }, {}, queues(store));
    assert.equal(first.status, 'running');
    assert.ok(first.blastRadius);
    assert.equal('message' in first, false);
    const again = await dispatchRun({ runId: planned.runId }, {}, queues(store));
    assert.deepEqual(Object.keys(again), ['ok', 'runId', 'status', 'message']);
    assert.equal(again.message, `Run ${planned.runId} was already started; its status is running. `
      + 'dispatch-run starts a run only once, so nothing was enqueued again. Call get-run-status to follow it.');
  });
});

// --- record-decision -----------------------------------------------------

test('record-decision refusals say what to pass', async () => {
  await withStore(async () => {
    await assert.rejects(() => recordDecision({ projectKey: 'PAY', text: 't', type: 'decision' }), /epicKey is required\. Pass the Epic the decision came from/);
    await assert.rejects(() => recordDecision({ epicKey: 'PAY-1', type: 'decision' }), /text is required\. Pass the decision, lesson, or fact/);
    await assert.rejects(() => recordDecision({ epicKey: 'PAY-1', text: 't' }), /^StoreValidationError: type is required\. Use decision, lesson, or fact\.$/);
  });
});

// --- replay-run and fork-run ---------------------------------------------

test('replay-run with an unknown or missing runId says how to find one', async () => {
  await withStore(async (store) => {
    await assert.rejects(
      () => replayRun({ runId: 'run-missing' }, {}, { store, jira: jiraStub() }),
      (error) => {
        assert.equal(error.code, 'NOT_FOUND');
        assert.match(error.message, /^run run-missing not found\. No saved run has this runId/);
        assert.match(error.message, /Next: call get-run-status with the Epic key to find its latest runId\./);
        return true;
      },
    );
    await assert.rejects(() => replayRun({}, {}, { store }), /runId is required\. Pass the runId of a saved run/);
  });
});

test('fork-run refusals name the run, the step index, and that nothing was forked', async () => {
  await withStore(async (store) => {
    await assert.rejects(
      () => forkRun({ runId: 'run-missing', stepIdx: 0 }, {}, queues(store)),
      (error) => {
        assert.equal(error.code, 'NOT_FOUND');
        assert.match(error.message, /No saved run has this runId/);
        return true;
      },
    );
    await assert.rejects(
      () => forkRun({ runId: 'run-missing', stepIdx: 0 }, JIRA, queues(store)),
      (error) => {
        assert.doesNotMatch(error.message, /different installation/);
        return true;
      },
    );
    const planned = await plannedRun();
    await assert.rejects(
      () => forkRun({ runId: planned.runId, stepIdx: -1 }, {}, queues(store)),
      /stepIdx must be a non-negative integer\. Use a step idx from get-run-status, such as 0\. Nothing was forked\./,
    );
    await assert.rejects(
      () => forkRun({ runId: planned.runId, stepIdx: 7 }, {}, queues(store)),
      (error) => {
        assert.equal(error.code, 'VALIDATION');
        assert.match(error.message, /^fork stepIdx 7 is not a step on run .+\. Pick an idx from the steps get-run-status returns\. The summarize step cannot be forked\. Nothing was forked\.$/);
        return true;
      },
    );
    await assert.rejects(() => forkRun({ stepIdx: 0 }, {}, queues(store)), /runId is required\. Pass the runId of a saved run/);
  });
});

// --- handoff and descriptions --------------------------------------------

test('handoffGoal refuses a missing epicKey or goal with what to pass', async () => {
  await assert.rejects(() => handoffGoal({ goal: 'x' }), /epicKey is required\. Pass the Jira Epic key/);
  await assert.rejects(() => handoffGoal({ epicKey: 'PAY-1' }), /goal is required\. Pass the outcome/);
});

test('action descriptions tell callers to read message on an empty reply', () => {
  assert.match(TOOL_DESCRIPTIONS['get-run-status'], /run is null and message says why/);
  assert.match(TOOL_DESCRIPTIONS['recall-memory'], /when empty, message says why/);
  assert.match(TOOL_DESCRIPTIONS['dispatch-run'], /does not enqueue again; message says so/);
});
