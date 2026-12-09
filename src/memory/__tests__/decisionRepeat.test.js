/**
 * The same decision recorded twice is stored once.
 *
 * Live on PAY, two decisions that say the same rule are both recalled
 * since 5.56.0, and every plan quotes both (owner's choice: keep them).
 * A repeated record-decision call with the same text, for example a
 * second confirm of the Rovo card, used to add a third row. It now
 * returns the decision already recorded and writes nothing.
 *
 * Only the same text counts (case, spaces and the closing full stop
 * aside). Different words are a different decision.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { recallMemory, recordDecision } from '../../actions/index.js';
import { decisionTextKey } from '../decisions.js';
import { decisionsKey } from '../lessonText.js';

const DECISION = 'A refund is idempotent on the payment id, and a duplicate refund request returns the original ledger line.';
const REWORDED = 'Refunds are idempotent on the payment id. A duplicate webhook returns the original ledger line and does not create a second one.';

function installTickingStore() {
  let now = 1_765_000_000_000;
  const store = createMemoryStore({ now: () => (now += 1000) });
  setStore(store);
  return store;
}

async function decisionRows(store) {
  return store.listMemoriesByProject(decisionsKey('PAY'), { fresh: true, limit: 1000 });
}

test('recording the same decision again returns the first one and writes nothing', async () => {
  const store = installTickingStore();
  try {
    const first = await recordDecision({ epicKey: 'PAY-1', text: DECISION, type: 'decision' });
    assert.deepEqual(Object.keys(first).sort(), ['memId', 'ok']);

    // Same text from another Epic of the project, with other spacing,
    // case and no closing full stop.
    const again = await recordDecision({
      epicKey: 'PAY-2',
      text: `  ${DECISION.toUpperCase().replace(/ /g, '  ').replace(/\.$/, '')} `,
      type: 'decision',
    });
    assert.equal(again.ok, true);
    assert.equal(again.alreadyRecorded, true);
    assert.equal(again.memId, first.memId);
    assert.match(again.message, /^PAY already has this decision with the same text, so nothing new was saved\./);
    assert.equal((await decisionRows(store)).length, 1);

    const recalled = await recallMemory({ projectKey: 'PAY', query: 'Refunds are idempotent on the payment id.' });
    assert.deepEqual(recalled.memories.map((memory) => memory.memId), [first.memId]);
  } finally {
    resetStore();
  }
});

test('other words, another project, or a lapsed decision are written as before', async () => {
  const store = installTickingStore();
  try {
    const first = await recordDecision({ epicKey: 'PAY-1', text: DECISION, type: 'decision' });

    // The two live PAY decisions: same rule, different words. Both stay.
    const reworded = await recordDecision({ epicKey: 'PAY-1', text: REWORDED, type: 'decision' });
    assert.equal(reworded.alreadyRecorded, undefined);
    assert.notEqual(reworded.memId, first.memId);

    // Another project has its own decisions.
    const other = await recordDecision({ epicKey: 'SHIP-1', text: DECISION, type: 'decision' });
    assert.equal(other.alreadyRecorded, undefined);

    // A fact with the same words is not a decision.
    const fact = await recordDecision({ epicKey: 'PAY-1', text: DECISION, type: 'fact' });
    assert.equal(fact.alreadyRecorded, undefined);

    // A superseded decision does not block the same text.
    await store.supersedeMemory(first.memId, reworded.memId);
    const after = await recordDecision({ epicKey: 'PAY-1', text: DECISION, type: 'decision' });
    assert.equal(after.alreadyRecorded, undefined);
    assert.notEqual(after.memId, first.memId);

    assert.equal((await decisionRows(store)).length, 3);
  } finally {
    resetStore();
  }
});

test('a decision from before the decisions partition still counts', async () => {
  const store = installTickingStore();
  try {
    // Written straight into the project partition, as on main before #160.
    const legacy = await store.addMemory({
      projectKey: 'PAY', scope: 'project', memType: 'decision', text: DECISION, sourceIssue: 'PAY-1',
    });
    const again = await recordDecision({ epicKey: 'PAY-1', text: DECISION, type: 'decision' });
    assert.equal(again.alreadyRecorded, true);
    assert.equal(again.memId, legacy.memId);
  } finally {
    resetStore();
  }
});

test('decisionTextKey ignores case, spacing and closing punctuation only', () => {
  assert.equal(decisionTextKey(' A  refund is final. '), 'a refund is final');
  assert.equal(decisionTextKey('A refund is final!'), 'a refund is final');
  assert.notEqual(decisionTextKey('A refund is final'), decisionTextKey('Refunds are final'));
  assert.equal(decisionTextKey(undefined), '');
});
