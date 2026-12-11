/**
 * How the router and the playbook skill send `stepsJson`, and what they show.
 *
 * Live, 2026-12-10 (development 5.71.0 and 5.72.0, TMG-1): three of about six
 * Plan split cards read only "Steps JSON: `[{\" ". The action then gets a
 * cut-off string, and `parsePlanSteps` answers "the plan was cut off"
 * (src/actions/index.js), so the card cannot be confirmed. Both prompts
 * asked the agent to show "the exact `stepsJson` string" in its reply, and
 * the agent wrapped it in backticks with escaped quotes. Clean cards in the
 * same session carried plain JSON. The prompts now say not to paste it and
 * to send it raw. Whether that removes the cut-off card is checked live, not
 * here: this test only keeps the words from drifting back.
 *
 * The same paragraphs repeat the goal check: a recalled memory is never the
 * goal, and a playbook line needs the user's request (live findings
 * 2026-12-06 on PAY-2 and 2026-12-09 on TMG-1).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const router = readFileSync(new URL('../../prompts/router.md', import.meta.url), 'utf8');
const playbook = readFileSync(new URL('../../prompts/conductor-playbook/SKILL.md', import.meta.url), 'utf8');

test('neither prompt asks the agent to show the stepsJson string', () => {
  assert.doesNotMatch(router, /show the `stepsJson` string/);
  assert.doesNotMatch(playbook, /The exact `stepsJson` string/);
  for (const text of [router, playbook]) {
    assert.match(text, /Do not paste the `stepsJson` text into (your|the) reply/);
  }
});

test('both prompts say stepsJson is raw JSON with no backticks or escaped quotes', () => {
  for (const text of [router, playbook]) {
    assert.match(text, /starts with `\[` and ends with `\]`/);
    assert.match(text, /no backslash before its quotes/);
    assert.match(text, /shows only its first characters, such as `\[\{`/);
  }
});

test('both prompts check the goal before plan-split: not a memory, no unasked playbook', () => {
  for (const text of [router, playbook]) {
    assert.match(text, /Before you call `plan-split`, check the `goal`/);
    assert.match(text, /not a recalled memory/);
    assert.match(text, /the playbook name line only when the user's current message asks/);
  }
});
