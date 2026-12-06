/**
 * Where the router takes `goal` from, and when it names a playbook.
 *
 * Live check 2026-12-06 on development 5.38.0: on PAY-2 ("Reconcile refund
 * ledger") a bare "Plan and run this Epic." produced a plan-split card whose
 * goal was PAY-1's recorded decision ("A refund is idempotent on the payment
 * id…") plus a made-up "[Conductor playbook name] idempotent-refund" line.
 * The router prompt listed recalled memory as a goal source and explained the
 * playbook line without saying when to use it. The card was cancelled before
 * any write.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const router = readFileSync(new URL('../../prompts/router.md', import.meta.url), 'utf8');
const playbook = readFileSync(new URL('../../prompts/conductor-playbook/SKILL.md', import.meta.url), 'utf8');
const handoff = readFileSync(new URL('../../prompts/handoff.md', import.meta.url), 'utf8');

test('goal comes from the user or the Epic description, never from a recalled memory', () => {
  // The agent cannot read Jira. Without the description in the chat, the
  // goal is the Epic summary line (live, 2026-12-06: with no rule for that
  // case the agent took PAY-1's recorded decision as PAY-2's goal).
  assert.match(router, /You have no tool that reads a Jira issue/);
  assert.match(router, /otherwise set `goal` to the Epic's summary line exactly as shown/);
  assert.match(router, /The workers read the Epic description themselves when a step runs/);
  for (const text of [router, handoff]) {
    assert.doesNotMatch(text, /The workers have no tool to read the Epic/);
    assert.doesNotMatch(text, /Write `goal` and every step `input` only from/);
  }
  assert.match(handoff, /otherwise set `goal` to the Epic's summary line exactly as shown/);
  assert.match(handoff, /A recalled memory is never the `goal`/);
  assert.match(router, /A recalled memory is never the `goal`/);
  // Memory still shapes the steps.
  assert.match(router, /Write every step `input` only from the Epic text, the user's message, and recalled memory\./);
  // The old sentence let memory feed `goal` too.
  assert.doesNotMatch(router, /Write `goal` and every step `input` only from/);

  assert.match(playbook, /A recalled memory never replaces `goal`\./);
  assert.match(playbook, /It is not a recalled memory and not another Epic's text\./);
  assert.match(playbook, /or else the Epic's summary line exactly as shown/);
});

test('the playbook line is only added when the user asks, with their name', () => {
  for (const text of [router, playbook]) {
    const at = text.indexOf('[Conductor playbook name]');
    assert.ok(at > 0);
    // The condition comes before the instruction, in the same paragraph.
    const paragraph = text.slice(text.lastIndexOf('\n', at), at);
    assert.match(paragraph, /only when the user asks to save, name, or reuse/i, paragraph);
    assert.match(paragraph, /make one up|made up|make up/i, paragraph);
  }
  assert.match(router, /Without that request, send no playbook line and do not reuse a playbook\./);
});

test('the agent prompts quote no demo Epic title as an example goal', () => {
  // Live, 2026-12-06 on development 5.42.0: the router said "(for example
  // `Reconcile refund ledger`)", and the agent set that as PAY-1's goal and
  // said PAY-1's summary line was "Reconcile refund ledger". The seed titles
  // must not appear where the agent could copy them.
  const seed = JSON.parse(readFileSync(new URL('../../demo/seed.json', import.meta.url), 'utf8'));
  const titles = JSON.stringify(seed).match(/"summary"\s*:\s*"([^"]+)"/g)
    .map((pair) => pair.replace(/^"summary"\s*:\s*"|"$/g, ''));
  assert.ok(titles.length >= 6, 'seed titles found');
  for (const [name, text] of [['router.md', router], ['handoff.md', handoff], ['conductor-playbook/SKILL.md', playbook]]) {
    for (const title of titles) {
      assert.ok(!text.includes(title), `${name} quotes the seed title "${title}"`);
    }
  }
  assert.match(router, /never a title from these instructions or another chat/);
});
